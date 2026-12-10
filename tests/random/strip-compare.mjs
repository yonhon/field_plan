// 畝の図で、同じ目的の配置を、3 つの選び方で解かせて比べる（試し）。決まりの手（bed-model.mjs の toward）、Jev（候補ごとの確率を
// 尋ね、いちばん高い手を選ぶ）、でたらめ（候補から等しく選ぶ）。手数と、Jev が目的に近づく手を選んだ割合を数え、
// Jev が近づかない手を選んだ所や、どの手にも自信がなかった所を、画面の作りの見直し候補として出す（人が見て判断する）。
// 寄り道はしない。操作のたびに、strip-goal.mjs と同じく見込み・元に戻す・画面と DB の畝を確かめる。
// 普段の通しテストには入れない。Jev を呼ぶので、TypeSafe のキーが要る（docs/development.md の「操作を乱数で選んで流す」）。
// 実行: TYPESAFE_API_KEY=... node tests/random/strip-compare.mjs [--seed 最初の種] [--seeds 種の数] [--steps 上限] [--history 手数] [--record ファイル] [--replay ファイル]
import { DB_MODE, findChrome, openBrowser } from "../e2e/browser.mjs";
import { seed } from "../e2e/strip-tools.mjs";
import { AISLE, WIDTHS, compare, describe, distance, expect, layout, newTarget, reached, toward } from "./bed-model.mjs";
import { cellOf, historyFields, historyLength, historyText, jevAsker, judgeChoice, newStats, predict, printReport, rateText, sameAction, trailKeeper } from "./compare-core.mjs";
import { Finding, checkBeds, fail, openSchedule, parseArgs, perform, randomTools, settle, snapshot, undoModel } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const FIRST = Number(args.seed ?? 1);
const SEEDS = Number(args.seeds ?? 3);
const STEPS = Number(args.steps ?? 25);
// Jev に渡す経緯（これまでの手と結果）の手数。既定は全部（compare-core.mjs の historyLength）
const HISTORY = historyLength(args);
const DRIVERS = ["決まり", "Jev", "でたらめ"];

// 今の画面でできる操作の候補。文は、利用者に見える言葉で書く
function candidates(beds, now) {
  const list = [];
  const where = (i) => `左から ${i + 1} 本目の畝`;
  for (const width of WIDTHS) {
    for (const crop of [true, false]) {
      list.push({ action: { type: "add", crop, width, aisle: AISLE, count: 1 }, text: `「右端に追加」で畝を 1 本足す（畝幅 ${width}cm、${crop ? "品目「試験菜」の作付つき" : "品目は選ばない"}）` });
    }
  }
  beds.forEach((bed, i) => {
    for (const cm of WIDTHS.filter((value) => value !== bed.width)) {
      list.push({ action: { type: "widen", key: `width:${i}`, cm }, text: `${where(i)}の幅の数字（今 ${bed.width}cm）を押し、${cm} と入れる` });
    }
    if (!bed.crop) {
      list.push({ action: { type: "plant", bed: bed.id }, text: `${where(i)}の下の欄を押し、工程の計画の窓で試験菜の作付を足して保存する` });
    }
    if (beds.length > 1) {
      list.push({ action: { type: "delete", bed: bed.id }, text: `${where(i)}（${bed.width}cm、${bed.crop ? "作付あり" : "作付なし"}）を選び、「選んだ畝を完全に削除」を押す` });
    }
  });
  if (now.undo) {
    list.push({ action: { type: "undo" }, text: "「元に戻す」を押す" });
  }
  if (now.redo) {
    list.push({ action: { type: "redo" }, text: "「やり直す」を押す" });
  }
  list.push({ action: { type: "reload" }, text: "画面を読み直す" });
  return list.map((item, i) => ({ ...item, key: `a${String(i + 1).padStart(2, "0")}` }));
}

