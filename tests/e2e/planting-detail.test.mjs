// 圃場図の品目名から作付の詳細を開くことと、定植の仕様が品目の設定値と違うときの添え書きを、Chrome で通して確かめる。
// 実行: node --test "tests/e2e/*.test.mjs"
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { findChrome, ID, openBrowser } from "./browser.mjs";

const AT = "2026-01-01T00:00:00Z";
const AREA = [[0, 0], [40, 0], [40, 20], [0, 20]];

const bed = (seq) => ({
  id: ID[`bed${seq}`],
  plan_id: ID.p1,
  block_id: ID.b1,
  seq,
  shape: [[seq * 3, 2], [seq * 3 + 1, 2], [seq * 3 + 1, 18], [seq * 3, 18]],
  start_date: null,
  removed_on: null,
});

// 品目の設定値は株間 15cm・条間 15cm・4 条。
// 畝1 は、計画に株間 30cm を入れ、30cm で植えた（計画の欄にも実績の欄にも添え書きが出る）。
// 畝2 は、品目の設定値のまま計画し、そのとおりに植えた（どちらにも出ない）
// name は実績の名前。ID と、対象の ID（名前に t を足す）を、そこから作る
const plantLog = (name, planting, bedId, workId, spec) => ({
  id: ID[name],
  field_id: ID.f1,
  date: "2026-10-15",
  end_date: null,
  work_type: "plant",
  finishes: true,
  spec,
  note: "",
  created_at: AT,
  targets: [{ id: ID[`${name}t`], log_id: ID[name], planting_id: planting, bed_id: bedId, block_id: null, work_id: workId, label: "", crop_name: "試験菜", area_m2: null }],
  inputs: [],
});

const seed = () => ({
  fields: [{ id: ID.f1, name: "試験の圃場", outline: AREA, note: "", active_plan_id: ID.p1, created_at: AT }],
  plans: [{ id: ID.p1, field_id: ID.f1, name: "プラン1" }],
  zones: [{ id: ID.z1, plan_id: ID.p1, kind: "tillable", name: "", shape: AREA, created_at: AT }],
  blocks: [{ id: ID.b1, plan_id: ID.p1, zone_id: ID.z1, name: "A", shape: [[1, 1], [39, 1], [39, 19], [1, 19]], start_date: null, end_date: null, created_at: AT }],
  beds: [bed(1), bed(2)],
  plantings: [
    { id: ID.pl1, plan_id: ID.p1, bed_id: ID.bed1, seq: 1, crop_id: ID.c1, crop_name: "試験菜", plant_gap_cm: 30 },
    { id: ID.pl2, plan_id: ID.p1, bed_id: ID.bed2, seq: 1, crop_id: ID.c1, crop_name: "試験菜" },
  ],
  works: ["pl1", "pl2"].map((planting) => ({
    id: ID[`w-${planting}`],
    plan_id: ID.p1,
    block_id: null,
    planting_id: ID[planting],
    work_type: "plant",
    seq: 1,
    plan_start: "2026-10-15",
    plan_end: "2026-10-15",
    note: "",
  })),
  workLogs: [
    plantLog("l1", ID.pl1, ID.bed1, ID["w-pl1"], { plant_gap_cm: 30, row_gap_cm: 15, row_count: 4 }),
    plantLog("l2", ID.pl2, ID.bed2, ID["w-pl2"], { plant_gap_cm: 15, row_gap_cm: 15, row_count: 4 }),
  ],
  crops: [{ id: ID.c1, name: "試験菜", mulch: false, bed_width_cm: 100, aisle_width_cm: 60, plant_gap_cm: 15, row_gap_cm: 15, row_count: 4, staggered: false }],
});

const options = { skip: findChrome() ? false : "Chrome が見つかりません" };
let page;

before(async () => {
  if (!options.skip) {
    page = await openBrowser({ uuidIds: true });
  }
});

after(async () => {
  await page?.close();
});

const notes = () => page.run(`[...document.querySelectorAll("#plantingBody .detail-crop-diff")].map((line) => line.textContent)`);

