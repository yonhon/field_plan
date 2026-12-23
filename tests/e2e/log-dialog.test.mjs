// 作業の入力の窓で、農薬を選ぶたびに窓の中がいちばん上へ戻らないことを、Chrome で通して確かめる。
// 実行: node --test "tests/e2e/*.test.mjs"
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { DB_MODE, findChrome, ID, openBrowser } from "./browser.mjs";
import { changeInDb } from "./db.mjs";

const AT = "2026-01-01T00:00:00Z";
const AREA = [[0, 0], [40, 0], [40, 20], [0, 20]];
const BEDS = 12;

const bed = (seq) => ({
  id: ID[`bed${seq}`],
  plan_id: ID.p1,
  block_id: ID.b1,
  seq,
  shape: [[seq * 3, 2], [seq * 3 + 1, 2], [seq * 3 + 1, 18], [seq * 3, 18]],
  start_date: null,
  removed_on: null,
});

// 区画 1 つに、試験菜を植えた畝。農薬の使用基準は、ブラウザーの保存に入れた 1 剤だけ（使い方が 2 つ）
const seed = () => ({
  fields: [{ id: ID.f1, name: "試験の圃場", outline: AREA, note: "", active_plan_id: ID.p1, created_at: AT }],
  plans: [{ id: ID.p1, field_id: ID.f1, name: "プラン1" }],
  zones: [{ id: ID.z1, plan_id: ID.p1, kind: "tillable", name: "", shape: AREA, created_at: AT }],
  blocks: [{ id: ID.b1, plan_id: ID.p1, zone_id: ID.z1, name: "A", shape: [[1, 1], [39, 1], [39, 19], [1, 19]], start_date: null, end_date: null, created_at: AT }],
  beds: Array.from({ length: BEDS }, (_, index) => bed(index + 1)),
  plantings: Array.from({ length: BEDS }, (_, index) => ({ id: ID[`pl${index + 1}`], plan_id: ID.p1, bed_id: ID[`bed${index + 1}`], seq: 1, crop_id: ID.c1, crop_name: "試験菜" })),
  works: [],
  crops: [{ id: ID.c1, name: "試験菜", mulch: false, bed_width_cm: 100, aisle_width_cm: 60 }],
  famic: {
    products: [{ reg_no: 90001, ord: 1, name: "試験乳剤", name_search: "試験乳剤", kind: "殺虫剤", use_type: "殺虫剤", formulation: "乳剤", ingredient: "試験成分", count_ingredient: "試験成分" }],
    uses: ["アブラムシ類", "ハダニ類"].map((target, index) => ({
      id: index + 1,
      reg_no: 90001,
      crop: "試験菜",
      target,
      method: "散布",
      dilution_text: "1000倍",
      dilution_min: 1000,
      dilution_max: 1000,
      liquid_text: "100～300L/10a",
      timing_text: "収穫7日前まで",
      times_text: "3回以内",
    })),
    rac: [{ ingredient: "試験成分", committee: "IRAC", code: "4A" }],
  },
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

const BODY = 'document.querySelector("dialog.log-dialog[open] .log-body")';
const scrollTop = () => page.run(`${BODY}.scrollTop`);
// 要素の、窓の中の見えている所での高さ
const topOf = (selector) => page.run(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().top - ${BODY}.getBoundingClientRect().top`);
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 2, `${label}: ${actual} と ${expected}`);

test("防除の入力: 農薬・作物名・使い方を選んでも、窓の中の位置が変わらない", options, async () => {
  await page.loadApp(seed());
  await page.click("#logAddBtn");
  // 窓は実績で開く。工程の計画、管理作業の計画、実績の順に並ぶ
  assert.deepEqual(await page.run(`[...document.querySelectorAll('dialog.log-dialog [data-act="kind"]')].map((el) => el.textContent + (el.classList.contains("is-on") ? "*" : ""))`), ["工程の計画", "管理作業の計画", "実績*", "収量と単価"]);
  await page.click('dialog.log-dialog [data-act="kind"][data-kind="actual"]');
  await page.click('dialog.log-dialog [data-act="type"][data-code="spray"]');
  await page.click('dialog.log-dialog [data-act="group"]');
  // 2 剤目を足すと、足した行まで送られ、その名前の欄に入れられる
  await page.click('dialog.log-dialog [data-act="addInput"]');
  await page.waitFor(`document.querySelectorAll("dialog.log-dialog .log-input").length === 2`, "2 剤目の行");
  const NAME = 'dialog.log-dialog [data-in="1"][data-k="name"]';
  assert.equal(await page.run(`document.activeElement === document.querySelector(${JSON.stringify(NAME)})`), true);
  assert.ok((await scrollTop()) > 0, "窓の中が下へ送られている");

  // 名前で探して、結果から選ぶ（使用基準を読んでから描き直す）
  await page.run(`(() => {
    const el = document.querySelector(${JSON.stringify(NAME)});
    el.value = "試験";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  const RESULT = 'dialog.log-dialog [data-results="1"] [data-act="famic-pick"]';
  await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(RESULT)}))`, "検索の結果");
  await page.run(`document.querySelector(${JSON.stringify(RESULT)}).scrollIntoView({ block: "center" })`);
  const ROW = 'dialog.log-dialog [data-results="1"]';
  const before = { top: await topOf(ROW), scroll: await scrollTop() };
  assert.ok(before.scroll > 0);
  await page.click(RESULT);
  const CROP = 'dialog.log-dialog [data-act="famic-crop"][data-i="1"]';
  await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(CROP)}))`, "作物名の選び");
  near(await topOf(ROW), before.top, "農薬を選んだあとの、結果の欄の高さ");

  // 作物名を選ぶ（使い方が 2 つあるので、使い方の選びが出る）
  const cropTop = await topOf(CROP);
  await page.click(CROP);
  const USE = 'dialog.log-dialog select[data-in="1"][data-k="use_key"]';
  await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(USE)}))`, "使い方の選び");
  const useTop = await topOf(USE);
  assert.ok(Math.abs(useTop - cropTop) < 80, `作物名を選んだあとも、その近くが見えている: ${useTop} と ${cropTop}`);

  // 使い方を選ぶ。描き直したあとも、同じ選びが同じ高さにあり、そこに入っている
  await page.run(`document.querySelector(${JSON.stringify(USE)}).focus()`);
  await page.setValue(USE, "アブラムシ類|散布");
  await page.waitFor(`document.querySelector(${JSON.stringify(USE)}).value === "アブラムシ類|散布"`, "使い方を選んだ");
  near(await topOf(USE), useTop, "使い方を選んだあとの高さ");
  assert.equal(await page.run(`document.activeElement === document.querySelector(${JSON.stringify(USE)})`), true);
  assert.deepEqual(page.errors, []);
});

// 農薬名の後ろには、作用機構分類（RAC コード）のアイコンを付ける
test("農薬名の後ろのアイコン: 実績の一覧、検索の結果、選んだ農薬", options, async () => {
  const data = seed();
  data.workLogs = [{
    id: ID.log1, field_id: ID.f1, date: "2026-01-05", end_date: null, work_type: "spray", finishes: false, spec: {}, note: "", created_at: AT,
    inputs: [
      { id: ID.i1, log_id: ID.log1, seq: 0, kind: "pesticide", name: "試験乳剤", reg_no: "90001", dilution: 1000, method: "散布", amount: null, unit: "mL" },
      { id: ID.i2, log_id: ID.log1, seq: 1, kind: "pesticide", name: "手で入れた農薬", reg_no: null, dilution: null, method: "散布", amount: null, unit: "mL" },
    ],
    targets: [{ id: ID.t1, log_id: ID.log1, planting_id: ID.pl1, bed_id: ID.bed1, block_id: null, work_id: null, label: "", crop_name: "試験菜", area_m2: null, spray_l: null }],
  }];
  await page.loadApp(data);
  // 実績の一覧は、「今日」のタブの「最近の実績」のタブの中。初めは「今週やること」のタブが開いているので、タブを押して開く
  await page.openView("today");
  assert.equal(await page.run(`document.querySelector('[data-wtab].is-on').dataset.wtab`), "week");
  await page.click('[data-wtab="log"]');
  await page.waitFor(`!document.querySelector('[data-wpanel="log"]').hidden`, "最近の実績のタブ");
  // 登録番号のある農薬は、その分類。名前だけで入れた農薬は「−」
  const LOGGED = '#logList svg[data-rac="IRAC:4A"]';
  await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(LOGGED)}))`, "実績の一覧のアイコン");
  assert.match(await page.run(`document.querySelector(${JSON.stringify(LOGGED)}).closest(".pesticide-name").textContent`), /^試験乳剤/);
  assert.equal(await page.run(`document.querySelectorAll('#logList svg[data-rac="IRAC:-"]').length`), 1);

  // 指すと説明が出て、離れると消える
  const POP = "#racPopover";
  const OPEN = `document.querySelector("${POP}")?.matches(":popover-open")`;
  const pointer = (type, selector) =>
    page.run(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new PointerEvent("${type}", { pointerType: "mouse", bubbles: true }))`);
  await pointer("pointerover", LOGGED);
  await page.waitFor(OPEN, "指したときの説明");
  const text = await page.run(`document.querySelector("${POP}").textContent`);
  assert.match(text, /IRAC 4A/);
  assert.match(text, /主要グループと一次作用部位：ニコチン性アセチルコリン受容体（nAChR）競合的モジュレーター（神経作用）/);
  assert.match(text, /有効成分：試験成分/);
  await pointer("pointerout", LOGGED);
  await page.waitFor(`!(${OPEN})`, "離れたら消える");
  // クリックすると出したままになり、実績の窓は開かない。外をクリックすると消える
  await page.click(LOGGED);
  await page.waitFor(OPEN, "クリックしたときの説明");
  await pointer("pointerout", LOGGED);
  assert.equal(await page.run(OPEN), true, "クリックしたものは、離れても消えない");
  assert.equal(await page.run(`Boolean(document.querySelector("dialog.log-dialog[open]"))`), false, "実績の窓は開かない");
  await page.click("#logTitle");
  await page.waitFor(`!(${OPEN})`, "外をクリックすると消える");

  await page.click("#logAddBtn");
  await page.click('dialog.log-dialog [data-act="kind"][data-kind="actual"]');
  await page.click('dialog.log-dialog [data-act="type"][data-code="spray"]');
  await page.click('dialog.log-dialog [data-act="group"]');
  const NAME = 'dialog.log-dialog [data-in="0"][data-k="name"]';
  await page.run(`(() => {
    const el = document.querySelector(${JSON.stringify(NAME)});
    el.value = "試験";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  // 検索の結果
  const RESULT = 'dialog.log-dialog [data-results="0"] [data-act="famic-pick"]';
  const ICON = `${RESULT} svg[data-rac="IRAC:4A"]`;
  await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(ICON)}))`, "検索の結果のアイコン");
  assert.match(await page.run(`document.querySelector(${JSON.stringify(ICON)}).getAttribute("aria-label")`), /IRAC 4A（試験成分）/);
  // 窓の中でアイコンを押すと、説明が窓の中に出る。農薬は選ばない
  await page.click(ICON);
  await page.waitFor(OPEN, "窓の中の説明");
  assert.equal(await page.run(`Boolean(document.querySelector("dialog.log-dialog #racPopover"))`), true);
  assert.equal(await page.run(`Boolean(document.querySelector(".famic-picked"))`), false);
  // Esc は説明だけを閉じ、入力の窓は閉じない（入れかけの内容を捨てない）
  await page.press("Escape", "Escape", 27);
  await page.waitFor(`!(${OPEN})`, "Esc で説明を閉じる");
  assert.equal(await page.run(`Boolean(document.querySelector("dialog.log-dialog[open]"))`), true, "入力の窓は開いたまま");
  // 選んだ農薬の行
  await page.click(RESULT);
  const PICKED = 'dialog.log-dialog .famic-picked svg[data-rac="IRAC:4A"]';
  await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(PICKED)}))`, "選んだ農薬のアイコン");
  assert.deepEqual(page.errors, []);
});

