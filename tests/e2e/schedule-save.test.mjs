// 日程の操作（工程表の帯をずらす、畝の図で品目を入れた畝を足す）が、保存の返事を待たずに描き、
// 返事が来るまでは次の書き換えを止め、保存に失敗したら画面を保存されている内容に戻すことを、Chrome で通して確かめる。
// 保存の遅れと失敗は、ローカルの保存の試験の設定（field_plan_local_test）で作る。実行: node --test "tests/e2e/*.test.mjs"
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ID, LOCAL_ONLY, findChrome, idName, openBrowser } from "./browser.mjs";

const AT = "2026-01-01T00:00:00Z";
const AREA = [[0, 0], [40, 0], [40, 20], [0, 20]];
// 工程表は今日からの期間を描くので、作業の日は今日から数える
const day = (offset) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const START = day(10);

// 区画 1 つ、畝 1 本（作付なし）。区画に日付の入った耕うんの作業が 1 つ
const seed = () => ({
  fields: [{ id: ID.f1, name: "試験の圃場", outline: AREA, note: "", active_plan_id: ID.p1, created_at: AT }],
  plans: [{ id: ID.p1, field_id: ID.f1, name: "プラン1" }],
  zones: [{ id: ID.z1, plan_id: ID.p1, kind: "tillable", name: "", shape: AREA, created_at: AT }],
  blocks: [{ id: ID.b1, plan_id: ID.p1, zone_id: ID.z1, name: "A", shape: [[1, 1], [39, 1], [39, 19], [1, 19]], start_date: null, end_date: null, created_at: AT }],
  beds: [{ id: ID.bed1, plan_id: ID.p1, block_id: ID.b1, seq: 1, shape: [[3, 2], [4, 2], [4, 18], [3, 18]], start_date: null, removed_on: null }],
  plantings: [],
  works: [{ id: ID.w1, plan_id: ID.p1, block_id: ID.b1, planting_id: null, work_type: "rotary", seq: 1, plan_start: START, plan_end: day(12), note: "", cancelled_on: null, detail: {} }],
  crops: [{ id: ID.c1, name: "試験菜", mulch: false, bed_width_cm: 100, aisle_width_cm: 60 }],
});

const options = { skip: findChrome() ? false : "Chrome が見つかりません" };
let page;

before(async () => {
  if (!options.skip) {
    page = await openBrowser();
  }
});

after(async () => {
  await page?.close();
});

beforeEach(() => {
  page?.errors.splice(0);
});

const BAR = `#gantt .gantt-bar[data-id="${ID.w1}"]`;
const barX = () => page.run(`document.querySelector(${JSON.stringify(BAR)}).getBoundingClientRect().x`);
const savedStart = async () => (await page.saved()).works.find((work) => work.id === ID.w1).plan_start;
const status = () => page.run('document.getElementById("saveStatus").textContent');
const slowSaves = (control) => page.run(`localStorage.setItem("field_plan_local_test", ${JSON.stringify(JSON.stringify(control))})`);
const SAVING = 'document.body.classList.contains("schedule-saving")';