// 圃場図の、畝の文字の index 文字目の中心（圃場の座標）。index を省くと、品目名のまん中の文字
const charPoint = (selector, index = null) =>
  page.run(`(() => {
    const text = document.querySelector(${JSON.stringify(selector)});
    const start = Number(text.dataset.name || 0);
    const i = ${index} ?? Math.floor((start + text.getNumberOfChars()) / 2);
    const box = text.getExtentOfChar(i);
    const p = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(text.getScreenCTM());
    const world = new DOMPoint(p.x, p.y).matrixTransform(document.getElementById("map").getScreenCTM().inverse());
    return [world.x, -world.y];
  })()`);

async function openFromMap(planting) {
  await page.click('.tab-btn[data-view="map"]');
  const selector = `#map text[data-detail="${planting}"]`;
  await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, "品目名のある文字");
  await page.clickMap(await charPoint(selector));
  await page.waitFor(`location.hash === "#detail/planting/${planting}" && !document.getElementById("plantingView").hidden`, "作付の詳細が開く");
}

test("圃場図の品目名を押すと、その作付の詳細が開く", options, async () => {
  await page.loadApp(seed());
  await openFromMap(ID.pl1);
  assert.match(await page.run(`document.querySelector("#plantingBody .detail-title h2").textContent`), /^A 畝1 試験菜/);
  // 日程のタブが選ばれた形になる
  assert.equal(await page.run(`document.querySelector(".tab-btn.is-active").dataset.view`), "schedule");
  // 作業の表の文に、作付そのものを直す場所も書く（区画の作業の欄には書かない）
  const editNote = "作付を足す・消す、品目を替えるときは、「作付を直す」で工程の計画を開きます。";
  assert.equal(await page.run(`document.querySelector("#plantingBody .panel-heading .muted").textContent`), `計画の作業です。日付を押すと、計画を直す窓を開きます。${editNote}`);
  // 「作付を直す」は、この作付の畝を相手に、入力の窓を工程の計画のタブで開く（「＋ 作業を入力」は実績のタブのまま）
  await page.click('#plantingBody [data-act="edit-planting"]');
  await page.waitFor(`Boolean(document.querySelector('dialog.log-dialog[open] [data-pe="target"]'))`, "工程の計画のタブで開く");
  assert.equal(await page.run(`document.querySelector('dialog.log-dialog [data-act="kind"][data-kind="process"]').getAttribute("aria-pressed")`), "true");
  assert.equal(await page.run(`document.querySelector('dialog.log-dialog [data-pe="target"]').value`), `bed:${ID.bed1}`);
  await page.click('dialog.log-dialog .log-foot [data-act="close"]');
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "窓を閉じる");
  await page.click('#plantingBody [data-act="record"]');
  await page.waitFor(`Boolean(document.querySelector("dialog.log-dialog[open]"))`, "入力の窓");
  assert.equal(await page.run(`document.querySelector('dialog.log-dialog [data-act="kind"][data-kind="actual"]').getAttribute("aria-pressed")`), "true");
  await page.click('dialog.log-dialog .log-foot [data-act="close"]');
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "窓を閉じる");
  await page.click('.tab-btn[data-view="map"]');
  await page.clickMap([30, 10]);
  await page.waitFor(`document.getElementById("selectionTitle").textContent === "選択中: A"`, "区画を選ぶ");
  await page.click("#openScheduleBtn");
  await page.waitFor(`!document.getElementById("scheduleView").hidden && Boolean(document.querySelector("#blockRecord .muted"))`, "区画の作業の欄");
  assert.equal(await page.run(`document.getElementById("blockRecord").textContent.includes(${JSON.stringify(editNote)})`), false);
});