// iPad の Chrome で、戻るを押すとページを離れ（新しいタブへ戻る）、画面を切り替えたあとでは窓が出たままになっていた。
// 窓を開いたら履歴を 1 つ積み、戻るでは窓だけを閉じる。ボタンで閉じたら、積んだ履歴を取り消す
test("入力の窓: 戻るで窓だけが閉じ、ボタンで閉じると履歴が元に戻る", options, async () => {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="schedule"]');
  const length = await page.run("history.length");
  const isOpen = 'Boolean(document.querySelector("dialog.log-dialog[open]"))';

  // 日程の画面では、区画の頭の「＋ 作業を入力」で開く。開いたら、入力の位置は見出し（閉じるボタンではない）
  await page.click('#blockHead [data-act="record"]');
  await page.waitFor(isOpen, "窓が開く");
  assert.equal(await page.run("document.activeElement.id"), "logDialogTitle");
  assert.equal(await page.run("history.length"), length + 1);

  // 戻る: 窓が閉じ、画面は日程のまま
  await page.run("history.back()");
  await page.waitFor(`!${isOpen}`, "戻るで窓が閉じる");
  await page.run("new Promise((resolve) => setTimeout(resolve, 200))");
  assert.equal(await page.run("location.hash"), `#schedule/block/${ID.b1}`);
  assert.equal(await page.run('document.querySelector(".tab-btn.is-active").dataset.view'), "schedule");

  // もう一度開いて、閉じるボタンで閉じる: 積んだ履歴を取り消し、そのあとの戻るは前の画面（圃場図）へ
  await page.click('#blockHead [data-act="record"]');
  await page.waitFor(isOpen, "窓がもう一度開く");
  await page.click('dialog.log-dialog .log-head [data-act="close"]');
  await page.waitFor(`!${isOpen}`, "閉じるで窓が閉じる");
  await page.waitFor(`history.state?.fieldPlanDialog !== true`, "積んだ履歴が取り消される");
  await page.run("new Promise((resolve) => setTimeout(resolve, 200))");
  assert.equal(await page.run('document.querySelector(".tab-btn.is-active").dataset.view'), "schedule");
  await page.run("history.back()");
  await page.waitFor(`document.querySelector(".tab-btn.is-active").dataset.view === "map"`, "戻るで圃場図へ");
  assert.deepEqual(page.errors, []);
});

