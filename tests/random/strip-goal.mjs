// 日程の画面の畝の図で、種から決めた目的の配置（畝の本数、左から順の幅と品目のあり・なし）へ向かって操作を続けるテスト。
// 目的に届いたら、読み直しても同じかを見て、次の目的に替えて続ける（計画を練り直すのと同じ。履歴が長くなり、作付の多い状態も通る）。
// 7 割は目的へ近づく操作、3 割は寄り道（違う幅の畝を足す、消す、違う幅にする、元に戻す、やり直す、読み直す）を選ぶ。
// 操作のたびに、粗い見本（畝ごとの左端と幅の cm、品目のあり・なし）で結果を予想して DB と比べ、最後に目的の配置になったかを見る。
// strip.mjs と同じく、元に戻すと前の写しに戻ること、画面と DB の畝が同じこと、例外が出ないことも確かめる。
// 普段の通しテストには入れない。実行: node tests/random/strip-goal.mjs [--seed 数] [--goals 目的の数] [--steps 1 つの目的の上限] [--verbose]
import { DB_MODE, findChrome, openBrowser } from "../e2e/browser.mjs";
import { seed } from "../e2e/strip-tools.mjs";
import { AISLE, WIDTHS, compare, describe, expect, layout, newTarget, reached, toward } from "./bed-model.mjs";
import { Finding, checkBeds, fail, openSchedule, parseArgs, perform, randomTools, settle, snapshot, undoModel } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const SEED = Number(args.seed ?? Date.now() % 1000000);
const STEPS = Number(args.steps ?? 80);
const GOALS = Number(args.goals ?? 5);
const VERBOSE = "verbose" in args;
const random = randomTools(SEED);
const { next, pick, pickWeighted } = random;
const log = [];

const DETOUR = 0.3;
// 寄り道。目的とは関係なく、今の画面でできる操作から選ぶ
function detour(beds, now) {
  const choices = [["add", 3], ["widen", 3], ["reload", 1]];
  if (beds.length > 1) {
    choices.push(["delete", 2]);
  }
  if (now.undo) {
    choices.push(["undo", 3]);
  }
  if (now.redo) {
    choices.push(["redo", 2]);
  }
  const type = pickWeighted(choices);
  if (type === "add") {
    return { type, crop: next() < 0.5, width: pick(WIDTHS), aisle: AISLE, count: 1 };
  }
  if (type === "delete") {
    return { type, bed: pick(beds).id };
  }
  if (type === "widen") {
    return { type, key: `width:${Math.floor(next() * beds.length)}`, cm: pick([...WIDTHS, 150]) };
  }
  return { type };
}

async function main() {
  if (!findChrome()) {
    console.error("Chrome が見つかりません");
    process.exit(2);
  }
  console.log(`種 ${SEED}、目的 ${GOALS} つ、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}。幅は cm、菜は作付あり`);
  const page = await openBrowser({ uuidIds: true });
  const started = Date.now();
  const history = undoModel();
  try {
    await page.loadApp(seed(3));
    await openSchedule(page);
    let { now } = await settle(page, log, false);
    await checkBeds(page, now);
    let beds = layout(await page.saved(), now.date);
    let total = 0;
    let detours = 0;

    for (let goal = 1; goal <= GOALS; goal += 1) {
      const target = newTarget(random);
      log.push(`== 目的 ${goal}: ${describe(target)}`);
      let steps = 0;
      while (!reached(beds, target)) {
        steps += 1;
        total += 1;
        if (steps > STEPS) {
          fail(`${STEPS} 回で目的 ${goal} に届かない\n  目的: ${describe(target)}\n  今:   ${describe(beds)}`);
        }
        const away = next() < DETOUR;
        const action = away ? detour(beds, now) : toward(beds, target);
        detours += away ? 1 : 0;
        const before = await snapshot(page);
        const { label, expectStatus } = await perform(page, action);
        log.push(`${total}. ${away ? "寄り道: " : ""}${label}`);
        const settled = await settle(page, log, expectStatus);
        now = settled.now;
        const after = await snapshot(page);
        const actual = layout(await page.saved(), now.date);
        const expected = expect(beds, action, settled.notice);
        if (VERBOSE) {
          log.push(`   ${describe(beds)} → ${describe(actual)}、知らせ「${now.status}」`);
        }
        if (expected) {
          compare(expected, actual, label);
        }
        history.check(action, label, before, after, now);
        await checkBeds(page, now);
        if (page.errors.length) {
          fail(`例外: ${page.errors.join(" / ")}`);
        }
        beds = actual;
      }

      // 目的の配置になったら、読み直しても同じかを見る（元に戻すの履歴は消える）
      const before = await snapshot(page);
      await perform(page, { type: "reload" });
      ({ now } = await settle(page, log, false));
      history.check({ type: "reload" }, "読み直す", before, await snapshot(page), now);
      compare(beds, layout(await page.saved(), now.date), "目的に届いたあとの読み直し");
      await checkBeds(page, now);
      log.push(`   目的 ${goal} に届いた（${steps} 回）`);
    }
    console.log(log.join("\n"));
    console.log(`目的 ${GOALS} つに届きました（${total} 回、うち寄り道 ${detours} 回、${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
  } catch (error) {
    console.log(log.join("\n"));
    console.log(`\n${error instanceof Finding ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    console.log(`同じ並びで流す: node tests/random/strip-goal.mjs --seed ${SEED} --goals ${GOALS} --steps ${STEPS}`);
    process.exitCode = 1;
  } finally {
    await page.close();
  }
}

await main();
