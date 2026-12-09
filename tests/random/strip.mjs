// 日程の画面の畝の図で、操作を乱数で選んで続け、操作のたびに性質を確かめる（操作をでたらめに並べるテスト）。
// 普段の通しテストには入れない。実行: node tests/random/strip.mjs [--seed 数] [--steps 数] [--verbose]
// 本物の DB で流すときは、通しテストと同じく FIELD_PLAN_E2E_DB=local-supabase を付ける（手元の Supabase を立てておく）。
// 落ちたら、種と操作の並びを出す。同じ種で流すと、同じ操作を同じ順に選ぶ。目的の配置へ向かう版は strip-goal.mjs
import { DB_MODE, ID, findChrome, openBrowser } from "../e2e/browser.mjs";
import { seed } from "../e2e/strip-tools.mjs";
import { Finding, checkBeds, fail, openSchedule, parseArgs, perform, randomTools, settle, short, snapshot, undoModel } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const SEED = Number(args.seed ?? Date.now() % 1000000);
const STEPS = Number(args.steps ?? 30);
const VERBOSE = "verbose" in args;
const { pick, pickWeighted } = randomTools(SEED);
const log = [];

// 今の画面でできる操作から、乱数で 1 つ選ぶ
function choose(now) {
  // 読み直すと元に戻すの履歴が消えるので、少なめにする
  const choices = [["add", 3], ["reload", 1]];
  if (now.beds.length) {
    choices.push(["delete", 2], ["widen", 3]);
  }
  if (now.undo) {
    choices.push(["undo", 3]);
  }
  if (now.redo) {
    choices.push(["redo", 2]);
  }
  const type = pickWeighted(choices);
  if (type === "add") {
    return { type, crop: pick([false, true]), count: pick([1, 1, 2]) };
  }
  if (type === "delete") {
    return { type, bed: pick(now.beds) };
  }
  if (type === "widen") {
    return { type, key: pick(now.widths), cm: pick([60, 80, 100, 120, 150]) };
  }
  return { type };
}

async function main() {
  if (!findChrome()) {
    console.error("Chrome が見つかりません");
    process.exit(2);
  }
  console.log(`種 ${SEED}、${STEPS} 回、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}`);
  const page = await openBrowser({ uuidIds: true });
  const started = Date.now();
  const history = undoModel();
  try {
    await page.loadApp(seed(3));
    await openSchedule(page);
    let { now } = await settle(page, log, false);
    await checkBeds(page, now);

    for (let step = 1; step <= STEPS; step += 1) {
      const action = choose(now);
      const before = await snapshot(page);
      const { label, expectStatus } = await perform(page, action);
      log.push(`${step}. ${label}`);
      ({ now } = await settle(page, log, expectStatus));
      const after = await snapshot(page);
      if (VERBOSE) {
        const beds = (shot) => JSON.parse(shot).beds.map((bed) => short(bed.id)).join(",");
        log.push(`   DB の畝 ${beds(before)} → ${beds(after)}、知らせ「${now.status}」`);
      }
      // 元に戻すと前の写しに、やり直すと後の写しに戻る。画面と DB の畝が同じ。例外が出ていない
      history.check(action, label, before, after, now);
      await checkBeds(page, now);
      if (page.errors.length) {
        fail(`例外: ${page.errors.join(" / ")}`);
      }
    }
    console.log(log.join("\n"));
    console.log(`通りました（${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
  } catch (error) {
    console.log(log.join("\n"));
    console.log(`\n${error instanceof Finding ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    console.log(`同じ並びで流す: node tests/random/strip.mjs --seed ${SEED} --steps ${STEPS}`);
    process.exitCode = 1;
  } finally {
    await page.close();
  }
}

await main();