// 確かめの窓が出ているときに戻ると、閉じるときの確かめが上に重なり、入力の窓が閉じたあとに下の確かめが残った。
// それを押すと例外になった（タブの切り替えは #16、実績と見込みの削除は #19）。戻るでは、いちばん上の確かめだけを閉じる
test("入力の窓: 確かめの窓が出ているときの戻るは、確かめだけをキャンセルとして閉じる（タブの切り替え、実績と見込みの削除）", options, async () => {
  await page.loadApp(seed());
  const confirmOpen = 'Boolean(document.querySelector("dialog.notice[open]"))';
  const backClosesConfirm = async (what) => {
    await page.run("history.back()");
    await page.waitFor(`!${confirmOpen}`, `${what}: 戻るで確かめが閉じる`);
    await page.run("new Promise((resolve) => setTimeout(resolve, 200))");
    assert.equal(await page.run(confirmOpen), false, `${what}: 閉じるときの確かめは重ならない`);
    assert.ok(await page.run('Boolean(document.querySelector("dialog.log-dialog[open]"))'), `${what}: 入力の窓は開いたまま`);
    assert.equal(await page.run("history.state?.fieldPlanDialog"), true, `${what}: 窓のぶんの履歴を積み直す`);
  };

  // タブの切り替えの確かめ: 書きかけのまま残る
  await page.click("#logAddBtn");
  await page.click('dialog.log-dialog [data-act="kind"][data-kind="actual"]');
  await page.click('dialog.log-dialog [data-act="type"][data-code="weed"]');
  await page.click('dialog.log-dialog [data-act="group"]');
  await page.click('dialog.log-dialog [data-act="kind"][data-kind="process"]');
  await page.waitFor(`document.querySelector('dialog.notice[open] [data-action="delete"]')?.textContent === "捨てて切り替える"`, "切り替えの確かめ");
  await backClosesConfirm("切り替え");
  assert.equal(await page.run(`document.querySelector('dialog.log-dialog [data-act="kind"].is-on').dataset.kind`), "actual");
  assert.ok(await page.run(`document.querySelector('dialog.log-dialog [data-act="type"][data-code="weed"]').classList.contains("is-on")`), "書きかけは残る");
  await page.click('dialog.log-dialog [data-act="save"]');
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "保存して窓が閉じる");
  await page.waitFor(`history.state?.fieldPlanDialog !== true`, "積んだ履歴が取り消される");
  const saved = (await page.saved()).workLogs[0];

  // 実績の削除の確かめ: 消えない
  await page.openView("today");
  await page.click('.wt-tab[data-wtab="log"]');
  await page.click(`#logList li[data-log="${saved.id}"]`);
  await page.waitFor(`Boolean(document.querySelector('dialog.log-dialog[open] [data-act="delete"]'))`, "保存した実績を開く");
  await page.click('dialog.log-dialog [data-act="delete"]');
  await page.waitFor(confirmOpen, "削除の確かめ");
  await backClosesConfirm("実績の削除");
  assert.deepEqual((await page.saved()).workLogs.map((log) => log.id), [saved.id], "実績は消えない");

  // 見込みの削除の確かめ: 消えない
  await page.click('dialog.log-dialog .log-head [data-act="close"]');
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]") && history.state?.fieldPlanDialog !== true`, "窓を閉じる");
  await page.click("#logAddBtn");
  await page.click('dialog.log-dialog [data-act="kind"][data-kind="forecast"]');
  await page.waitFor(`Boolean(document.querySelector('dialog.log-dialog [data-fc-act="add"]'))`, "収量と単価のタブ");
  await page.run(`(() => { const el = document.querySelector('dialog.log-dialog [data-fc-scope="form"][data-fc-field="price_yen_per_kg"]'); el.value = "300"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await page.click('dialog.log-dialog [data-fc-act="add"]');
  await page.waitSaved((data) => (data.planting_forecasts || []).length === 1);
  await page.click('dialog.log-dialog [data-fc-act="delete"]');
  await page.waitFor(confirmOpen, "見込みの削除の確かめ");
  await backClosesConfirm("見込みの削除");
  assert.equal((await page.saved()).planting_forecasts.length, 1, "見込みは消えない");
  assert.deepEqual(page.errors, []);
});

test("株の手入れ・その他の中身は、作業の種類のすぐ下（対象の上）に出る", options, async () => {
  await page.loadApp(seed());
  await page.click("#logAddBtn");
  await page.click('dialog.log-dialog [data-act="type"][data-code="care"]');
  const headings = () => page.run('[...document.querySelectorAll("dialog.log-dialog .log-section > h3, dialog.log-dialog .log-section-head > h3")].map((h) => h.textContent)');
  const order = await headings();
  assert.deepEqual(order.slice(order.indexOf("作業の種類"), order.indexOf("作業の種類") + 3), ["作業の種類", "中身", "対象"]);
  for (const item of ["鉢上げ", "抜き取り", "補植", "補播", "中耕"]) {
    assert.ok(await page.run(`Boolean(document.querySelector('dialog.log-dialog [data-act="item"][data-item="${item}"]'))`), `${item}を選べる`);
  }
  // 株数の変動は、減ったときの負の数も入れられる（下限がなく、整数）
  assert.deepEqual(
    await page.run(`(() => { const input = document.querySelector('dialog.log-dialog [data-spec="plant_change"]'); return [input.type, input.min, input.step, input.inputMode]; })()`),
    ["number", "", "1", ""]
  );
  // 書きかけのまま閉じると、捨ててよいかを確かめる。「入力を続ける」なら窓は開いたまま
  await page.click('dialog.log-dialog [data-act="close"]');
  await page.waitFor(`document.querySelector("dialog.notice[open] .notice-text")?.textContent.includes("まだ保存していない入力")`, "捨ててよいかの確かめ");
  await page.click('dialog.notice [data-action="cancel"]');
  await page.waitFor(`!document.querySelector("dialog.notice[open]") && Boolean(document.querySelector("dialog.log-dialog[open]"))`, "窓は開いたまま");
  // 「捨てて閉じる」で閉じると履歴を 1 つ戻す。戻り終わるのを待ってから次のテストへ
  await page.click('dialog.log-dialog [data-act="close"]');
  await page.click('dialog.notice [data-action="delete"]');
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "窓が閉じる");
  await page.waitFor(`history.state?.fieldPlanDialog !== true`, "積んだ履歴が取り消される");
  assert.deepEqual(page.errors, []);
});

test("1 穴あたりの量: 選んだ畝の穴の数を掛けた量で記録し、1 穴の量も残す", options, async () => {
  const data = seed();
  // 畝は 16 m。株間 20 cm・2 条なら 80 株 × 2 条 = 160 穴。12 本で 1,920 穴
  Object.assign(data.crops[0], { plant_gap_cm: 20, row_count: 2 });
  data.fertilizers = [{ id: ID.fe1, name: "試験の肥料", n_pct: 10, p_pct: 10, k_pct: 10 }];
  await page.loadApp(data);
  await page.click("#logAddBtn");
  await page.click('dialog.log-dialog [data-act="kind"][data-kind="actual"]');
  await page.click('dialog.log-dialog [data-act="type"][data-code="topdress"]');
  await page.click('dialog.log-dialog [data-act="group"]');
  await page.setValue('dialog.log-dialog select[data-in="0"][data-k="fertilizer_id"]', ID.fe1);
  const PER_HOLE = 'dialog.log-dialog [data-in="0"][data-k="per_hole"]';
  const AMOUNT = 'dialog.log-dialog [data-in="0"][data-k="amount"]';
  await page.run(`(() => {
    const el = document.querySelector(${JSON.stringify(PER_HOLE)});
    el.value = "2";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  // 量の単位は kg のまま。1 穴あたりは g で入れ、量は kg に直す
  await page.waitFor(`document.querySelector(${JSON.stringify(AMOUNT)}).disabled`, "量の欄が計算の欄になる");
  assert.equal(await page.run(`document.querySelector(${JSON.stringify(PER_HOLE)}).closest("label").firstChild.textContent`), "1 穴あたり（g）");
  assert.equal(await page.run(`document.querySelector(${JSON.stringify(AMOUNT)}).value`), "3.84");
  const HOLE = 'dialog.log-dialog [data-hole="0"]';
  assert.equal(await page.run(`document.querySelector(${JSON.stringify(HOLE)}).textContent`), "1 穴 2 g × 1,920 穴 = 3,840 g（3.84 kg）");
  // 量の単位を g にすると、1 穴あたりは g のままで、量は g で入る
  await page.setValue('dialog.log-dialog select[data-in="0"][data-k="unit"]', "g");
  await page.waitFor(`document.querySelector(${JSON.stringify(AMOUNT)}).value === "3840"`, "量を g で出す");
  assert.equal(await page.run(`document.querySelector(${JSON.stringify(HOLE)}).textContent`), "1 穴 2 g × 1,920 穴 = 3,840 g（3.84 kg）");
  await page.setValue('dialog.log-dialog select[data-in="0"][data-k="unit"]', "kg");
  await page.waitFor(`document.querySelector(${JSON.stringify(AMOUNT)}).value === "3.84"`, "量を kg で出す");
  await page.click('dialog.log-dialog [data-act="save"]');
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "窓が閉じる");
  const input = (await page.saved()).workLogs[0].inputs[0];
  assert.deepEqual([input.name, input.amount, input.unit, input.per_hole], ["試験の肥料", 3.84, "kg", 2]);

  // 区画で選ぶときは、1 穴あたりの欄を出さない
  await page.click("#logAddBtn");
  await page.click('dialog.log-dialog [data-act="kind"][data-kind="actual"]');
  await page.click('dialog.log-dialog [data-act="type"][data-code="topdress"]');
  assert.equal(await page.run(`Boolean(document.querySelector(${JSON.stringify(PER_HOLE)}))`), true);
  await page.click('dialog.log-dialog [data-act="mode"][data-mode="blocks"]');
  assert.equal(await page.run(`Boolean(document.querySelector(${JSON.stringify(PER_HOLE)}))`), false);
  assert.deepEqual(page.errors, []);
});