// Jev に見せる画面の要約。今の畝、目的、元に戻す・やり直すが押せるか、直前の操作
function jevState(beds, target, now, recent, trail) {
  const show = (list) => list.map((bed, i) => ({ position: i + 1, width_cm: bed.width, planting: bed.crop ? "試験菜" : "なし" }));
  return {
    screen: "畑の計画アプリの、日程の画面にある区画の畝の図。畝は左から右へ並ぶ。畝ごとに幅（cm）と作付（品目）がある。",
    beds_now: show(beds),
    goal: show(target),
    goal_note: "目的は、左から順に、畝の幅と作付が goal と同じになること。畝の本数も goal と同じにする。",
    undo_available: now.undo,
    redo_available: now.redo,
    recent_actions: recent.slice(-3),
    ...historyFields(trail, HISTORY),
  };
}
const TASK = "You operate this screen for a farmer. Choose the single next action that brings the beds on screen closer to the goal layout, comparing beds left to right by position.";

// 記録した Jev の答えで流し直す（同じ答えなら、同じ手を選ぶ）。候補の文と渡した状態が記録と違えば止まる（compare-core.mjs の jevAsker）
const asker = jevAsker(args, TASK);

async function solve(page, driver, target, seedValue, notes) {
  const random = randomTools(seedValue + 1000);
  const history = undoModel();
  const log = [];
  await page.loadApp(seed(3));
  await openSchedule(page);
  let { now } = await settle(page, log, false);
  let beds = layout(await page.saved(), now.date);
  const stats = newStats();
  const recent = [];
  const trail = trailKeeper(describe, beds);
  while (!reached(beds, target)) {
    if (stats.steps >= STEPS) {
      return stats;
    }
    stats.steps += 1;
    const list = candidates(beds, now);
    const rule = toward(beds, target);
    let chosen;
    if (driver === "決まり") {
      chosen = list.find((item) => sameAction(item.action, rule));
    } else if (driver === "でたらめ") {
      chosen = random.pick(list);
    } else {
      const options = Object.fromEntries(list.map((item) => [item.key, item.text]));
      const answer = await asker.ask(jevState(beds, target, now, recent, trail), options);
      chosen = list.find((item) => item.key === answer.choice);
      // 近づく手は、見込みで目的との違いが減る手。元に戻す・やり直すは、見本の履歴に残した操作の前・後の畝で見込む
      const { finding } = judgeChoice({
        list,
        chosen,
        answer,
        rule,
        options,
        model: beds,
        score: (value) => distance(value, target),
        after: (action) => predict(beds, action, history, expect),
        stats,
      });
      if (finding) {
        notes.push(`種 ${seedValue} の ${stats.steps} 手目（今: ${describe(beds)}、目的: ${describe(target)}）: ${finding}`);
      }
    }
    if (!chosen) {
      throw new Error(`候補にない手: ${JSON.stringify(rule)}`);
    }
    const before = await snapshot(page);
    const { label, expectStatus } = await perform(page, chosen.action);
    recent.push(chosen.text);
    const settled = await settle(page, log, expectStatus);
    now = settled.now;
    const actual = layout(await page.saved(), now.date);
    const expected = expect(beds, chosen.action, settled.notice);
    if (expected) {
      compare(expected, actual, label);
    }
    history.check(chosen.action, label, before, await snapshot(page), now, { models: { before: beds, after: actual } });
    await checkBeds(page, now);
    if (page.errors.length) {
      fail(`例外: ${page.errors.join(" / ")}`);
    }
    trail.done(stats.steps, chosen.text, beds, actual);
    beds = actual;
  }
  stats.reached = true;
  return stats;
}

async function main() {
  if (!findChrome()) {
    console.error("Chrome が見つかりません");
    process.exit(2);
  }
  console.log(`種 ${FIRST}〜${FIRST + SEEDS - 1}、上限 ${STEPS} 手、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}、経緯は ${historyText(HISTORY)}${asker.replaying ? "、記録した Jev の答えで" : ""}`);
  const page = await openBrowser({ uuidIds: true });
  const notes = [];
  const rows = [];
  try {
    for (let seedValue = FIRST; seedValue < FIRST + SEEDS; seedValue += 1) {
      const target = newTarget(randomTools(seedValue));
      const result = {};
      for (const driver of DRIVERS) {
        result[driver] = await solve(page, driver, target, seedValue, notes);
      }
      console.log(`種 ${seedValue}（目的 ${describe(target)}）: ${DRIVERS.map((driver) => `${driver} ${cellOf(result[driver], STEPS)}`).join("、")}。${rateText(result.Jev)}`);
    }
  } catch (error) {
    console.log(`\n${error instanceof Finding ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await page.close();
    asker.save();
  }
  printReport(notes, asker);
}

await main();
