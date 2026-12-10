// 工程の計画と作業の実績を混ぜて、種から決めた目的（畝ごとの作付と、作付ごとの記録）へ向かって操作を続けるテスト。
// 作付の操作（入力の窓の工程の計画）と記録の操作（今日のタブの実績と入力の窓）を混ぜ、毎回、作付の詳細も開いて確かめるので、
// 日程・今日・作付の詳細の画面をまたいで動く。7 割は目的へ近づく操作（先に作付、あとで記録）、3 割は寄り道を選ぶ。
// 目的に届いたら、読み直しても同じかを見て、次の目的に替えて続ける。
// 操作のたびに確かめること:
// - 粗い見本（mixed-model.mjs）で結果を見込み、DB の作付と記録を比べる。作付を消すと、その作付の記録も消える
// - 記録のある作付を消すときの確かめの窓が、見本の記録の件数を出す。記録のない作付では窓を出さない
// - 品目を選び直したときの「作業は前の品目のまま」の書き添え。防除を保存する前の「本剤 n 回目」
// - 作付ごとに、作付の詳細の使用回数と、収穫の計画の行（つながった実績の件数、「作業中」）が DB と合う
// - 元に戻すと前の写しに戻る。画面と DB の畝が同じ。例外が出ない
// 普段の通しテストには入れない。実行: node tests/random/mixed-goal.mjs [--seed 数] [--goals 目的の数] [--steps 1 つの目的の上限] [--verbose] [--shrink] [--replay ファイル]
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DB_MODE, findChrome, openBrowser } from "../e2e/browser.mjs";
import { mixedChecker, plantingsOf } from "./mixed-checker.mjs";
import { OFFSETS, describe, editable, newTarget, reached, selectable, toward } from "./mixed-model.mjs";
import { CROPS, addDays } from "./planting-model.mjs";
import { Finding, fail, findingKind, parseArgs, randomTools, replayActions, reportShrunk, shrinkTrail } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const SEED = Number(args.seed ?? Date.now() % 1000000);
const STEPS = Number(args.steps ?? 40);
const GOALS = Number(args.goals ?? 4);
const VERBOSE = "verbose" in args;
const random = randomTools(SEED);
const { next, pick, pickWeighted } = random;
const log = [];
const trail = [];
const DETOUR = 0.3;
const checker = mixedChecker({ verbose: VERBOSE });

// 寄り道。作付の操作（違う品目を選んで保存、選んでキャンセル、違う日に並べ直す）と、記録の操作（作付に記録を足す、日を直す、消す）、
// 元に戻す、やり直す、読み直す
function detour(model, now) {
  const plantings = plantingsOf(model);
  const choices = [["reload", 1]];
  if (plantings.length) {
    choices.push(["process-crop", 2], ["process-cancel", 1], ["process-arrange", 2], ["log-add", 3]);
  }
  if (model.records.length) {
    choices.push(["log-edit", 2], ["log-delete", 2]);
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
    return { type, bed, planting: item.id, date: addDays(item.plant, pick([-1, 1]) * (1 + Math.floor(next() * 20))) };
  }
  if (type === "log-add") {
    // 窓でその作付を選べる日と種類だけ（作付の切り替わりより前の日の収穫などは、窓に出ない）
    for (let tries = 0; tries < 5; tries += 1) {
      const { item } = pick(plantings);
      const kind = pick(Object.keys(OFFSETS));
      const date = addDays(item.plant, pick(OFFSETS[kind]));
      const link = kind === "harvest" && next() < 0.6;
      if (selectable(model, item.id, date, kind)) {
        return { type, kind, date, on: [item.id], link, finishes: link && next() < 0.5 };
      }
    }
    return { type: "reload" };
  }
  if (type === "log-edit") {
    // アプリが直せる日だけ（前の作付の記録と重なる日には直せない。mixed-model.mjs の editable）
    for (let tries = 0; tries < 5; tries += 1) {
      const record = pick(model.records);
      const date = addDays(record.date, pick([-2, -1, 1, 2]));
      if (editable(model, record, date)) {
        return { type, log: record.id, date };
      }
    }
    return { type: "reload" };
  }
  if (type === "log-delete") {
    return { type, log: pick(model.records).id };
  }
  return { type };
}


async function run(page, state, action, prefix = "") {
  trail.push(checker.record(state, action));
  try {
    return await checker.step(page, state, action, log, prefix);
  } catch (error) {
    error.action = action;
    throw error;
  }
}

async function main() {
  if (!findChrome()) {
    console.error("Chrome が見つかりません");
    process.exit(2);
  }
  const page = await openBrowser({ uuidIds: true });
  const started = Date.now();
  try {
    if (args.replay) {
      console.log(`記録した並び ${args.replay} を流す、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}`);
      const result = await replayActions(page, checker, JSON.parse(readFileSync(args.replay, "utf8")), log);
      console.log(log.join("\n"));
      console.log(result ? `\n見つかった（${result.at + 1} 手目）: ${result.error.message}` : "通りました");
      process.exitCode = result ? 1 : 0;
      return;
    }
    console.log(`種 ${SEED}、目的 ${GOALS} つ、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}。作付は 品目の頭 2 文字＋定植日（/ で畝を分ける）、｜の後は記録（[畝-何作目]）`);
    let state = await checker.start(page, log);
    let detours = 0;
    for (let goal = 1; goal <= GOALS; goal += 1) {
      const target = newTarget(random);
      log.push(`== 目的 ${goal}: 作付 ${Object.values(target.plantings).map((list) => list.map((item) => `${item.crop.slice(0, 2)}${item.plant.slice(5)}`).join("→") || "なし").join(" / ")}、記録 ${target.records.length} 件`);
      let steps = 0;
      while (!reached(state.model, target)) {
        steps += 1;
        if (steps > STEPS) {
          fail(`${STEPS} 回で目的 ${goal} に届かない\n  今: ${describe(state.model)}`);
        }
        const away = next() < DETOUR;
        detours += away ? 1 : 0;
        state = await run(page, state, away ? detour(state.model, state.now) : toward(state.model, target), away ? "寄り道: " : "");
      }
      state = await run(page, state, { type: "reload" }, "目的に届いたので: ");
      log.push(`   目的 ${goal} に届いた（${steps} 回）: ${describe(state.model)}`);
    }
    console.log(log.join("\n"));
    console.log(`目的 ${GOALS} つに届きました（${state.count} 回、うち寄り道 ${detours} 回、${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
  } catch (error) {
    console.log(log.join("\n"));
    console.log(`\n${error instanceof Finding ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    console.log(`同じ並びで流す: node tests/random/mixed-goal.mjs --seed ${SEED} --goals ${GOALS} --steps ${STEPS}`);
    process.exitCode = 1;
    const kind = findingKind(error, error.action);
    if ("shrink" in args && kind) {
      console.log(`\n縮める（${trail.length} 手から。失敗の種類: ${kind}）…`);
      const shrunk = await shrinkTrail(page, checker, trail, kind, { progress: (length, runs) => console.log(`  ${length} 手（流し直し ${runs} 回）`) });
      console.log(await reportShrunk(page, checker, shrunk, join(tmpdir(), `field-plan-mixed-goal-${SEED}.json`)));
    }
  } finally {
    await page.close();
  }
}

await main();