test("1 穴あたりの量: 苗数が分からない畝があれば、保存せずに知らせる", options, async () => {
  await page.loadApp(seed());
  await page.click("#logAddBtn");
  await page.click('dialog.log-dialog [data-act="type"][data-code="topdress"]');
  await page.click('dialog.log-dialog [data-act="group"]');
  await page.run(`(() => {
    const el = document.querySelector('dialog.log-dialog [data-in="0"][data-k="per_hole"]');
    el.value = "2";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await page.click('dialog.log-dialog [data-act="save"]');
  assert.match(await page.run(`document.getElementById("logError").textContent`), /苗数が分からない畝: A 畝1 試験菜/);
  assert.equal(await page.run(`Boolean(document.querySelector("dialog.log-dialog[open]"))`), true);
  assert.deepEqual((await page.saved()).works, []);
  assert.deepEqual(page.errors, []);
});

// 管理作業の計画と実績は、入れた内容をそのまま持って行き来できる。持っていけない（実績で定植・播種を選んだ）ときだけ確かめる
test("入力の窓: 実績と管理作業の計画は、入れた内容のまま行き来できる", options, async () => {
  await page.loadApp(seed());
  await page.click("#logAddBtn");
  const DIALOG = "dialog.log-dialog[open]";
  const state = () =>
    page.run(`JSON.stringify({
      kind: document.querySelector('${DIALOG} [data-act="kind"].is-on')?.dataset.kind,
      type: document.querySelector('${DIALOG} [data-act="type"].is-on')?.dataset.code || "",
      beds: document.querySelectorAll('${DIALOG} [data-act="bed"].is-on').length,
      notice: Boolean(document.querySelector("dialog.notice[open]")),
    })`);
  await page.click(`${DIALOG} [data-act="type"][data-code="spray"]`);
  await page.click(`${DIALOG} [data-act="group"]`);
  const before = JSON.parse(await state());
  assert.equal(before.kind, "actual");
  assert.ok(before.beds > 0, "畝を選んでいる");

  await page.click(`${DIALOG} [data-act="kind"][data-kind="plan"]`);
  await page.waitFor(`document.querySelector('${DIALOG} [data-act="kind"].is-on')?.dataset.kind === "plan"`, "管理作業の計画へ");
  assert.deepEqual(JSON.parse(await state()), { ...before, kind: "plan" }, "確かめずに、防除と畝を持っていく");
  await page.click(`${DIALOG} [data-act="kind"][data-kind="actual"]`);
  await page.waitFor(`document.querySelector('${DIALOG} [data-act="kind"].is-on')?.dataset.kind === "actual"`, "実績へ戻る");
  assert.deepEqual(JSON.parse(await state()), before);

  // 定植・播種は計画のタブでは選べないので、持っていけない。捨ててよいかを確かめる
  await page.click(`${DIALOG} [data-act="type"][data-code="plant"]`);
  await page.click(`${DIALOG} [data-act="kind"][data-kind="plan"]`);
  await page.waitFor(`document.querySelector('dialog.notice[open] [data-action="delete"]')?.textContent === "捨てて切り替える"`, "捨ててよいかの確かめ");
  await page.click('dialog.notice [data-action="cancel"]');
  await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "確かめを閉じる");
  assert.equal(await page.run(`document.querySelector('${DIALOG} [data-act="kind"].is-on').dataset.kind`), "actual");
  await page.click(`${DIALOG} .log-head [data-act="close"]`);
  await page.click('dialog.notice [data-action="delete"]');
  await page.waitFor(`history.state?.fieldPlanDialog !== true`, "積んだ履歴が取り消される");
  assert.deepEqual(page.errors, []);
});

// 区画に入れた管理作業の計画を開き直すと、「品目で選ぶ」で開いていたため、区画に印があっても対象が 0 件になり保存できなかった
test("区画の管理作業の計画: 開き直すと区画で選ぶになり、日を直して保存できる", options, async () => {
  // 工程表は今日からの期間を描くので、計画の日は今日から数える
  const day = (offset) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  const data = seed();
  data.works = [{ id: ID.wb, plan_id: ID.p1, block_id: ID.b1, planting_id: null, work_type: "spray", seq: 1, plan_start: day(10), plan_end: day(10), note: "", batch_id: ID.batch1, cancelled_on: null, detail: { spec: {}, inputs: [] } }];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await page.click(`#gantt .gantt-bar[data-id="${ID.wb}"]`);
  const DIALOG = "dialog.log-dialog[open]";
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-act="mode"][data-mode="blocks"].is-on'))`, "区画で選ぶで開く");
  assert.equal(await page.run(`document.querySelector('${DIALOG} [data-act="block"][data-id="${ID.b1}"]').checked`), true);
  await page.run(`(() => {
    const el = document.querySelector('${DIALOG} [data-f="date"]');
    el.value = "${day(11)}";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "保存して窓が閉じる");
  const works = (await page.saved()).works;
  assert.deepEqual(works.map((work) => [work.id, work.block_id, work.plan_start]), [[ID.wb, ID.b1, day(11)]]);
  await page.waitFor(`history.state?.fieldPlanDialog !== true`, "積んだ履歴が取り消される");
  assert.deepEqual(page.errors, []);
});

// 窓の開き方（実績を直す、計画を直す、計画の作業から入れる、区画から入れる）ごとに、選び方と、初めに選んでおく対象が合う
test("入力の窓の開き方: どこから開いても、開いた対象が選ばれている", options, async () => {
  const day = (offset) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  const data = seed();
  const work = (id, owner, start, batch) => ({ id, plan_id: ID.p1, block_id: null, planting_id: null, ...owner, work_type: "spray", seq: 1, plan_start: start, plan_end: start, note: "", batch_id: batch, cancelled_on: null, detail: { spec: {}, inputs: [] } });
  data.works = [work(ID.wb, { block_id: ID.b1 }, day(0), ID.bb), work(ID.wp, { planting_id: ID.pl1 }, day(10), ID.bp)];
  data.workLogs = [{
    id: ID.lb, field_id: ID.f1, date: day(-1), end_date: null, work_type: "water", finishes: false, spec: {}, note: "", created_at: AT, inputs: [],
    targets: [{ id: ID.t1, log_id: ID.lb, planting_id: null, bed_id: null, block_id: ID.b1, work_id: null, label: "A", crop_name: "", area_m2: null, spray_l: null }],
  }];
  await page.loadApp(data);
  const DIALOG = "dialog.log-dialog[open]";
  const opened = async () =>
    JSON.parse(await page.run(`JSON.stringify({
      kind: document.querySelector('${DIALOG} [data-f="date"]').closest("label").textContent.startsWith("予定の日") ? "plan" : "actual",
      switchable: Boolean(document.querySelector('${DIALOG} [data-act="kind"]')),
      mode: document.querySelector('${DIALOG} [data-act="mode"].is-on')?.dataset.mode,
      blocks: [...document.querySelectorAll('${DIALOG} [data-act="block"]:checked')].map((el) => el.dataset.id),
      beds: document.querySelectorAll('${DIALOG} [data-act="bed"].is-on').length,
    })`));
  const close = async () => {
    await page.click(`${DIALOG} .log-head [data-act="close"]`);
    await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "窓が閉じる");
    await page.waitFor(`history.state?.fieldPlanDialog !== true`, "積んだ履歴が取り消される");
  };

  // 今週やることの「修正」（区画の計画の作業から実績を入れる）
  await page.openView("today");
  await page.click('.wt-tab[data-wtab="week"]');
  await page.click(`#weekList [data-week="edit"][data-ids="${ID.wb}"]`);
  await page.waitFor(`Boolean(document.querySelector("${DIALOG}"))`, "計画の作業から開く");
  assert.deepEqual(await opened(), { kind: "actual", switchable: false, mode: "blocks", blocks: [ID.b1], beds: 0 });
  await close();

  // 最近の実績から、区画の実績を直す
  await page.click('.wt-tab[data-wtab="log"]');
  await page.click(`#logList li[data-log="${ID.lb}"]`);
  await page.waitFor(`Boolean(document.querySelector("${DIALOG}"))`, "実績を開く");
  assert.deepEqual(await opened(), { kind: "actual", switchable: false, mode: "blocks", blocks: [ID.b1], beds: 0 });
  await close();

  // 工程表の帯から、作付の管理作業の計画を直す
  await page.click('.tab-btn[data-view="schedule"]');
  await page.click(`#gantt .gantt-bar[data-id="${ID.wp}"]`);
  await page.waitFor(`Boolean(document.querySelector("${DIALOG}"))`, "計画を直す窓");
  assert.deepEqual(await opened(), { kind: "plan", switchable: false, mode: "crops", blocks: [], beds: 1 });
  await close();

  // 区画の頭の「＋ 作業を入力」（「計画」の表示では工程の計画で開く）から、実績へ切り替える。
  // 区画の作業が空なら、何の作業か、畝の作業と行った作業の入れ場所も書く（2026-12-18）
  await page.click('#blockHead [data-act="record"]');
  await page.waitFor(`document.querySelector("${DIALOG} .pe")?.textContent.includes("Aの、畝立ての前までの作業（心土破砕、緑肥など）の計画はまだありません")`, "工程の計画で開く");
  assert.match(await page.run(`document.querySelector("${DIALOG} .pe").textContent`), /上の「直す相手」で畝を選ぶと出ます。行った作業の記録は、「実績」のタブで入れます。/);
  await page.click(`${DIALOG} [data-act="kind"][data-kind="actual"]`);
  await page.waitFor(`document.querySelector('${DIALOG} [data-act="kind"].is-on')?.dataset.kind === "actual"`, "実績へ切り替える");
  assert.deepEqual(await opened(), { kind: "actual", switchable: true, mode: "blocks", blocks: [ID.b1], beds: 0 });
  await close();

  // 「実績」の表示で区画の頭から開くと、実績のタブで、区画を選んで開く
  await page.click('#ganttModes [data-gantt-mode="act"]');
  await page.click('#blockHead [data-act="record"]');
  await page.waitFor(`document.querySelector('${DIALOG} [data-act="kind"].is-on')?.dataset.kind === "actual"`, "実績のタブで開く");
  assert.deepEqual(await opened(), { kind: "actual", switchable: true, mode: "blocks", blocks: [ID.b1], beds: 0 });
  await close();
  await page.click('#ganttModes [data-gantt-mode="plan"]');
  assert.deepEqual(page.errors, []);
});

// 区画を対象にした実績は、畝の作付の計画の実績にならない。区画そのものに計画がなく、区画にある畝の作付にあるときは、
// 畝で選べばつなげられることを書き添え、ボタンで品目で選ぶに切り替える（detour-test の g3。2026-12-18）
test("区画で選んだ実績: 畝の作付にだけ計画があれば、畝で選ぶよう書き添え、ボタンで品目で選ぶに切り替える", options, async () => {
  const today = new Date();
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const harvest = (id, plantingId) => ({ id, plan_id: ID.p1, block_id: null, planting_id: plantingId, work_type: "harvest", seq: 1, plan_start: day, plan_end: day, note: "", batch_id: null, cancelled_on: null, detail: { spec: {}, inputs: [] } });
  const DIALOG = "dialog.log-dialog[open]";
  // 区画の頭から実績を開き、収穫を選んで、書き添えのボタンで切り替える
  const openHarvest = async (works) => {
    await page.loadApp({ ...seed(), works });
    await page.openView("schedule");
    await page.click('#ganttModes [data-gantt-mode="act"]');
    await page.click('#blockHead [data-act="record"]');
    await page.waitFor(`document.querySelector('${DIALOG} [data-act="kind"].is-on')?.dataset.kind === "actual"`, "実績のタブで開く");
    await page.setValue(`${DIALOG} select[data-f="typeOther"]`, "harvest");
    await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-act="bedPlans"]'))`, "畝で選ぶよう書き添える");
    assert.match(await page.run(`document.querySelector("${DIALOG} .log-link").textContent`), /畝で選ぶと、試験菜の収穫の計画の実績にできます。/);
    assert.equal(await page.run(`document.querySelectorAll('${DIALOG} [data-act="link"]').length`), 0);
    await page.click(`${DIALOG} [data-act="bedPlans"]`);
    await page.waitFor(`document.querySelector('${DIALOG} [data-act="mode"].is-on')?.dataset.mode === "crops"`, "品目で選ぶに切り替わる");
    assert.equal(await page.run(`document.querySelectorAll('${DIALOG} [data-act="bedPlans"]').length`), 0);
  };
  // 書きかけなので、捨ててよいかを確かめてから閉じる
  const discard = async () => {
    await page.click(`${DIALOG} .log-head [data-act="close"]`);
    await page.click('dialog.notice [data-action="delete"]');
    await page.waitFor(`!document.querySelector("${DIALOG}")`, "窓が閉じる");
  };
  const pickedBeds = () => page.run(`[...document.querySelectorAll('${DIALOG} [data-act="bed"].is-on')].map((el) => el.dataset.id)`);

  // 計画のある作付が 2 つなら、どの畝も選ばずに切り替える（行っていない畝に記録を付けない）。畝を選ぶと、その計画につなげられる
  await openHarvest([harvest(ID.w1, ID.pl1), harvest(ID.w2, ID.pl2)]);
  assert.deepEqual(await pickedBeds(), []);
  await page.click(`${DIALOG} [data-act="bed"][data-id="${ID.pl1}"]`);
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-act="link"]'))`, "畝1 の計画が候補に出る");
  assert.match(await page.run(`document.querySelector("${DIALOG} .log-link").textContent`), /収穫の計画（1 か所）の実績にする/);

  // 区画で選び直しても、ほかの種類（計画のない灌水）なら書き添えない
  await page.click(`${DIALOG} [data-act="mode"][data-mode="blocks"]`);
  await page.click(`${DIALOG} [data-act="type"][data-code="water"]`);
  await page.waitFor(`document.querySelector('${DIALOG} [data-act="type"][data-code="water"]')?.classList.contains("is-on")`, "灌水を選ぶ");
  assert.equal(await page.run(`document.querySelectorAll('${DIALOG} .log-link').length`), 0);
  await discard();

  // 計画のある作付が 1 つなら、その畝を選んで切り替え、計画が候補に出る
  await openHarvest([harvest(ID.w1, ID.pl1)]);
  assert.deepEqual(await pickedBeds(), [ID.pl1]);
  assert.match(await page.run(`document.querySelector("${DIALOG} .log-link").textContent`), /収穫の計画（1 か所）の実績にする/);
  await discard();
  await page.click('#ganttModes [data-gantt-mode="plan"]');
  assert.deepEqual(page.errors, []);
});

