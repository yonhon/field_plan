// 畝の図で、同じ目的の配置を、3 つの選び方で解かせて比べる（試し）。決まりの手（bed-model.mjs の toward）、Jev（候補ごとの確率を
// 尋ね、いちばん高い手を選ぶ）、でたらめ（候補から等しく選ぶ）。手数と、Jev が目的に近づく手を選んだ割合を数え、
// Jev が近づかない手を選んだ所や、どの手にも自信がなかった所を、画面の作りの見直し候補として出す（人が見て判断する）。
// 寄り道はしない。操作のたびに、strip-goal.mjs と同じく見込み・元に戻す・画面と DB の畝を確かめる。解かせるループは compare-core.mjs の runCompare。
// 行き詰まりでは打ち切らない（でたらめも上限まで流す）。
// 普段の通しテストには入れない。Jev を呼ぶので、TypeSafe のキーが要る（docs/development.md の「操作を乱数で選んで流す」）。
// 実行: TYPESAFE_API_KEY=... node tests/random/strip-compare.mjs [--seed 最初の種] [--seeds 種の数] [--steps 上限] [--drivers 決まり,Jev,でたらめ]
//       [--history 手数] [--record ファイル] [--replay ファイル]
import { seed } from "../e2e/strip-tools.mjs";
import { AISLE, WIDTHS, compare, describe, distance, expect, layout, newTarget, reached, toward } from "./bed-model.mjs";
import { host } from "./compare-host.mjs";
import { runCompare } from "./compare-core.mjs";
import { checkBeds, fail, openSchedule, parseArgs, perform, randomTools, settle, snapshot, undoModel } from "./tools.mjs";

// 今の画面でできる操作の候補。文は、利用者に見える言葉で書く
function candidates({ model: beds, now }) {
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

// Jev に見せる画面の要約。今の畝、目的、元に戻す・やり直すが押せるか、直前の操作、経緯
function jevState(page, { model: beds, now }, target, { recent, history }) {
  const show = (list) => list.map((bed, i) => ({ position: i + 1, width_cm: bed.width, planting: bed.crop ? "試験菜" : "なし" }));
  return {
    screen: "畑の計画アプリの、日程の画面にある区画の畝の図。畝は左から右へ並ぶ。畝ごとに幅（cm）と作付（品目）がある。",
    beds_now: show(beds),
    goal: show(target),
    goal_note: "目的は、左から順に、畝の幅と作付が goal と同じになること。畝の本数も goal と同じにする。",
    undo_available: now.undo,
    redo_available: now.redo,
    recent_actions: recent,
    ...history,
  };
}

// 区画を読み込み、日程の画面を開く
async function begin(page, start, log) {
  await page.loadApp(seed(3));
  await openSchedule(page);
  const { now } = await settle(page, log, false);
  return { model: layout(await page.saved(), now.date), now, history: undoModel() };
}

// 手を打ち、見込み・元に戻す・画面と DB の畝を確かめる
async function act(page, { model: beds, history }, chosen, { log }) {
  const before = await snapshot(page);
  const { label, expectStatus, note } = await perform(page, chosen.action);
  const settled = await settle(page, log, expectStatus);
  const { now } = settled;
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
  return { session: { model: actual, now, history }, seen: [...(note ? [note] : []), ...settled.seen] };
}

await runCompare(parseArgs(process.argv.slice(2)), {
  host,
  task: "You operate this screen for a farmer. Choose the single next action that brings the beds on screen closer to the goal layout, comparing beds left to right by position.",
  steps: 25,
  stuck: false,
  seed: (seedValue) => {
    const target = newTarget(randomTools(seedValue));
    return { target, label: `（目的 ${describe(target)}）` };
  },
  begin,
  describe,
  reached,
  toward,
  expect,
  score: distance,
  candidates,
  jevState,
  act,
});