// 図の編集を開いたまま日程へ移って入力の窓で保存すると、図の編集の書きかけに入り、図を保存するまで DB に届かなかった（#21）
test("図の編集中は、作付の詳細の「作付を直す」も全体の頭の「＋ 作業を入力」も、入力の窓を開かずに知らせる", options, async () => {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="map"]');
  await page.click("#mapEditBtn");
  await page.waitFor(`!document.getElementById("mapBand").hidden`, "図の編集");
  const stopped = async (selector, what) => {
    await page.click(selector);
    await page.waitFor(`document.querySelector("dialog.notice[open]")?.textContent.includes("図の編集中です")`, `${what}の知らせ`);
    assert.equal(await page.run(`Boolean(document.querySelector("dialog.log-dialog[open]"))`), false, `${what}で入力の窓は開かない`);
    await page.click('dialog.notice[open] [data-action="cancel"]');
    await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "知らせを閉じる");
    assert.equal(await page.run(`document.getElementById("mapBand").hidden`), false, `${what}の知らせをキャンセルしても、編集は続く`);
  };
  // 作付の詳細の「作付を直す」（押した時点で止める入口）
  await page.run(`location.hash = "#detail/planting/${ID.pl1}"`);
  await page.waitFor(`Boolean(document.querySelector('#plantingBody [data-act="edit-planting"]')) && !document.getElementById("plantingView").hidden`, "作付の詳細");
  await stopped('#plantingBody [data-act="edit-planting"]', "作付を直す");
  // 全体の頭の「＋ 作業を入力」（押した時点では止めず、窓を開く所で止める）
  await page.run(`location.hash = "#schedule/all"`);
  await page.waitFor(`Boolean(document.querySelector('#blockHead [data-whole="record"]')) && !document.getElementById("scheduleView").hidden`, "日程の全体");
  await stopped('#blockHead [data-whole="record"]', "全体の入力");
  // 図に変更がなければ、知らせの窓で編集を閉じられる。画面は移らず、もう一度押すと開く
  await page.run(`location.hash = "#detail/planting/${ID.pl1}"`);
  await page.waitFor(`Boolean(document.querySelector('#plantingBody [data-act="edit-planting"]')) && !document.getElementById("plantingView").hidden`, "作付の詳細");
  await page.click('#plantingBody [data-act="edit-planting"]');
  await page.waitFor(`document.querySelector("dialog.notice[open]")?.textContent.includes("保存していない図の変更はありません")`, "変更がないときの知らせ");
  await page.click('dialog.notice[open] [data-action="close"]');
  await page.waitFor(`document.getElementById("mapBand").hidden && !document.querySelector("dialog.notice[open]")`, "図の編集を閉じる");
  assert.equal(await page.run(`document.getElementById("plantingView").hidden`), false, "作付の詳細のまま");
  await page.click('#plantingBody [data-act="edit-planting"]');
  await page.waitFor(`Boolean(document.querySelector('dialog.log-dialog[open] [data-pe="target"]'))`, "工程の計画のタブで開く");
  assert.deepEqual(page.errors, []);
});

test("畝の番号の所を押すと、作付の詳細には移らず、畝を選ぶ", options, async () => {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="map"]');
  await page.waitFor(`Boolean(document.querySelector('#map text[data-detail="${ID.pl1}"]'))`, "品目名のある文字");
  // 番号（1 文字目）の位置を、本物のマウスの操作で押す
  await page.clickMap(await charPoint(`#map text[data-detail="${ID.pl1}"]`, 0));
  await page.waitFor(`document.querySelector('#map polygon[data-shape="${ID.bed1}"]').classList.contains("is-selected")`, "畝を選ぶ");
  assert.equal(await page.run(`location.hash`), "#map");
});