test("実績の保存・削除のあとは、記録を全件読み直さず、その 1 件だけを差し替える", options, async () => {
  await page.loadApp(seed());
  // ほかの画面で入れた記録のつもりで、保存先にだけ 1 件足す。読み直すと、一覧に出てしまう
  if (DB_MODE) {
    changeInDb(`insert into field.work_logs (id, field_id, date, work_type, note, created_at) values ('${ID.other}', '${ID.f1}', '2026-01-02', 'water', 'ほかの画面', '${AT}');
      insert into field.work_log_targets (id, log_id, block_id, label) values ('${ID["t-other"]}', '${ID.other}', '${ID.b1}', 'A');`);
  } else {
    await page.run(`(() => {
      const key = "field_plan_local";
      const data = JSON.parse(localStorage.getItem(key));
      data.workLogs = [{ id: "${ID.other}", field_id: "${ID.f1}", date: "2026-01-02", end_date: null, work_type: "water", finishes: false, spec: {}, note: "ほかの画面",
        created_at: "${AT}", targets: [{ id: "${ID["t-other"]}", log_id: "${ID.other}", planting_id: null, bed_id: null, block_id: "${ID.b1}", work_id: null, label: "A", crop_name: "", area_m2: null, spray_l: null }], inputs: [] }];
      localStorage.setItem(key, JSON.stringify(data));
    })()`);
  }
  const listed = () => page.run('[...document.querySelectorAll("#logList li[data-log]")].map((li) => li.dataset.log)');

  await page.click("#logAddBtn");
  await page.click('dialog.log-dialog [data-act="kind"][data-kind="actual"]');
  await page.click('dialog.log-dialog [data-act="type"][data-code="weed"]');
  await page.click('dialog.log-dialog [data-act="group"]');
  await page.click('dialog.log-dialog [data-act="save"]');
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "窓が閉じる");
  const saved = (await page.saved()).workLogs.find((log) => log.id !== ID.other);
  assert.ok(saved, "保存した");
  assert.deepEqual(await listed(), [saved.id], "保存した 1 件だけが一覧に出る（全件は読み直していない）");
  await page.waitFor(`history.state?.fieldPlanDialog !== true`, "積んだ履歴が取り消される");

  // 開き直して削除しても、読み直さない
  await page.openView("today");
  await page.click('.wt-tab[data-wtab="log"]');
  await page.click(`#logList li[data-log="${saved.id}"]`);
  await page.waitFor(`Boolean(document.querySelector('dialog.log-dialog[open] [data-act="delete"]'))`, "保存した実績を開く");
  await page.click('dialog.log-dialog [data-act="delete"]');
  await page.click('dialog.notice [data-action="delete"]');
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "削除して窓が閉じる");
  assert.deepEqual(await listed(), []);
  assert.deepEqual((await page.saved()).workLogs.map((log) => log.id), [ID.other]);
  assert.deepEqual(page.errors, []);
});