async function openSchedule() {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(BAR)}))`, "工程表に帯が出る");
}

test("工程表: 帯をずらすと、保存の返事を待たずに描き、返事までは次の書き換えを止める", { ...options, skip: options.skip || LOCAL_ONLY }, async () => {
  await openSchedule();
  const before = await barX();
  await slowSaves({ delay: 1500 });
  await page.drag(BAR, 60);

  // 返事の前: 帯はずらした先に描いてあり、保存はまだ
  await page.waitFor('document.getElementById("saveStatus").textContent === "保存中…"', "保存の返事を待つ");
  const moved = await barX();
  assert.ok(moved - before > 20, `帯がずらした先に出る（${before} → ${moved}）`);
  assert.equal(await savedStart(), START, "まだ保存していない");
  assert.equal(await page.run(SAVING), true, "書き換えの操作を止めている");

  // 返事の前に、帯をもう一度ずらそうとしても動かず、知らせる
  await page.drag(BAR, 60);
  assert.equal(await barX(), moved, "待っているあいだは動かない");
  assert.match(await status(), /保存が終わってから操作してください/);

  // 返事のあと: 保存され、帯は同じ位置のまま（描き直して跳ばない）
  await page.waitFor(`!${SAVING}`, "保存の返事");
  assert.notEqual(await savedStart(), START, "ずらした日で保存した");
  assert.equal(await barX(), moved, "返事のあとも同じ位置");
  assert.equal(await status(), "保存しました");
  assert.deepEqual(page.errors, []);
});

test("工程表: 保存に失敗したら知らせ、画面を保存されている内容に戻す", { ...options, skip: options.skip || LOCAL_ONLY }, async () => {
  await openSchedule();
  const before = await barX();
  await slowSaves({ delay: 300, fail: true });
  await page.drag(BAR, 60);
  await page.waitFor('document.getElementById("saveStatus").textContent === "保存中…"', "保存の返事を待つ");
  assert.ok((await barX()) - before > 20, "失敗の返事の前は、ずらした先に出る");

  await page.waitFor(`document.querySelector("dialog.notice[open] .notice-text")?.textContent.includes("保存できませんでした。画面を、保存されている内容に戻します。")`, "失敗の知らせ");
  await page.waitFor(`!${SAVING}`, "読み直しを終える");
  assert.equal(await savedStart(), START, "保存されていない");
  assert.equal(await barX(), before, "帯は元の位置に戻る");
  await slowSaves({});
  await page.click('dialog.notice [data-action="close"]');
  assert.deepEqual(page.errors, []);
});

test("畝の図: 品目を選んで畝を足すと、保存の返事を待たずに作付と作業を描く", { ...options, skip: options.skip || LOCAL_ONLY }, async () => {
  await openSchedule();
  await page.setValue("#stripCrop", ID.c1);
  await slowSaves({ delay: 400 });
  await page.click("#stripAddBtn");
  // 表示日（今日）から並べると、区画の耕うん（10〜12 日後）と重なるので、どうするかを尋ねる。準備のあとから入れる
  await page.waitFor(`document.querySelector("dialog.notice[open]")?.textContent.includes("区画の作業 ロータリー")`, "準備と重なると尋ねる");
  await page.click('dialog.notice[open] [data-action="after"]');

  // 返事の前: 足した畝の行に、ひな形の作業の帯が出ている。作業はまだ保存していない
  await page.waitFor('document.getElementById("saveStatus").textContent === "保存中…"', "保存の返事を待つ");
  const newRowBars = `[...document.querySelectorAll("#gantt .gantt-row[data-bed]")].filter((row) => row.dataset.bed !== "${ID.bed1}").reduce((sum, row) => sum + row.querySelectorAll(".gantt-bar").length, 0)`;
  assert.ok((await page.run(newRowBars)) > 0, "足した畝の帯が出る");
  assert.deepEqual((await page.saved()).works.map((work) => work.id), [ID.w1], "作業はまだ保存していない");

  await page.waitFor(`!${SAVING} && document.getElementById("saveStatus").textContent === "保存しました"`, "保存の返事");
  const data = await page.saved();
  assert.deepEqual(data.plantings.map((planting) => planting.crop_name), ["試験菜"]);
  assert.ok(data.works.length > 1, "ひな形の作業を保存した");
  const first = data.works.filter((work) => work.planting_id).map((work) => work.plan_start).sort()[0];
  assert.equal(first, day(13), "耕うんの次の日から並べる");
  assert.deepEqual(page.errors, []);
});

// 計画の日がなく実績だけある畝立てと、2 本の収穫の作付（2026-12-08 の区画4 畝1 と同じ形）
const withDoneRidge = () => {
  const data = seed();
  data.plantings = [{ id: ID.pl1, plan_id: ID.p1, bed_id: ID.bed1, seq: 1, crop_id: ID.c1, crop_name: "試験菜" }];
  const work = (id, seq, workType, start, end = start) => ({ id, plan_id: ID.p1, block_id: null, planting_id: ID.pl1, work_type: workType, seq, plan_start: start, plan_end: end, note: "", cancelled_on: null, detail: {} });
  data.works = [work(ID.rdg, 1, "ridge", null), work(ID.h1, 2, "harvest", day(20), day(22)), work(ID.h2, 3, "harvest", day(23))];
  data.workLogs = [{
    id: ID.l1, field_id: ID.f1, date: day(-5), end_date: null, work_type: "ridge", finishes: true, spec: {}, note: "", created_at: AT,
    targets: [{ id: ID.t1, log_id: ID.l1, planting_id: ID.pl1, bed_id: ID.bed1, block_id: null, work_id: ID.rdg, label: "A 畝1 試験菜", crop_name: "試験菜", area_m2: 30, spray_l: null }],
    inputs: [],
  }];
  return data;
};
const seqs = async () => Object.fromEntries((await page.saved()).works.map((work) => [idName(work.id), work.seq]));
const REVERSED = `[...document.querySelectorAll("#problemList li")].some((li) => li.textContent.includes("順番が逆"))`;

test("工程表: 作業を消しても、実績だけある作業の順番を後ろへ回さない", options, async () => {
  await page.loadApp(withDoneRidge());
  await page.click('.tab-btn[data-view="schedule"]');
  await page.click(`#gantt .gantt-bar[data-id="${ID.h2}"]`);
  await page.click("#deletePickedBtn");
  await page.click('dialog[open] [data-action="delete"]');
  await page.waitFor(`!document.querySelector('#gantt .gantt-bar[data-id="${ID.h2}"]') && !${SAVING}`, "消える");
  await page.waitSaved((data) => !data.works.some((work) => work.id === ID.h2), "保存される");
  assert.deepEqual(await seqs(), { rdg: 1, h1: 2 }, "残りの順番はそのまま");
  assert.equal(await page.run(REVERSED), false, "順番が逆の警告を出さない");
  assert.deepEqual(page.errors, []);
});

test("工程表: 帯をずらしたあとの並べ替えは、実績のある作業を実績の日で並べる", options, async () => {
  await page.loadApp(withDoneRidge());
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`Boolean(document.querySelector('#gantt .gantt-bar[data-id="${ID.h2}"]'))`, "工程表に帯が出る");
  await page.drag(`#gantt .gantt-bar[data-id="${ID.h2}"]`, 60);
  await page.waitFor(`!${SAVING} && document.getElementById("saveStatus").textContent === "保存しました"`, "保存の返事");
  assert.deepEqual(await seqs(), { rdg: 1, h1: 2, h2: 3 }, "畝立ては先頭のまま");
  assert.equal(await page.run(REVERSED), false, "順番が逆の警告を出さない");
  assert.deepEqual(page.errors, []);
});