test("圃場図で畝を選ぶと「作付の詳細を開く」、区画を選ぶと「日程で開く」が出る", options, async () => {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="map"]');
  // 畝1 の、文字のない所を押す
  await page.clickMap([3.5, 4]);
  await page.waitFor(`document.getElementById("selectionTitle").textContent === "選択中: A 畝1"`, "畝を選ぶ");
  assert.equal(await page.run(`document.getElementById("bedFields").textContent.includes("日程の「区画と畝」で行います")`), false);
  assert.equal(await page.run(`document.getElementById("openScheduleBtn").textContent`), "作付の詳細を開く");
  await page.click("#openScheduleBtn");
  await page.waitFor(`location.hash === "#detail/planting/${ID.pl1}" && !document.getElementById("plantingView").hidden`, "作付の詳細が開く");

  // 区画は、これまでどおり日程の画面で開く
  await page.click('.tab-btn[data-view="map"]');
  await page.clickMap([30, 10]);
  await page.waitFor(`document.getElementById("selectionTitle").textContent === "選択中: A"`, "区画を選ぶ");
  assert.equal(await page.run(`document.getElementById("openScheduleBtn").textContent`), "日程で開く");
  await page.click("#openScheduleBtn");
  // URL には、開いた区画が付く
  await page.waitFor(`location.hash === "#schedule/block/${ID.b1}" && !document.getElementById("scheduleView").hidden`, "日程が開く");
  assert.equal(await page.run(`document.getElementById("schedulePicker").value`), `block:${ID.b1}`);

  // 区画・畝の欄で畝を選ぶと、その畝の作付の詳細を開き、欄も詳細の上に移る。区画を選ぶと、日程の画面に戻る
  const pick = (value) =>
    page.run(`(() => { const s = document.getElementById("schedulePicker"); s.value = "${value}"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await pick(`bed:${ID.bed2}`);
  await page.waitFor(`location.hash === "#detail/planting/${ID.pl2}" && !document.getElementById("plantingView").hidden`, "畝2 の作付の詳細");
  assert.equal(await page.run(`document.getElementById("pickerPanel").parentElement.id`), "pickerSlotPlanting");
  assert.equal(await page.run(`document.getElementById("schedulePicker").value`), `bed:${ID.bed2}`);
  await pick(`block:${ID.b1}`);
  await page.waitFor(`location.hash === "#schedule/block/${ID.b1}" && !document.getElementById("scheduleView").hidden`, "区画の日程に戻る");
  assert.equal(await page.run(`document.getElementById("pickerPanel").parentElement.id`), "pickerSlotSchedule");
  assert.deepEqual(page.errors, []);
});

test("定植の仕様が品目の設定値と違えば、計画と実績の欄に添え書きが出る", options, async () => {
  await page.loadApp(seed());
  await openFromMap(ID.pl1);
  // 「計画」の表示では、計画の欄の添え書きだけ
  await page.click('#plantingBody [data-gantt-mode="plan"]');
  await page.waitFor(`document.querySelectorAll("#plantingBody .detail-crop-diff").length === 1`, "添え書きが 1 つ出る");
  assert.deepEqual(await notes(), ["株間の計画値30cmに対し、品目の設定値は15cmです。"]);
  // 「計画と実績」の表示では、計画どおりに植えていても、実績の欄にも出す
  await page.click('#plantingBody [data-gantt-mode="both"]');
  await page.waitFor(`document.querySelectorAll("#plantingBody .detail-crop-diff").length === 2`, "添え書きが 2 つ出る");
  assert.deepEqual(await notes(), ["株間の計画値30cmに対し、品目の設定値は15cmです。", "株間の実績値30cmに対し、品目の設定値は15cmです。"]);
  // 仕様の差は「計画との差」の欄には出さない（並べ直すものもないので、欄ごと出ない）
  assert.equal(await page.run(`Boolean(document.querySelector("#plantingBody .detail-diff"))`), false);

  // 品目の設定値どおりに計画し、植えた作付には出ない
  await openFromMap(ID.pl2);
  assert.deepEqual(await notes(), []);
});

test("作付の詳細から別のタブに移って日程のタブに戻ると、その作付の詳細を開く。次に開いたときも同じ", options, async () => {
  await page.loadApp(seed());
  await openFromMap(ID.pl2);
  const detailOf = (planting) => `location.hash === "#detail/planting/${planting}" && !document.getElementById("plantingView").hidden`;

  for (const view of ["map", "master"]) {
    await page.openView(view);
    await page.waitFor(`document.getElementById("plantingView").hidden`, `${view} に移る`);
    await page.click('.tab-btn[data-view="schedule"]');
    await page.waitFor(detailOf(ID.pl2), `${view} から戻ると、作付の詳細`);
  }

  await page.loadApp(seed(), { field_plan_prefs: await page.run(`localStorage.getItem("field_plan_prefs")`) });
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(detailOf(ID.pl2), "次に開いたときも、作付の詳細");

  // 作付の詳細で日程のタブを押すと、これまでどおり日程の画面。そのあとは、日程の画面に戻る
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`!document.getElementById("scheduleView").hidden && location.hash === "#schedule/block/${ID.b1}"`, "日程の画面");
  await page.click('.tab-btn[data-view="map"]');
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`!document.getElementById("scheduleView").hidden && document.querySelector('.strip-bed[data-bed="${ID.bed2}"]')?.classList.contains("is-selected")`, "日程の画面で、畝2 を選んだまま");
  assert.deepEqual(page.errors, []);
});

// 防除の記録。standard は記録した時点の使用基準の写し。totals と total_max は成分の順
const sprayLog = (id, date, inputs) => ({ ...plantLog(id, ID.pl2, ID.bed2, null, {}), date, work_type: "spray", finishes: false, inputs });
const sprayInput = (seq, regNo, name, ingredients, totals, totalMax, timesMax) => ({
  id: `${regNo}-${seq}`,
  seq,
  kind: "pesticide",
  reg_no: regNo,
  name,
  dilution: 1000,
  method: "散布",
  standard: { reg_no: regNo, product: name, ingredients, rows: [{ crop_name: "試験菜", crop: "試験菜", totals, total_max: totalMax, times_max: timesMax, preharvest_days: 1 }] },
});

test("農薬の使用回数: 最初に使った順に、成分の下にその成分を含む本剤を出す。条件は添え書き、黄色い枠は上限に達したものだけ", options, async () => {
  const data = seed();
  data.famic = { products: [], uses: [] };
  // DB と同じく、新しい記録が先
  data.workLogs.push(
    sprayLog("s2", "2026-10-25", [
      sprayInput(1, 2002, "乙水和剤", ["成分B", "成分A"], ["2回以内", "4回以内(粒剤は3回以内)"], [2, 4], 3),
      { id: "x-1", seq: 2, kind: "pesticide", reg_no: 3003, name: "写しのない剤", standard: null },
    ]),
    sprayLog("s1", "2026-10-20", [sprayInput(1, 1001, "甲粒剤", ["成分A", ""], ["4回以内(粒剤は3回以内)", ""], [4, null], 1)])
  );
  await page.loadApp(data);
  await openFromMap(ID.pl2);
  await page.waitFor(`Boolean(document.querySelector(".usage-table"))`, "使用回数の表");
  // 名前の後ろの作用機構分類のアイコンは除いて読む
  const rows = await page.run(`[...document.querySelectorAll(".usage-table tbody tr")].map((row) => row.className + "|" + (() => { const cell = row.cells[0].cloneNode(true); cell.querySelectorAll("svg").forEach((icon) => icon.remove()); return cell.textContent.trim(); })() + "|" + row.cells[1].textContent + "/" + row.cells[2].textContent)`);
  assert.deepEqual(rows, [
    "usage-ingredient|成分A条件: 4回以内(粒剤は3回以内)|2/4",
    "usage-product|本剤 甲粒剤|1/1",
    "usage-product|本剤 乙水和剤|1/3",
    "usage-ingredient|成分B|1/2",
    "usage-product|本剤 乙水和剤|1/3",
    "usage-product usage-alone|本剤 写しのない剤|1/-",
  ]);
  const notes = await page.run(`[...document.querySelectorAll("#plantingView .famic-warnings li")].map((item) => item.textContent)`);
  assert.deepEqual(notes, ["本剤 甲粒剤は上限に達しています。"], "条件は黄色い枠に出さない");
  assert.deepEqual(page.errors, []);
});

// 元に戻すは、その操作をした作付の詳細に移り、戻した計画の作業の日付の欄を光らせる
test("作付の詳細で計画の日付を直し、別の画面で元に戻すと、作付の詳細に戻って、計画の日付の欄が光る", options, async () => {
  await page.loadApp(seed());
  await openFromMap(ID.pl1);
  await page.waitFor(`location.hash === "#detail/planting/${ID.pl1}" && !document.getElementById("plantingView").hidden`, "作付の詳細が開く");
  await page.click(`[data-plan-edit="${ID["w-pl1"]}"]`);
  await page.waitFor(`Boolean(document.querySelector("dialog.plan-edit[open]"))`, "計画を直す窓");
  await page.run(`(() => { const input = document.querySelector('dialog.plan-edit [data-k="start"]'); input.value = "2026-10-20"; input.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await page.click('dialog.plan-edit [data-action="save"]');
  await page.waitSaved((data) => data.works.find((work) => work.id === ID["w-pl1"]).plan_start === "2026-10-20", "計画の保存");
  await page.click('.tab-btn[data-view="map"]');
  await page.waitFor(`!document.getElementById("appView").hidden`, "圃場図");

  await page.click("#undoBtn");
  await page.waitFor(`location.hash === "#detail/planting/${ID.pl1}" && !document.getElementById("plantingView").hidden`, "作付の詳細に戻る");
  await page.waitSaved((data) => data.works.find((work) => work.id === ID["w-pl1"]).plan_start === "2026-10-15", "計画が戻る");
  await page.waitFor(`document.querySelector('td.detail-plan[data-plan="${ID["w-pl1"]}"]')?.classList.contains("undo-flash")`, "計画の日付の欄が光る");
  assert.deepEqual(page.errors, []);
});

// 片方だけの日付の作業は、日程などの画面を落とした（#15、#17）。開始日だけは 1 日の作業にし、終了日だけと前後が逆は保存しない
test("作付の詳細の「計画を直す」: 終了日だけと、終了日が開始日より前は保存しない。開始日だけは 1 日の作業にする", options, async () => {
  await page.loadApp(seed());
  await openFromMap(ID.pl1);
  await page.waitFor(`location.hash === "#detail/planting/${ID.pl1}" && !document.getElementById("plantingView").hidden`, "作付の詳細が開く");
  const fill = (key, value) => page.run(`(() => { const input = document.querySelector('dialog.plan-edit [data-k="${key}"]'); input.value = "${value}"; })()`);
  const before = (await page.saved()).works.find((work) => work.id === ID["w-pl1"]);
  await page.click(`[data-plan-edit="${ID["w-pl1"]}"]`);
  await page.waitFor(`Boolean(document.querySelector("dialog.plan-edit[open]"))`, "計画を直す窓");

  await fill("start", "");
  await fill("end", "2026-10-20");
  await page.click('dialog.plan-edit [data-action="save"]');
  await page.waitFor(`document.querySelector('dialog.plan-edit [data-k="error"]').textContent === "開始日を入れてください。"`, "終了日だけは止める");
  await fill("start", "2026-10-21");
  await page.click('dialog.plan-edit [data-action="save"]');
  await page.waitFor(`document.querySelector('dialog.plan-edit [data-k="error"]').textContent === "終了日は、開始日より後の日にしてください。"`, "前後が逆は止める");
  assert.ok(await page.run(`Boolean(document.querySelector("dialog.plan-edit[open]"))`), "窓は開いたまま");
  const kept = (await page.saved()).works.find((work) => work.id === ID["w-pl1"]);
  assert.deepEqual([kept.plan_start, kept.plan_end], [before.plan_start, before.plan_end], "保存していない");

  await fill("end", "");
  await page.click('dialog.plan-edit [data-action="save"]');
  await page.waitSaved((data) => {
    const work = data.works.find((item) => item.id === ID["w-pl1"]);
    return work.plan_start === "2026-10-21" && work.plan_end === "2026-10-21";
  }, "開始日だけは 1 日の作業として保存");
  assert.deepEqual(page.errors, []);
});

const savedLogs = async () => (await page.saved()).workLogs;

test("作付の詳細の「計画に戻す」: つながった実績を消して未完了に戻し、元に戻すで実績が戻る", options, async () => {
  await page.loadApp(seed());
  await openFromMap(ID.pl1);
  await page.click('#plantingBody [data-gantt-mode="both"]');
  await page.click(`#plantingBody [data-revert="${ID["w-pl1"]}"]`);
  await page.waitFor(`document.querySelector("dialog.notice[open] .notice-text")?.textContent.includes("未完了に戻します")`, "確かめの窓");
  await page.click('dialog.notice[open] [data-action="delete"]');
  await page.waitSaved((data) => !data.workLogs.some((log) => log.id === ID.l1), "実績が消える");
  assert.deepEqual((await savedLogs()).map((log) => log.id), [ID.l2], "ほかの作付の実績は残る");
  await page.waitFor(`!document.querySelector('#plantingBody [data-revert="${ID["w-pl1"]}"]')`, "計画に戻すのボタンが消える");
  assert.equal(await page.run(`Boolean(document.querySelector("#plantingBody .detail-badge.is-missing"))`), true, "予定日を過ぎた未実施の計画に戻る");

  await page.click("#undoBtn");
  await page.waitSaved((data) => data.workLogs.some((log) => log.id === ID.l1), "元に戻すで実績が戻る");
  await page.waitFor(`Boolean(document.querySelector('#plantingBody [data-revert="${ID["w-pl1"]}"]'))`, "完了の表示に戻る");
  assert.deepEqual(page.errors, []);
});

test("「計画に戻す」: 実績がほかの畝にも付いていれば範囲を尋ね、この畝だけなら実績からその畝を外す", options, async () => {
  const data = seed();
  // 2 本の畝をまとめて完了にした実績 1 件
  data.workLogs = [{ ...data.workLogs[0], targets: [data.workLogs[0].targets[0], { ...data.workLogs[1].targets[0], id: ID.l1t2, log_id: ID.l1 }] }];
  await page.loadApp(data);
  await openFromMap(ID.pl1);
  await page.click('#plantingBody [data-gantt-mode="both"]');
  await page.click(`#plantingBody [data-revert="${ID["w-pl1"]}"]`);
  await page.waitFor(`document.querySelector("dialog.notice[open] .notice-text")?.textContent.includes("ほかの 1 か所")`, "範囲を尋ねる");
  assert.equal(await page.run(`document.querySelector('dialog.notice[open] [data-scope="all"]').textContent`), "実績ごと消して計画に戻す（2 か所）");
  await page.click('dialog.notice[open] [data-scope="one"]');
  await page.waitSaved((data) => data.workLogs[0]?.targets.length === 1, "その畝だけ外す");
  const [log] = await savedLogs();
  assert.equal(log.id, ID.l1, "実績は残す");
  assert.deepEqual(log.targets.map((target) => target.work_id), [ID["w-pl2"]], "ほかの畝の計画は完了のまま");
  assert.deepEqual(page.errors, []);
});

test("なくした畝と新しい畝: 欄と前後のリンクは表示日にある畝だけ。区画の作業と記録は、その作付に割り当てた分だけを出す", options, async () => {
  const data = seed();
  // 畝1 は 12/4 でなくし、同じ場所に 12/4 から畝3 を置いた。区画の耕うん（9/1）と、区画を対象にした収穫の記録（11/1）は、畝1・畝2 の作付のもの
  data.beds[0] = { ...data.beds[0], removed_on: "2026-12-04" };
  data.beds.push({ ...bed(1), id: ID.bed3, seq: 3, start_date: "2026-12-04" });
  data.plantings.push({ id: ID.pl3, plan_id: ID.p1, bed_id: ID.bed3, seq: 1, crop_id: ID.c1, crop_name: "新菜" });
  data.works.push(
    { id: ID.wb, plan_id: ID.p1, block_id: ID.b1, planting_id: null, work_type: "rotary", seq: 1, plan_start: "2026-09-01", plan_end: "2026-09-01", note: "" },
    { id: ID["w-pl3"], plan_id: ID.p1, block_id: null, planting_id: ID.pl3, work_type: "ridge", seq: 1, plan_start: "2026-12-10", plan_end: "2026-12-10", note: "" }
  );
  data.workLogs.push({
    id: ID.lb, field_id: ID.f1, date: "2026-11-01", end_date: null, work_type: "harvest", finishes: false, spec: {}, note: "", created_at: AT, inputs: [],
    targets: [{ id: ID.lbt, log_id: ID.lb, planting_id: null, bed_id: null, block_id: ID.b1, work_id: null, label: "A", crop_name: "", area_m2: 100 }],
  });
  await page.loadApp(data);
  await page.setValue("#viewDate", "2026-12-07");
  // 計画と実績を両方出す（表示は工程表と共有）
  const open = async (planting) => {
    await page.run(`location.hash = "#detail/planting/${planting}"`);
    await page.waitFor(`location.hash === "#detail/planting/${planting}" && !document.getElementById("plantingView").hidden && document.getElementById("schedulePicker").value !== ""`, `${planting} の詳細`);
  };
  const pickerBeds = () => page.run(`[...document.getElementById("schedulePicker").options].map((option) => option.value).filter((value) => value.startsWith("bed:")).sort().join()`);
  const laneNames = () => page.run(`[...document.querySelectorAll("#plantingBody .tl-label")].map((label) => label.textContent).filter(Boolean).join()`);
  const goLinks = () => page.run(`[...document.querySelectorAll("#plantingBody .detail-go")].map((button) => button.dataset.id).join()`);
  const tableText = () => page.run(`document.querySelector("#plantingBody table")?.textContent || ""`);

  await open(ID.pl3);
  await page.click('#plantingBody [data-gantt-mode="both"]');
  await page.waitFor(`document.querySelector('#plantingBody [data-gantt-mode="both"]').classList.contains("is-on") || document.querySelector('#plantingBody [data-gantt-mode="both"]').getAttribute("aria-pressed") === "true"`, "計画と実績");
  // 新しい畝の作付: 欄と前後のリンクに畝1（12/4 でなくした）は出ない。前の作付の区画の作業と記録は出ない
  await open(ID.pl3);
  assert.equal(await pickerBeds(), `bed:${ID.bed2},bed:${ID.bed3}`);
  assert.equal(await goLinks(), ID.pl2);
  assert.equal(await laneNames(), "畝立て");
  assert.doesNotMatch(await tableText(), /ロータリー|収穫/);

  // なくした畝の作付: 開いている畝は欄に残す。区画の耕うんと収穫の記録は、この作付のものとして出る
  await open(ID.pl1);
  assert.equal(await pickerBeds(), `bed:${ID.bed1},bed:${ID.bed2},bed:${ID.bed3}`);
  assert.match(await laneNames(), /^区画の作業/);
  assert.match(await tableText(), /ロータリー/);
  assert.match(await tableText(), /収穫/);

  // 表示日がなくした日（12/4）: 畝1 は、区画の最後に印を付けて欄と前後のリンクに出る（その日の区画の作業は畝1 の作付の分）
  // 表示日は、作付の詳細の「計画／実績／計画と実績」の左隣の欄で変える
  await open(ID.pl3);
  await page.setValue("#plantingBody .view-date-input", "2026-12-04");
  await page.waitFor(`document.querySelector("#plantingBody .view-date-input").value === "2026-12-04" && document.getElementById("viewDate").value === "2026-12-04"`, "表示日が変わる");
  const pickerLabels = () => page.run(`[...document.getElementById("schedulePicker").options].filter((option) => option.value.startsWith("bed:")).map((option) => option.textContent).join("/")`);
  await page.waitFor(`document.getElementById("schedulePicker").textContent.includes("でなくした")`, "なくした畝が欄に出る");
  // 畝の番号は振り直さない（畝3 は、なくした畝1 の場所でも 3 のまま）。欄は番号ではなく位置の順で、畝3 は畝2 より左
  assert.equal(await pickerLabels(), "A 畝3 新菜/A 畝2 試験菜/A 畝1 試験菜（12/4 でなくした）");
  assert.equal(await goLinks(), ID.pl2, "畝3 が先頭なので、次の畝2 だけ");
  // 欄から開いて日程の画面に戻ると、図にない畝1 ではなく区画を選び、畝のボタンは使えない
  await page.setValue("#schedulePicker", `bed:${ID.bed1}`);
  await page.waitFor(`location.hash === "#detail/planting/${ID.pl1}"`, "畝1 の作付を開く");
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`document.querySelectorAll("#strip .strip-bed").length === 2`, "図は表示日にある畝だけ");
  assert.equal(await page.run(`document.querySelector("#strip .strip-bed.is-selected")`), null);
  assert.equal(await page.run(`document.getElementById("stripRemoveBtn").disabled && document.getElementById("stripDeleteBtn").disabled`), true);
  // 工程表の畝も欄と同じ: 表示日にある畝と、表示日になくした畝だけ
  await page.setValue("#schedulePicker", "all");
  const ganttBeds = () => page.run(`[...document.querySelectorAll("#gantt .gantt-row[data-bed]")].map((row) => row.dataset.bed).join()`);
  await page.waitFor(`document.querySelectorAll("#gantt .gantt-row[data-bed]").length === 3`, "12/4 は畝1 も出る");
  assert.equal(await ganttBeds(), `${ID.bed3},${ID.bed2},${ID.bed1}`, "工程表も欄と同じ位置の順");
  await page.setValue("#ganttDate .view-date-input", "2026-12-07");
  await page.waitFor(`document.querySelectorAll("#gantt .gantt-row[data-bed]").length === 2`, "12/7 は前になくした畝1 を出さない");
  assert.equal(await ganttBeds(), `${ID.bed3},${ID.bed2}`);
  assert.deepEqual(page.errors, []);
});