test("育苗の播種の実績: まだ畝に入っていない次の作付を、畝にいない作付の一覧から選んで入れられる。工程作業に替えても選んだまま、畝に入る日が変わると知らせる", options, async () => {
  const DIALOG = "dialog.log-dialog[open]";
  const data = seed();
  // 畝 1 の試験菜は 1/1 に定植。次の葉ねぎは 2/1 に定植する（1/10 にセルトレイに播種する）
  const work = (id, planting_id, work_type, date) => ({ id, plan_id: ID.p1, block_id: null, planting_id, work_type, seq: 1, plan_start: date, plan_end: date, note: "", batch_id: null, cancelled_on: null, detail: {} });
  data.plantings.push({ id: ID.pn, plan_id: ID.p1, bed_id: ID.bed1, seq: 2, crop_id: null, crop_name: "葉ねぎ" });
  data.works = [work(ID.w1, ID.pl1, "plant", "2026-01-01"), work(ID.w2, ID.pn, "plant", "2026-02-01")];
  await page.loadApp(data);
  const chips = () => page.run(`[...document.querySelectorAll('${DIALOG} [data-act="bed"]')].map((chip) => chip.dataset.id + (chip.classList.contains("is-on") ? "*" : ""))`);
  const text = `document.querySelector("${DIALOG}").textContent`;
  await page.click("#logAddBtn");
  await page.click(`${DIALOG} [data-act="kind"][data-kind="actual"]`);
  await page.setValue(`${DIALOG} [data-f="date"]`, "2026-01-10");
  // 種類を選ぶ前は、その日に畝にいる作付だけ
  assert.equal((await chips()).includes(ID.pn), false);
  // 育苗の播種は管理作業。畝にいない作付の一覧は、ほかの管理作業と同じく閉じておく。開くと葉ねぎが出る
  await page.setValue(`${DIALOG} select[data-f="typeOther"]`, "nursery_sow");
  assert.equal(await page.run(`document.querySelector('${DIALOG} [data-act="outside"]').getAttribute("aria-expanded")`), "false");
  assert.equal((await chips()).includes(ID.pn), false);
  await page.click(`${DIALOG} [data-act="outside"]`);
  await page.click(`${DIALOG} [data-act="bed"][data-id="${ID.pn}"]`);
  assert.deepEqual((await chips()).filter((id) => id.endsWith("*")), [`${ID.pn}*`]);
  // 定植（工程作業）に替えても、葉ねぎは、これから畝に入る作付として選んだまま。この実績で畝に入る日が前へ動くと知らせる
  await page.click(`${DIALOG} [data-act="type"][data-code="plant"]`);
  assert.deepEqual((await chips()).filter((id) => id.endsWith("*")), [`${ID.pn}*`]);
  await page.waitFor(`${text}.includes("この実績で、A 畝1 葉ねぎが畝に入る日が 2/1（日） から 1/10（土） に変わります。")`, "畝に入る日が変わると知らせる");
  // 育苗の播種に戻すと、畝に入る日は変わらない
  await page.setValue(`${DIALOG} select[data-f="typeOther"]`, "nursery_sow");
  await page.waitFor(`!${text}.includes("畝に入る日が")`, "知らせが消える");
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "窓が閉じる");
  const saved = (await page.saved()).workLogs[0];
  assert.deepEqual([saved.date, saved.work_type, saved.targets.map((target) => [target.planting_id, target.bed_id, target.label])], ["2026-01-10", "nursery_sow", [[ID.pn, ID.bed1, "A 畝1 葉ねぎ"]]]);
  // 播種の記録があっても、1/20 の畝 1 は試験菜のまま（防除の対象に、試験菜の畝 1 が出る）
  await page.click("#logAddBtn");
  await page.click(`${DIALOG} [data-act="kind"][data-kind="actual"]`);
  await page.setValue(`${DIALOG} [data-f="date"]`, "2026-01-20");
  await page.click(`${DIALOG} [data-act="type"][data-code="spray"]`);
  assert.equal((await chips()).includes(ID.pl1), true);
  // 管理作業では、畝にいない作付の一覧は閉じておく。開くと葉ねぎが出る
  assert.equal(await page.run(`document.querySelector('${DIALOG} [data-act="outside"]').getAttribute("aria-expanded")`), "false");
  assert.equal((await chips()).includes(ID.pn), false);
  await page.click(`${DIALOG} [data-act="outside"]`);
  assert.equal((await chips()).includes(ID.pn), true);
  // 育苗の播種の計画は、管理作業の計画で入れる（工程の計画の「＋ 作業を追加」には出ない）
  await page.click(`${DIALOG} [data-act="kind"][data-kind="plan"]`);
  await page.waitFor(`document.querySelector('${DIALOG} [data-act="kind"].is-on')?.dataset.kind === "plan"`, "管理作業の計画へ");
  assert.ok(await page.run(`[...document.querySelectorAll('${DIALOG} [data-f="typeOther"] option, ${DIALOG} [data-act="type"]')].some((el) => (el.value || el.dataset.code) === "nursery_sow")`));
  assert.deepEqual(page.errors, []);
});

