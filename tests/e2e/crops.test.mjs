// 品目の画面を、Chrome で通して確かめる。実行: node --test "tests/e2e/*.test.mjs"
// 値を変えると保存して表を作り直す。作り直したあとも、Tab で移った先の欄にカーソルが残ることを確かめる
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { findChrome, ID, openBrowser } from "./browser.mjs";

const AT = "2026-01-01T00:00:00Z";
const AREA = [[0, 0], [40, 0], [40, 20], [0, 20]];

const seed = () => ({
  fields: [{ id: ID.f1, name: "試験の圃場", outline: AREA, note: "", created_at: AT }],
  plans: [{ id: ID.p1, field_id: ID.f1, name: "プラン1" }],
  zones: [],
  blocks: [],
  beds: [],
  plantings: [],
  works: [],
  crops: [
    { id: ID.c1, name: "一の菜", variety: "", bed_width_cm: 100, aisle_width_cm: 60 },
    { id: ID.c2, name: "二の菜", variety: "", bed_width_cm: 100, aisle_width_cm: 60 },
  ],
  fertilizers: [{ id: ID.fe1, name: "試験の肥料", n_pct: 10, p_pct: 10, k_pct: 10 }],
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

// カーソルのある欄。「行の ID:欄の名前」
const focused = () => page.run(`(() => { const el = document.activeElement; return \`\${el.closest("tr[data-id]")?.dataset.id}:\${el.dataset.field}\`; })()`);

// 保存して、表を作り直すまで待つ（保存の状態を「保存しました」と出したすぐあとに、表を作り直す）
const saved = () => page.waitFor(`document.getElementById("saveStatus").textContent === "保存しました"`, "保存");
const clearStatus = () => page.run(`document.getElementById("saveStatus").textContent = ""`);

test("品目の表: 値を変えて Tab を押すと、保存して作り直したあとも、右隣の欄に入っている", options, async () => {
  await page.loadApp(seed());
  await page.openView("master");
  // 2 行目の品目の名前を変えて、Tab で品種の欄へ
  await page.run(`document.querySelector('#cropTable tr[data-id="${ID.c2}"] [data-field="name"]').select()`);
  await clearStatus();
  await page.type("三の菜");
  await page.press("Tab");
  await saved();
  assert.equal(await page.run(`document.querySelector('#cropTable tr[data-id="${ID.c2}"] [data-field="name"]').value`), "三の菜");
  assert.equal(await focused(), `${ID.c2}:variety`);
  // 欄に入ったあとで、ほかの欄の保存が終わって作り直したときも、入っている欄に残る（DB への保存が遅いとき）
  await clearStatus();
  await page.run(`(() => {
    const note = document.querySelector('#cropTable tr[data-id="${ID.c1}"] [data-field="note"]');
    note.value = "メモ";
    note.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await saved();
  assert.equal(await focused(), `${ID.c2}:variety`);
  // 数の欄でも同じ。畝幅を変えて Tab で隙間の欄へ
  await page.run(`document.querySelector('#cropTable tr[data-id="${ID.c1}"] [data-field="bed_width_cm"]').select()`);
  await clearStatus();
  await page.type("120");
  await page.press("Tab");
  await saved();
  assert.equal(await focused(), `${ID.c1}:aisle_width_cm`);
  assert.equal((await page.saved()).crops.find((crop) => crop.id === ID.c1).bed_width_cm, 120);
  assert.deepEqual(page.errors, []);
});

// ---- 台帳のサブタブ ----

const shownPanel = () => page.run(`[...document.querySelectorAll("[data-masterpanel]")].filter((panel) => !panel.hidden).map((panel) => panel.dataset.masterpanel).join()`);
const openOn = (tab) => page.waitFor(`location.hash === "#master/${tab}" && document.querySelector('[data-masterpanel="${tab}"]').hidden === false`, `台帳の ${tab} が開く`);

test("台帳: サブタブごとに URL を持ち、戻るで前のサブタブに戻る。最後に開いたサブタブを、次に台帳を開いたときと開き直したときに開く", options, async () => {
  await page.loadApp(seed());
  await page.openView("master");
  await openOn("crops");
  // 台帳はメニューから開く画面なので、上のタブはどれも選ばない
  assert.equal(await page.run(`document.querySelector(".tab-btn.is-active") === null`), true);
  assert.deepEqual(await page.run(`[...document.querySelectorAll("[data-mastertab]")].map((tab) => tab.textContent)`), ["品目", "工程作業日数", "肥料"]);

  await page.click('[data-mastertab="fertilizers"]');
  await openOn("fertilizers");
  assert.equal(await shownPanel(), "fertilizers");
  await page.click('[data-mastertab="work-days"]');
  await openOn("work-days");
  assert.ok(await page.run(`document.querySelectorAll("#typeRows tr").length > 0`), "工程作業日数の表");
  await page.run("history.back()");
  await openOn("fertilizers");

  // ほかのタブに移ってから戻ると、最後に開いたサブタブ
  await page.click('.tab-btn[data-view="map"]');
  await page.openView("master");
  await openOn("fertilizers");
  // 開き直したとき（URL がないとき）も
  await page.run(`location.hash = ""; location.reload()`);
  await page.waitFor(`document.getElementById("viewTabs")?.hidden === false`, "開き直す");
  await page.openView("master");
  await openOn("fertilizers");
  assert.deepEqual(page.errors, []);
});

test("台帳: 前の品目の画面の URL（#crops）は、台帳の品目を開く", options, async () => {
  await page.loadApp(seed());
  await page.run(`location.hash = "#crops"; location.reload()`);
  await openOn("crops");
  assert.deepEqual(page.errors, []);
});

test("台帳: 品目の表を横に送っても、品目の名前の列は左に残る。スマホでは工程作業日数を見るだけで出す", options, async () => {
  await page.viewport(390);
  try {
    await page.loadApp(seed());
    await page.openView("master");
    await openOn("crops");
    const left = () => page.run(`Math.round(document.querySelector('#cropTable tr[data-id="${ID.c1}"] td').getBoundingClientRect().left - document.querySelector("#cropTable").closest(".table-scroll").getBoundingClientRect().left)`);
    // 入力欄の代わりに、名前の文字を出す（欄の幅で切れない）
    assert.equal(await page.run(`getComputedStyle(document.querySelector('#cropTable tr[data-id="${ID.c1}"] [data-field="name"]')).display`), "none");
    assert.equal(await page.run(`document.querySelector('#cropTable tr[data-id="${ID.c1}"] .cell-value').textContent`), await page.run(`document.querySelector('#cropTable tr[data-id="${ID.c1}"] [data-field="name"]').value`));
    assert.ok(await page.run(`document.querySelector('#cropTable tr[data-id="${ID.c1}"] .cell-value').offsetWidth > 0`));
    const before = await left();
    await page.run(`document.querySelector("#cropTable").closest(".table-scroll").scrollLeft = 300`);
    assert.equal(await page.run(`document.querySelector("#cropTable").closest(".table-scroll").scrollLeft > 0`), true, "横に送れる");
    assert.equal(await left(), before, "名前の列は動かない");

    await page.click('[data-mastertab="work-days"]');
    await openOn("work-days");
    assert.equal(await page.run(`getComputedStyle(document.querySelector("#typeRows input")).pointerEvents`), "none", "スマホでは直せない");
    assert.deepEqual(page.errors, []);
  } finally {
    await page.viewport();
  }
});

// ---- 品目と肥料の表の並べ替えと、行の「＋」「✕」 ----

const order = (table) => page.run(`[...document.querySelectorAll('#${table} tbody tr[data-id]')].map((row) => row.dataset.id).join()`);
const names = (table) => page.run(`[...document.querySelectorAll('#${table} tbody tr[data-id] [data-field="name"]')].map((input) => input.value).join()`);

test("台帳: 見出しを押すとその列で並べ替え、もう一度押すと逆の順。肥料の列は銘柄で並ぶ", options, async () => {
  const data = seed();
  data.crops = [
    { id: ID.c1, name: "あの菜", bed_width_cm: 100, grow_days: 50, fertilizer_id: ID.fe2 },
    { id: ID.c2, name: "いの菜", bed_width_cm: 80, grow_days: null, fertilizer_id: ID.fe1 },
    { id: ID.c3, name: "うの菜", bed_width_cm: 120, grow_days: 30, fertilizer_id: null },
  ];
  data.fertilizers = [
    { id: ID.fe1, name: "あ肥料", n_pct: 8, p_pct: 0, k_pct: 0 },
    { id: ID.fe2, name: "い肥料", n_pct: 15, p_pct: 0, k_pct: 0 },
  ];
  await page.loadApp(data);
  await page.openView("master");
  await openOn("crops");
  assert.equal(await order("cropTable"), `${ID.c1},${ID.c2},${ID.c3}`);
  await page.click('#cropTable [data-sort="bed_width_cm"]');
  assert.equal(await order("cropTable"), `${ID.c2},${ID.c1},${ID.c3}`);
  assert.equal(await page.run(`document.querySelector('#cropTable [data-sort="bed_width_cm"]').closest("th").getAttribute("aria-sort")`), "ascending");
  await page.click('#cropTable [data-sort="bed_width_cm"]');
  assert.equal(await order("cropTable"), `${ID.c3},${ID.c1},${ID.c2}`);
  // 空の値は、どちらの向きでも最後
  await page.click('#cropTable [data-sort="grow_days"]');
  assert.equal(await order("cropTable"), `${ID.c3},${ID.c1},${ID.c2}`);
  await page.click('#cropTable [data-sort="grow_days"]');
  assert.equal(await order("cropTable"), `${ID.c1},${ID.c3},${ID.c2}`);
  assert.equal(await page.run(`document.querySelectorAll('#cropTable th[aria-sort]').length`), 1, "印は並べ替えている列だけ");
  await page.click('#cropTable [data-sort="fertilizer_id"]');
  assert.equal(await order("cropTable"), `${ID.c2},${ID.c1},${ID.c3}`);

  await page.click('[data-mastertab="fertilizers"]');
  await openOn("fertilizers");
  await page.click('#fertilizerTable [data-sort="n_pct"]');
  await page.click('#fertilizerTable [data-sort="n_pct"]');
  assert.equal(await order("fertilizerTable"), `${ID.fe2},${ID.fe1}`);
  assert.deepEqual(page.errors, []);
});

test("台帳: 行の「＋」で、その行のすぐ下に新しい行を足して名前の欄を選ぶ。「✕」で確かめてから消す", options, async () => {
  const data = seed();
  // 読み込みは名前の順
  data.crops = ["あの菜", "いの菜", "うの菜"].map((name, i) => ({ id: ID[`c${i + 1}`], name, variety: "", bed_width_cm: 100, aisle_width_cm: 60 }));
  await page.loadApp(data);
  await page.openView("master");
  await openOn("crops");
  await clearStatus();
  await page.click(`#cropTable tr[data-id="${ID.c1}"] [data-action="add"]`);
  await saved();
  assert.equal(await names("cropTable"), "あの菜,新しい品目,いの菜,うの菜");
  assert.equal(await page.run(`document.activeElement.value`), "新しい品目", "名前の欄を選んでいる");
  // 足した行の下にも足せる
  await clearStatus();
  await page.click('#cropTable tbody tr:nth-child(2) [data-action="add"]');
  await saved();
  assert.equal(await names("cropTable"), "あの菜,新しい品目,新しい品目 2,いの菜,うの菜");
  assert.equal((await page.saved()).crops.length, 5);
  // 見出しで並べ替えると、足した行も並べ替えた場所に移る
  await page.click('#cropTable [data-sort="name"]');
  assert.equal(await names("cropTable"), "あの菜,いの菜,うの菜,新しい品目,新しい品目 2");

  // 「✕」は、キャンセルなら消さない
  await page.click(`#cropTable tr[data-id="${ID.c2}"] [data-action="delete"]`);
  await page.click('dialog[open] [data-action="cancel"]');
  assert.equal(await page.run(`document.querySelectorAll('#cropTable tbody tr[data-id]').length`), 5);
  await clearStatus();
  await page.click(`#cropTable tr[data-id="${ID.c2}"] [data-action="delete"]`);
  await page.click('dialog[open] [data-action="delete"]');
  await saved();
  assert.equal(await page.run(`Boolean(document.querySelector('#cropTable tr[data-id="${ID.c2}"]'))`), false);
  assert.equal((await page.saved()).crops.some((crop) => crop.id === ID.c2), false);
  assert.deepEqual(page.errors, []);
});

test("台帳: 肥料がないときは、表の中の「肥料を追加」で足す", options, async () => {
  const data = seed();
  data.fertilizers = [];
  await page.loadApp(data);
  await page.openView("master");
  await page.click('[data-mastertab="fertilizers"]');
  await openOn("fertilizers");
  await clearStatus();
  await page.click('#fertilizerTable [data-action="add"]');
  await saved();
  assert.equal(await names("fertilizerTable"), "新しい肥料");
  assert.equal((await page.saved()).fertilizers.length, 1);
  assert.deepEqual(page.errors, []);
});

test("台帳: 肥料の窒素・リン酸・カリの欄は空にできない。空にすると知らせて、元の値に戻す", options, async () => {
  await page.loadApp(seed());
  await page.openView("master");
  await page.click('[data-mastertab="fertilizers"]');
  await openOn("fertilizers");
  const INPUT = `#fertilizerTable tr[data-id="${ID.fe1}"] [data-field="n_pct"]`;
  await clearStatus();
  await page.run(`(() => { const el = document.querySelector('${INPUT}'); el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await page.waitFor(`document.querySelector("dialog.notice[open] .notice-text")?.textContent === "数を入れてください。"`, "知らせ");
  assert.equal(await page.run(`document.querySelector('${INPUT}').value`), "10", "元の値に戻る");
  await page.click('dialog.notice[open] [data-action="close"]');
  assert.equal(await page.run(`document.getElementById("saveStatus").textContent`), "", "保存は送らない");
  assert.equal((await page.saved()).fertilizers.find((row) => row.id === ID.fe1).n_pct, 10);
  assert.deepEqual(page.errors, []);
});

// 大きすぎる日数で日付を足すと、日程などの画面が例外になった（#18）。日数の欄は 3650 日まで。超えたら知らせて、元の値に戻す
test("台帳: 品目の日数と、工程作業の日数・あける日数は 3650 日まで。超えると知らせて、保存せずに元の値に戻す", options, async () => {
  await page.loadApp(seed());
  await page.openView("master");
  const change = (selector, value) =>
    page.run(`(() => { const el = document.querySelector('${selector}'); el.value = "${value}"; el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  const noticed = async (text) => {
    await page.waitFor(`document.querySelector("dialog.notice[open] .notice-text")?.textContent === "${text}"`, text);
    await page.click('dialog.notice[open] [data-action="close"]');
  };

  await page.click('[data-mastertab="crops"]');
  await openOn("crops");
  const GROW = `#cropTable tr[data-id="${ID.c1}"] [data-field="grow_days"]`;
  await clearStatus();
  await change(GROW, "99999999");
  await noticed("0 から 3650 までの日数を入れてください。");
  assert.equal(await page.run(`document.querySelector('${GROW}').value`), "", "元の値に戻る");
  assert.equal(await page.run(`document.getElementById("saveStatus").textContent`), "", "保存は送らない");
  await change(GROW, "3650");
  await saved();
  assert.equal((await page.saved()).crops.find((row) => row.id === ID.c1).grow_days, 3650, "上限ちょうどは入る");

  await page.click('[data-mastertab="work-days"]');
  await openOn("work-days");
  const DAYS = '#typeRows tr[data-code="ridge"] [data-field="default_days"]';
  const GAP = '#typeRows tr[data-code="ridge"] [data-field="min_gap_days"]';
  const before = await page.run(`document.querySelector('${DAYS}').value`);
  await change(DAYS, "999999999");
  await noticed("1 から 3650 までの日数を入れてください。");
  assert.equal(await page.run(`document.querySelector('${DAYS}').value`), before, "元の値に戻る");
  await change(DAYS, "0");
  await noticed("1 から 3650 までの日数を入れてください。");
  await change(GAP, "3651");
  await noticed("0 から 3650 までの日数を入れてください。");
  // ローカルの保存は、作業の種類を直すまで行を持たない。本物の DB は、初めの行を持つ
  const ridge = (await page.saved()).workTypes?.find((type) => type.code === "ridge");
  assert.ok(!ridge || (String(ridge.default_days) === before && ridge.min_gap_days < 3651), "作業の種類は保存していない");
  assert.deepEqual(page.errors, []);
});
