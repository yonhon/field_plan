// 入力の窓の工程の計画で、種から決めた目的の作付（畝ごとの作付の数と順、品目、定植日。作業はその品目のひな形どおり）へ向かって
// 操作を続けるテスト。7 割は目的へ近づく操作（作付を足す、削除する、並べ直す。1 手は窓を開いて 1 つ直して保存）、3 割は寄り道
// （違う品目に選び直して保存、選び直してからキャンセル、違う日に並べ直す、元に戻す、やり直す、読み直す）を選ぶ。
// 目的に届いたら、読み直しても同じかを見て、次の目的に替えて続ける。
// 操作のたびに、粗い見本（planting-model.mjs）で結果を見込んで DB と比べ、品目を選び直したときは「作業は前の品目のまま」の書き添えを見る。
// strip.mjs と同じく、元に戻すと前の写しに戻ること、画面と DB の畝が同じこと、例外が出ないことも確かめる。
// 普段の通しテストには入れない。実行: node tests/random/planting-goal.mjs [--seed 数] [--goals 目的の数] [--steps 1 つの目的の上限] [--verbose]
import { DB_MODE, ID, findChrome, openBrowser } from "../e2e/browser.mjs";
import { seed } from "../e2e/strip-tools.mjs";
import { CROPS, addDays, compare, describe, expect, newTarget, plantingLayout, reached, toward } from "./planting-model.mjs";
import { Finding, checkBeds, fail, openSchedule, parseArgs, perform, randomTools, settle, snapshot, undoModel } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const SEED = Number(args.seed ?? Date.now() % 1000000);
const STEPS = Number(args.steps ?? 40);
const GOALS = Number(args.goals ?? 4);
const VERBOSE = "verbose" in args;
const random = randomTools(SEED);
const { next, pick, pickWeighted } = random;
const log = [];
const DETOUR = 0.3;
const BEDS = [ID.bed1, ID.bed2];

// 寄り道。作付のある畝では、品目の選び直しと並べ直しも選ぶ
function detour(model, now) {
  const plantings = Object.entries(model).flatMap(([bed, list]) => list.map((item) => ({ bed, item })));
  const choices = [["reload", 1]];
  if (plantings.length) {
    choices.push(["process-crop", 3], ["process-cancel", 2], ["process-arrange", 2]);
  }
  if (now.undo) {
    choices.push(["undo", 3]);
  }
  if (now.redo) {
    choices.push(["redo", 2]);
  }
  const type = pickWeighted(choices);
  if (type === "process-crop" || type === "process-cancel") {
    const { bed, item } = pick(plantings);
    return { type, bed, planting: item.id, crop: CROPS.find((crop) => crop.name !== item.crop).id };
  }
  if (type === "process-arrange") {
    const { bed, item } = pick(plantings);
    // 同じ時期の窓の中で、前後に 1〜20 日ずらす
    return { type, bed, planting: item.id, date: addDays(item.plant, pick([-1, 1]) * (1 + Math.floor(next() * 20))) };
  }
  return { type };
}

async function main() {
  if (!findChrome()) {
    console.error("Chrome が見つかりません");
    process.exit(2);
  }
  console.log(`種 ${SEED}、目的 ${GOALS} つ、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}。作付は 品目の頭 2 文字＋定植日、→ は後作、/ で畝を分ける`);
  const page = await openBrowser({ uuidIds: true });
  const started = Date.now();
  const history = undoModel();
  try {
    await page.loadApp({ ...seed(2), crops: CROPS });
    await openSchedule(page);
    let { now } = await settle(page, log, false);
    let model = plantingLayout(await page.saved(), BEDS);
    let total = 0;
    let detours = 0;

    for (let goal = 1; goal <= GOALS; goal += 1) {
      const target = newTarget(random, BEDS);
      log.push(`== 目的 ${goal}: ${describe(target)}`);
      let steps = 0;
      while (!reached(model, target)) {
        steps += 1;
        total += 1;
        if (steps > STEPS) {
          fail(`${STEPS} 回で目的 ${goal} に届かない\n  目的: ${describe(target)}\n  今:   ${describe(model)}`);
        }
        const away = next() < DETOUR;
        const action = away ? detour(model, now) : toward(model, target);
        detours += away ? 1 : 0;
        const before = await snapshot(page);
        const { label, expectStatus, note } = await perform(page, action);
        log.push(`${total}. ${away ? "寄り道: " : ""}${label}`);
        // 作業のある作付の品目を選び直したら、作業は前の品目のままと書き添える（docs/decisions.md の「作付」）
        if (action.type === "process-crop" || action.type === "process-cancel" || action.type === "process-rebuild") {
          const old = model[action.bed].find((item) => item.id === action.planting).crop;
          if (!note.includes(`作業は前の品目「${old}」のままです`)) {
            fail(`品目を選び直したのに、作業は前の品目のままと書き添えていない（書き添え: 「${note}」）`);
          }
        }
        const settled = await settle(page, log, expectStatus);
        now = settled.now;
        const after = await snapshot(page);
        const actual = plantingLayout(await page.saved(), BEDS);
        const expected = expect(model, action);
        if (VERBOSE) {
          log.push(`   ${describe(model)} → ${describe(actual)}、知らせ「${now.status}」`);
        }
        if (action.type === "process-cancel" && before !== after) {
          fail("キャンセルしたのに DB が変わった");
        }
        if (expected) {
          compare(expected, actual, label);
        }
        history.check(action, label, before, after, now);
        await checkBeds(page, now);
        if (page.errors.length) {
          fail(`例外: ${page.errors.join(" / ")}`);
        }
        model = actual;
      }

      // 目的に届いたら、読み直しても同じかを見る（元に戻すの履歴は消える）
      const before = await snapshot(page);
      await perform(page, { type: "reload" });
      ({ now } = await settle(page, log, false));
      history.check({ type: "reload" }, "読み直す", before, await snapshot(page), now);
      compare(model, plantingLayout(await page.saved(), BEDS), "目的に届いたあとの読み直し");
      log.push(`   目的 ${goal} に届いた（${steps} 回）`);
    }
    console.log(log.join("\n"));
    console.log(`目的 ${GOALS} つに届きました（${total} 回、うち寄り道 ${detours} 回、${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
  } catch (error) {
    console.log(log.join("\n"));
    console.log(`\n${error instanceof Finding ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    console.log(`同じ並びで流す: node tests/random/planting-goal.mjs --seed ${SEED} --goals ${GOALS} --steps ${STEPS}`);
    process.exitCode = 1;
  } finally {
    await page.close();
  }
}

await main();