// 作付が畝に入った日は最初の工程作業の記録の日。記録を直すときは、直している記録を除いて数える。前は直す前の日で数えたので、作付のただ 1 つの
// 記録の日を早めると、作付がまだ畝に入っていない扱いになり、対象から外れて保存できなかった（2026-12-10。操作を乱数で選ぶテスト（2026-12 に detour-test に置き換えた）で見つけた）
test("実績を直す: 作付のただ 1 つの記録の日を早めても、その作付は対象に残り、保存できる", options, async () => {
  const DIALOG = "dialog.log-dialog[open]";
  const data = seed();
  // 畝 1 の試験菜（3/13 定植）のあとに、別の作付（8/22 定植）。後の作付の記録は 10/19 の収穫だけ
  const work = (id, planting_id, work_type, date) => ({ id, plan_id: ID.p1, block_id: null, planting_id, work_type, seq: 1, plan_start: date, plan_end: date, note: "", batch_id: null, cancelled_on: null, detail: {} });
  data.plantings.push({ id: ID.pn, plan_id: ID.p1, bed_id: ID.bed1, seq: 2, crop_id: null, crop_name: "別の菜" });
  data.works = [work(ID.w1, ID.pl1, "plant", "2026-03-13"), work(ID.w2, ID.pn, "plant", "2026-08-22")];
  data.workLogs = [{
    id: ID.l1, field_id: ID.f1, date: "2026-10-19", end_date: null, work_type: "harvest", finishes: false, spec: {}, note: "", created_at: AT, inputs: [],
    targets: [{ id: ID.t1, log_id: ID.l1, planting_id: ID.pn, bed_id: ID.bed1, block_id: null, work_id: null, label: "A 畝1 別の菜", crop_name: "別の菜", area_m2: 3, spray_l: null }],
  }];
  await page.loadApp(data);
  await page.openView("today");
  await page.click('.wt-tab[data-wtab="log"]');
  await page.click(`#logList li[data-log="${ID.l1}"]`);
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-act="delete"]'))`, "実績の窓");
  await page.setValue(`${DIALOG} [data-f="date"]`, "2026-10-13");
  const picked = `[...document.querySelectorAll('${DIALOG} [data-act="bed"].is-on')].map((chip) => chip.dataset.id)`;
  await page.waitFor(`JSON.stringify(${picked}) === ${JSON.stringify(JSON.stringify([ID.pn]))}`, "別の菜の作付が選ばれたまま");
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "保存して窓が閉じる");
  const saved = (await page.saved()).workLogs.find((log) => log.id === ID.l1);
  assert.deepEqual([saved.date, saved.targets.map((target) => target.planting_id)], ["2026-10-13", [ID.pn]]);
  assert.deepEqual(page.errors, []);
});

// 作付が畝に入る日は最初の実績の日（docs/decisions.md の「作付」）。実績の日を直しても対象の作付はそのまま残り、畝に入る日が変わることを
// 窓で知らせる。前の作付の実績と重なる日には直せない。新しく入れる窓では、一覧に前の作付が出ているわけを添える（2026-12-11）
test("実績を直す・入れる: 作付が畝に入る日が前へ動くと知らせ、前の作付より先に畝に入る日にはできない。残る計画を書き添え、管理作業は了承を得て残す", options, async () => {
  const DIALOG = "dialog.log-dialog[open]";
  const data = seed();
  // 畝 1 の試験菜（3/13 定植。10/16 に収穫。収穫の計画は 10/31 まで）のあとに、別の作付（8/22 定植の計画）。
  // 後の作付の実績は 10/19 の収穫 2 件だけ。試験菜には、10/18 の防除の実績もある
  const work = (id, planting_id, work_type, date) => ({ id, plan_id: ID.p1, block_id: null, planting_id, work_type, seq: 1, plan_start: date, plan_end: date, note: "", batch_id: null, cancelled_on: null, detail: {} });
  data.plantings.push({ id: ID.pn, plan_id: ID.p1, bed_id: ID.bed1, seq: 2, crop_id: null, crop_name: "別の菜" });
  data.works = [work(ID.w1, ID.pl1, "plant", "2026-03-13"), { ...work(ID.w3, ID.pl1, "harvest", "2026-10-01"), plan_end: "2026-10-31" }, work(ID.w2, ID.pn, "plant", "2026-08-22")];
  const record = (log, date, planting, crop, type = "harvest") => ({
    id: ID[log], field_id: ID.f1, date, end_date: null, work_type: type, finishes: false, spec: {}, note: "", created_at: AT, inputs: [],
    targets: [{ id: ID[`${log}t`], log_id: ID[log], planting_id: planting, bed_id: ID.bed1, block_id: null, work_id: null, label: `A 畝1 ${crop}`, crop_name: crop, area_m2: 3, spray_l: null }],
  });
  data.workLogs = [
    record("e1", "2026-10-19", ID.pn, "別の菜"),
    record("e2", "2026-10-19", ID.pn, "別の菜"),
    record("e3", "2026-10-16", ID.pl1, "試験菜"),
    record("e4", "2026-10-18", ID.pl1, "試験菜", "spray"),
  ];
  await page.loadApp(data);
  await page.openView("today");
  await page.click('.wt-tab[data-wtab="log"]');
  await page.click(`#logList li[data-log="${ID.e1}"]`);
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-act="delete"]'))`, "実績の窓");
  const picked = `JSON.stringify([...document.querySelectorAll('${DIALOG} [data-act="bed"].is-on')].map((chip) => chip.dataset.id))`;
  const text = `document.querySelector("${DIALOG}").textContent`;

  // 10/13 は、前の作付（実績は 10/16 の収穫だけなので、10/16 から畝に入る扱い）より先。作付は選ばれたままで、保存すると断る
  await page.setValue(`${DIALOG} [data-f="date"]`, "2026-10-13");
  await page.waitFor(`${picked} === ${JSON.stringify(JSON.stringify([ID.pn]))}`, "別の菜の作付が選ばれたまま");
  assert.match(await page.run(text), /A 畝1 別の菜を 10\/13（火） から畝に入る扱いにすると、同じ畝の前の作付（A 畝1 試験菜。10\/16（金） から）より先に畝に入るため、この日には直せません。/);
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`document.getElementById("logError").textContent.includes("この日には直せません")`, "保存を断る");
  assert.equal(await page.run(`Boolean(document.querySelector("${DIALOG}"))`), true, "窓は開いたまま");

  // 10/17 なら重ならない。畝に入る日が 10/19 から 10/17 に変わると知らせる。前の作付の収穫の計画（〜10/31）は取りやめずに書き添え、
  // 10/18 の防除の実績は、保存するときに了承を得て、前の作付の作業として残す
  await page.setValue(`${DIALOG} [data-f="date"]`, "2026-10-17");
  await page.waitFor(`${text}.includes("この実績で、A 畝1 別の菜が畝に入る日が 10/19（月） から 10/17（土） に変わります。")`, "畝に入る日が変わると知らせる");
  assert.match(await page.run(text), /A 畝1 試験菜の収穫（〜10\/31（土））の計画が残ります。工程の計画で取りやめるか、並べ直してください。/);
  assert.equal(await page.run(picked), JSON.stringify([ID.pn]));
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`document.querySelector("dialog.notice[open]")?.textContent.includes("管理作業（実績 1 件）は、前の作付の作業として残ります")`, "管理作業を示して了承を得る");
  await page.click(`dialog.notice[open] [data-action="delete"]`);
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]")`, "保存して窓が閉じる");
  const saved = (await page.saved()).workLogs.find((log) => log.id === ID.e1);
  assert.deepEqual([saved.date, saved.targets.map((target) => target.planting_id)], ["2026-10-17", [ID.pn]]);
  assert.equal((await page.saved()).works.find((item) => item.id === ID.w3).cancelled_on ?? null, null, "前の作付の収穫の計画は取りやめない");

  // 新しく入れる窓で 10/14 にすると、一覧には前の作付が出ているわけを添える（別の菜は 10/17 から畝に入る扱い）
  await page.click("#logAddBtn");
  await page.click('dialog.log-dialog [data-act="kind"][data-kind="actual"]');
  await page.setValue(`${DIALOG} [data-f="date"]`, "2026-10-14");
  await page.setValue(`${DIALOG} [data-f="typeOther"]`, "harvest");
  await page.waitFor(`${text}.includes("A 畝1 の次の作付（別の菜）は、最初の工程作業の実績の日（10/17（土））から畝に入る扱いのため、この日の一覧には前の作付が出ています。")`, "前の作付が出ているわけ");
  // 工程作業でも、これから畝に入る作付（別の菜）を選べる。10/14 は前の作付（10/16 から）より先なので、入れられない
  await page.click(`${DIALOG} [data-act="outside"]`);
  await page.click(`${DIALOG} [data-act="bed"][data-id="${ID.pn}"]`);
  await page.waitFor(`${text}.includes("A 畝1 別の菜を 10/14（水） から畝に入る扱いにすると、同じ畝の前の作付（A 畝1 試験菜。10/16（金） から）より先に畝に入るため、この日には入れられません。")`, "前の作付より先なので入れられない");
  assert.deepEqual(page.errors, []);
});

// 前の作付より先の日に、次の作付の工程作業の実績は入れられない（工程の計画で作付を足すときと同じ）。前の作付の実績は、区画を対象に
// 入れたものも、その日の作付の実績として重なりを見る（工程の計画と、畝をなくすときと同じ。2026-12-11 の見直しで見つけた）
test("実績を入れる: 前の作付が畝に入る前の日と、前の作付の区画で入れた実績と重なる日には、次の作付の工程作業の実績を入れられない", options, async () => {
  const DIALOG = "dialog.log-dialog[open]";
  const data = seed();
  // 畝 1 の試験菜（3/13 定植の計画）のあとに、別の菜（11/20 定植の計画）。試験菜の 10/16 の収穫は、区画を対象に入れた
  const work = (id, planting_id, work_type, date) => ({ id, plan_id: ID.p1, block_id: null, planting_id, work_type, seq: 1, plan_start: date, plan_end: date, note: "", batch_id: null, cancelled_on: null, detail: {} });
  data.plantings.push({ id: ID.pn, plan_id: ID.p1, bed_id: ID.bed1, seq: 2, crop_id: null, crop_name: "別の菜" });
  data.works = [work(ID.w1, ID.pl1, "plant", "2026-03-13"), work(ID.w2, ID.pn, "plant", "2026-11-20")];
  data.workLogs = [
    {
      id: ID.e1, field_id: ID.f1, date: "2026-10-16", end_date: null, work_type: "harvest", finishes: false, spec: {}, note: "", created_at: AT, inputs: [],
      targets: [{ id: ID.e1t, log_id: ID.e1, planting_id: null, bed_id: null, block_id: ID.b1, work_id: null, label: "A", crop_name: "", area_m2: 30, spray_l: null }],
    },
  ];
  await page.loadApp(data);
  await page.openView("today");
  await page.click('.wt-tab[data-wtab="log"]');
  await page.click("#logAddBtn");
  await page.click('dialog.log-dialog [data-act="kind"][data-kind="actual"]');
  const text = `document.querySelector("${DIALOG}").textContent`;

  // 2/1 は、前の作付（3/13 から）が畝に入る前。別の菜の収穫を、これから畝に入る作付から選んで入れようとしても、入れられない
  await page.setValue(`${DIALOG} [data-f="date"]`, "2026-02-01");
  await page.setValue(`${DIALOG} [data-f="typeOther"]`, "harvest");
  await page.click(`${DIALOG} [data-act="outside"]`);
  await page.click(`${DIALOG} [data-act="bed"][data-id="${ID.pn}"]`);
  await page.waitFor(
    `${text}.includes("A 畝1 別の菜を 2/1（日） から畝に入る扱いにすると、同じ畝の前の作付（A 畝1 試験菜。3/13（金） から）より先に畝に入るため、この日には入れられません。")`,
    "前の作付より先なので入れられない"
  );
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`document.getElementById("logError").textContent.includes("この日には入れられません")`, "保存を断る");

  // 10/14 は、試験菜の区画で入れた 10/16 の収穫と重なる
  await page.setValue(`${DIALOG} [data-f="date"]`, "2026-10-14");
  await page.waitFor(
    `${text}.includes("A 畝1 別の菜を 10/14（水） から畝に入る扱いにすると、前の作付の 10/16（金） までの実績と重なるため、この日には入れられません。")`,
    "区画で入れた前の作付の実績と重なるので入れられない"
  );
  assert.deepEqual(page.errors, []);
});

// 実績の一覧の対象は、作付 1 つの記録なら畝まで出し、その畝に作付が 2 つ以上あれば何作目かを添える（同じ品目の作付を見分けるため）
test("実績の一覧: 作付 1 つの記録は畝まで出し、作付が 2 つある畝では「作付 n」を添える。対象が 2 つ以上なら品目ごとの本数", options, async () => {
  const data = seed();
  data.plantings.push({ id: ID.pl13, plan_id: ID.p1, bed_id: ID.bed1, seq: 2, crop_id: ID.c1, crop_name: "試験菜" });
  const target = (log, n, planting, bed, label) => ({ id: ID[`${log}t${n}`], log_id: ID[log], planting_id: planting, bed_id: bed, block_id: ID.b1, work_id: null, label, crop_name: "試験菜", area_m2: 30, spray_l: null });
  const record = (log, date, targets) => ({ id: ID[log], field_id: ID.f1, date, end_date: null, work_type: "weed", finishes: false, spec: {}, note: "", created_at: AT, targets, inputs: [] });
  data.workLogs = [
    record("r1", "2026-11-03", [target("r1", 1, ID.pl13, ID.bed1, "A 畝1 試験菜")]),
    record("r2", "2026-11-04", [target("r2", 1, ID.pl2, ID.bed2, "A 畝2 試験菜")]),
    record("r3", "2026-11-05", [target("r3", 1, ID.pl3, ID.bed3, "A 畝3 試験菜"), target("r3", 2, ID.pl4, ID.bed4, "A 畝4 試験菜")]),
  ];
  await page.loadApp(data);
  await page.openView("today");
  await page.click('.wt-tab[data-wtab="log"]');
  const text = (log) => page.run(`document.querySelector('#logList li[data-log="${ID[log]}"] .muted')?.textContent`);
  await page.waitFor(`document.querySelectorAll("#logList li[data-log]").length === 3`, "実績の一覧");
  assert.equal(await text("r1"), "A 畝1 試験菜（作付 2）");
  assert.equal(await text("r2"), "A 畝2 試験菜", "作付が 1 つの畝は添えない");
  assert.equal(await text("r3"), "試験菜 2 本");
  assert.deepEqual(page.errors, []);
});

// 一覧に出るのは作付のある品目だけなので、ない品目の入れ方を書く（detour-test の g10。2026-12-23）
test("対象の一覧: 新しく入れるときは、ない品目は先に作付を足すよう書き添える。区画で選ぶときは書かない", options, async () => {
  const DIALOG = "dialog.log-dialog[open]";
  const noted = () => page.run(`document.querySelector("${DIALOG}").textContent.includes("ここにない品目は、先に「工程の計画」のタブで作付を足すと選べます。")`);
  await page.loadApp(seed());
  await page.click("#logAddBtn");
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-act="mode"][data-mode="crops"].is-on'))`, "品目で選ぶで開く");
  assert.equal(await noted(), true);
  await page.click(`${DIALOG} [data-act="mode"][data-mode="blocks"]`);
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-act="mode"][data-mode="blocks"].is-on'))`, "区画で選ぶ");
  assert.equal(await noted(), false);
  assert.deepEqual(page.errors, []);
});
