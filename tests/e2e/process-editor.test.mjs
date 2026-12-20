// 「作業を入力する」の窓の「工程の計画」のタブを、Chrome で通して確かめる。実行: node --test "tests/e2e/*.test.mjs"
// 直すのは書きかけで、「保存する」でまとめて保存する。書きかけのままタブを替えたり閉じたりすると、捨ててよいかを確かめる
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { ID, LOCAL_ONLY, findChrome, openBrowser, uid } from "./browser.mjs";

const AT = "2026-01-01T00:00:00Z";
const AREA = [[0, 0], [40, 0], [40, 20], [0, 20]];
const bed = (seq) => ({ id: uid(`bed${seq}`), plan_id: ID.p1, block_id: ID.b1, seq, shape: [[seq * 3, 2], [seq * 3 + 1, 2], [seq * 3 + 1, 18], [seq * 3, 18]], start_date: null, removed_on: null });
const work = (id, owner, type, seq, start, end) => ({ id, plan_id: ID.p1, block_id: null, planting_id: null, ...owner, work_type: type, seq, plan_start: start, plan_end: end, note: "" });

// 区画 1 つに、区画の作業 2 件と、畝 2 本（畝 1 だけ作付と作業がある。畝 1 には管理作業の防除の計画もある）
const seed = () => ({
  fields: [{ id: ID.f1, name: "試験の圃場", outline: AREA, note: "", active_plan_id: ID.p1, created_at: AT }],
  plans: [{ id: ID.p1, field_id: ID.f1, name: "プラン1" }],
  zones: [{ id: ID.z1, plan_id: ID.p1, kind: "tillable", name: "", shape: AREA, created_at: AT }],
  blocks: [{ id: ID.b1, plan_id: ID.p1, zone_id: ID.z1, name: "A", shape: [[1, 1], [39, 1], [39, 19], [1, 19]], start_date: null, end_date: null, created_at: AT }],
  beds: [bed(1), bed(2)],
  plantings: [{ id: ID.pl1, plan_id: ID.p1, bed_id: ID.bed1, seq: 1, crop_id: ID.c1, crop_name: "試験菜" }],
  works: [
    work(ID.w1, { block_id: ID.b1 }, "rotary", 1, "2026-10-01", "2026-10-01"),
    work(ID.w2, { block_id: ID.b1 }, "subsoil", 2, "2026-10-05", "2026-10-05"),
    work(ID.w3, { planting_id: ID.pl1 }, "ridge", 1, "2026-11-01", "2026-11-02"),
    work(ID.m1, { planting_id: ID.pl1 }, "spray", 2, "2026-11-20", "2026-11-20"),
  ],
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

const DIALOG = "dialog.log-dialog[open]";
const savedWork = async (id) => (await page.saved()).works.find((work) => work.id === id) || null;
const setValue = (selector, value) =>
  page.run(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
// 窓を閉じて、開いたときに積んだ履歴が取り消されるのを待つ。待たずに次のテストが読み直すと、
// 閉じたときの history.back() が読み直しの移動を取り消すことがある（PC が忙しいときに起きた）
const closeDialog = async () => {
  await page.click(`${DIALOG} .log-foot [data-act="close"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}") && history.state?.fieldPlanDialog !== true`, "閉じて、積んだ履歴が取り消される");
};
const openFromBlock = async () => {
  await page.click('#blockHead [data-act="record"]');
  await page.waitFor(`Boolean(document.querySelector("${DIALOG} .pe-card"))`, "工程の計画のタブ");
};

// 片方だけの日付の作業は、日程などの画面を落とした（#15、#17）。開始日だけは 1 日の作業にし、終了日だけと前後が逆は保存しない
test("工程の計画: 終了日だけと、終了日が開始日より前の作業があれば保存しない。開始日だけは 1 日の作業にする", options, async () => {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  const card = `${DIALOG} .pe-card[data-id="${ID.w2}"]`;
  const flags = () => page.run(`[...document.querySelectorAll('${card} .pe-flag')].map((el) => el.textContent)`);

  // 開始日を空にすると、終了日は残り、作業に理由が出る。保存するを押しても、窓は閉じず、保存しない
  await setValue(`${card} [data-pe="plan_start"]`, "");
  await page.waitFor(`document.querySelector('${card} [data-pe="plan_end"]').value === "2026-10-05"`, "終了日は残す");
  assert.ok((await flags()).includes("⚠ 開始日を入れてください。"));
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`document.querySelector("${DIALOG} #logError")?.textContent.includes("保存できない日付の作業が 1 件")`, "保存しない理由");
  assert.equal((await savedWork(ID.w2)).plan_start, "2026-10-05");

  // 終了日が開始日より前も同じ
  await setValue(`${card} [data-pe="plan_start"]`, "2026-10-08");
  await setValue(`${card} [data-pe="plan_end"]`, "2026-10-07");
  await page.waitFor(`[...document.querySelectorAll('${card} .pe-flag')].some((el) => el.textContent === "⚠ 終了日は、開始日より後の日にしてください。")`, "前後が逆");
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`document.querySelector("${DIALOG} #logError")?.textContent.includes("保存できない日付の作業が 1 件")`, "保存しない");
  assert.equal((await savedWork(ID.w2)).plan_end, "2026-10-05");

  // 終了日を空にすると、開始日だけ。1 日の作業として保存する
  await setValue(`${card} [data-pe="plan_end"]`, "");
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}")`, "保存して閉じる");
  await page.waitSaved((data) => {
    const work = data.works.find((item) => item.id === ID.w2);
    return work.plan_start === "2026-10-08" && work.plan_end === "2026-10-08";
  }, "1 日の作業として保存");
  await page.waitFor(`history.state?.fieldPlanDialog !== true`, "積んだ履歴が取り消される");
  assert.deepEqual(page.errors, []);
});

// 版 6 より前に保存された、終了日だけの作業（DB の制約を足す前のデータ）。遅れている作業の一覧で例外になり、
// 日程の描き直しが途中で止まって、区画を選んでいるのに畝のボタンが押せるまま残った（#15、#17）
test("古いデータ: 終了日だけの作業があっても、日程と今日が開く。区画を選んでいるときは、畝のボタンを押せない", { ...options, skip: options.skip || LOCAL_ONLY }, async () => {
  const data = seed();
  data.works[0] = { ...data.works[0], plan_start: null, plan_end: "2026-10-01" };
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`Boolean(document.querySelector("#blockHead"))`, "日程が開く");
  for (const id of ["stripRemoveBtn", "stripHandoverBtn", "stripDeleteBtn"]) {
    assert.equal(await page.run(`document.getElementById("${id}").disabled`), true, `${id} は押せない`);
  }
  await page.openView("today");
  await page.run("new Promise((resolve) => setTimeout(resolve, 200))");
  assert.deepEqual(page.errors, []);
});

test("工程の計画: 区画の頭から開き、日付を直して、保存するで保存する。タブを替えるときは確かめる", options, async () => {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  assert.deepEqual(
    await page.run(`[...document.querySelectorAll('${DIALOG} [data-act="kind"]')].map((el) => el.textContent + (el.classList.contains("is-on") ? "*" : ""))`),
    ["工程の計画*", "管理作業の計画", "実績", "収量と単価"]
  );
  assert.equal(await page.run(`document.querySelectorAll("${DIALOG} .pe-card").length`), 2);

  // 開始日を動かすと、日数を保って終了日も動く。保存するまでは、DB は変わらない
  await setValue(`${DIALOG} .pe-card[data-id="${ID.w2}"] [data-pe="plan_start"]`, "2026-10-08");
  await page.waitFor(`document.querySelector('${DIALOG} .pe-card[data-id="${ID.w2}"] [data-pe="plan_end"]').value === "2026-10-08"`, "終了日も動く");
  assert.equal((await savedWork(ID.w2)).plan_start, "2026-10-05");

  // 書きかけのまま実績のタブを押すと、捨ててよいかを確かめる。「入力を続ける」なら、そのまま
  await page.click(`${DIALOG} [data-act="kind"][data-kind="actual"]`);
  await page.waitFor(`document.querySelector('dialog.notice[open] [data-action="delete"]')?.textContent === "捨てて切り替える"`, "捨ててよいかの確かめ");
  await page.click('dialog.notice [data-action="cancel"]');
  await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "確かめを閉じる");
  assert.equal(await page.run(`document.querySelector('${DIALOG} [data-act="kind"].is-on').dataset.kind`), "process");

  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}")`, "保存して閉じる");
  await page.waitSaved((data) => data.works.find((work) => work.id === ID.w2).plan_start === "2026-10-08", "保存される");
  assert.equal((await savedWork(ID.w2)).plan_end, "2026-10-08");
  assert.deepEqual(page.errors, []);
});

test("工程の計画: 畝を選んで作業を足し、キャンセルで捨てる。作付のない畝に作付を足して保存する", options, async () => {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();

  // 畝 1 に作業を足して、キャンセル（捨てて閉じる）。DB は変わらない
  await setValue(`${DIALOG} [data-pe="target"]`, `bed:${ID.bed1}`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length === 1`, "畝 1 の作業");
  await page.click(`${DIALOG} .pe-planting [data-pe-act="add-work"]`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length === 2`, "作業が増える");
  await page.click(`${DIALOG} .log-foot [data-act="close"]`);
  await page.click('dialog.notice [data-action="delete"]');
  await page.waitFor(`!document.querySelector("${DIALOG}")`, "捨てて閉じる");
  assert.equal((await page.saved()).works.filter((work) => work.planting_id === ID.pl1).length, 2);

  // 畝 1 の工程の作業を消して保存しても、カードに出ていない管理作業（防除）の計画は残る
  await openFromBlock();
  await setValue(`${DIALOG} [data-pe="target"]`, `bed:${ID.bed1}`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length === 1`, "畝 1 の作業（防除は出ない）");
  await page.click(`${DIALOG} .pe-card[data-id="${ID.w3}"] [data-pe-act="delete"]`);
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}")`, "保存して閉じる");
  await page.waitSaved((data) => !data.works.some((work) => work.id === ID.w3), "工程の作業が消える");
  assert.ok(await savedWork(ID.m1), "防除の計画が残る");

  // 畝 2（作付なし）に、試験菜の作付を足して保存する。ひな形の作業が入る
  await openFromBlock();
  await setValue(`${DIALOG} [data-pe="target"]`, `bed:${ID.bed2}`);
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-pe="add-crop"]'))`, "作付を足す欄");
  await setValue(`${DIALOG} [data-pe="add-crop"]`, ID.c1);
  await page.click(`${DIALOG} [data-pe-act="add-planting"]`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting").length === 1`, "作付ができる");
  const cards = await page.run(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length`);
  assert.ok(cards > 3, `ひな形の作業: ${cards} 件`);
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}")`, "保存して閉じる");
  await page.waitSaved((data) => {
    const planting = data.plantings.find((item) => item.bed_id === ID.bed2);
    return Boolean(planting) && data.works.filter((work) => work.planting_id === planting.id).length === cards;
  }, "作付と作業が保存される");
  assert.deepEqual(page.errors, []);
});

// 作業は作付を作ったときの品目のひな形で入り、品目を選び直しても作り直さない（docs/decisions.md の「作付」）
test("工程の計画: 作業のある作付の品目を選び直すと、作業は前の品目のままと書き添え、保存しても作業は変えない", options, async () => {
  const data = seed();
  data.crops.push({ id: ID.c2, name: "別の菜", mulch: true, bed_width_cm: 100, aisle_width_cm: 60 });
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  await setValue(`${DIALOG} [data-pe="target"]`, `bed:${ID.bed1}`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length === 1`, "畝 1 の作業");
  const note = `document.querySelector("${DIALOG} .pe-planting .pe-notes")?.textContent || ""`;
  assert.doesNotMatch(await page.run(note), /前の品目/, "選び直す前は出ない");

  await setValue(`${DIALOG} .pe-planting [data-pe="crop"]`, ID.c2);
  await page.waitFor(`(${note}).includes("作業は前の品目「試験菜」のままです")`, "前の品目のままと書き添える");
  assert.equal(await page.run(`document.querySelector('${DIALOG} .pe-notes [data-pe-act="rebuild"]')?.textContent`), "作業を「別の菜」に合わせて作り直す");
  assert.equal(await page.run(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length`), 1, "作業は作り直さない");
  // 元の品目に戻すと消える
  await setValue(`${DIALOG} .pe-planting [data-pe="crop"]`, ID.c1);
  await page.waitFor(`!(${note}).includes("前の品目")`, "元の品目に戻すと消える");

  await setValue(`${DIALOG} .pe-planting [data-pe="crop"]`, ID.c2);
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}")`, "保存して閉じる");
  await page.waitSaved((saved) => saved.plantings.find((item) => item.id === ID.pl1)?.crop_name === "別の菜", "品目が保存される");
  const ridge = await savedWork(ID.w3);
  assert.deepEqual([ridge.work_type, ridge.plan_start, ridge.plan_end], ["ridge", "2026-11-01", "2026-11-02"], "作業はそのまま");
  assert.equal((await page.saved()).works.filter((work) => work.planting_id === ID.pl1).length, 2, "作業の数も変えない");
  assert.deepEqual(page.errors, []);
});

// 書き添えのボタンで、作業も選び直した品目のひな形で作り直せる。定植・播種の日はそのまま（docs/decisions.md の「作付」）
test("工程の計画: 品目を選び直したあと「作業を作り直す」を押すと、定植の日を保って新しい品目のひな形で作り直し、保存する", options, async () => {
  const data = seed();
  data.crops.push({ id: ID.c2, name: "別の菜", mulch: true, bed_width_cm: 100, aisle_width_cm: 60 });
  data.works.push(work(ID.w4, { planting_id: ID.pl1 }, "plant", 3, "2026-11-10", "2026-11-11"));
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  await setValue(`${DIALOG} [data-pe="target"]`, `bed:${ID.bed1}`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length === 2`, "畝 1 の作業");
  await setValue(`${DIALOG} .pe-planting [data-pe="crop"]`, ID.c2);
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-pe-act="rebuild"]'))`, "作り直すボタン");
  assert.match(await page.run(`document.querySelector("${DIALOG} .pe-notes").textContent`), /定植・播種の日はそのままです。実績のある作業は残し、ほかの作業の日付は入れ直します。/);

  await page.click(`${DIALOG} [data-pe-act="rebuild"]`);
  const types = `[...document.querySelectorAll("${DIALOG} .pe-planting .pe-card [data-pe=work_type]")].map((el) => el.value).join()`;
  await page.waitFor(`(${types}) === "ridge,mulch,plant,harvest,residue"`, "マルチありのひな形で作り直す");
  assert.equal(await page.run(`[...document.querySelectorAll("${DIALOG} .pe-planting .pe-card")].find((card) => card.querySelector("[data-pe=work_type]").value === "plant").querySelector("[data-pe=plan_start]").value`), "2026-11-10", "定植の日はそのまま");
  assert.equal(await page.run(`Boolean(document.querySelector("${DIALOG} .pe-planting .pe-notes"))`), false, "作り直すと書き添えは消える");
  assert.equal((await page.saved()).works.filter((item) => item.planting_id === ID.pl1).length, 3, "保存するまでは DB は変わらない");

  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}")`, "保存して閉じる");
  await page.waitSaved((saved) => saved.works.some((item) => item.planting_id === ID.pl1 && item.work_type === "mulch"), "作り直した作業が保存される");
  const saved = await page.saved();
  const mine = saved.works.filter((item) => item.planting_id === ID.pl1 && item.work_type !== "spray").sort((a, b) => a.seq - b.seq);
  assert.deepEqual(mine.map((item) => item.work_type), ["ridge", "mulch", "plant", "harvest", "residue"]);
  assert.equal(mine.find((item) => item.work_type === "plant").plan_start, "2026-11-10");
  assert.equal(saved.plantings.find((item) => item.id === ID.pl1).crop_name, "別の菜");
  assert.ok(await savedWork(ID.m1), "管理作業（防除）の計画は残る");
  assert.deepEqual(page.errors, []);
});

// 実績のある作業がある作付も、作業を作り直せる。実績のある作業は残して動かさず、実績とのつながりも外れない（2026-12-10。schedule.js の rebuildWorks）
test("工程の計画: 実績のある作業がある作付も作り直せる。実績のある作業は日付も ID もそのままで、実績とのつながりも残る", options, async () => {
  const data = seed();
  data.crops.push({ id: ID.c2, name: "別の菜", mulch: true, bed_width_cm: 100, aisle_width_cm: 60 });
  data.works.push(work(ID.w4, { planting_id: ID.pl1 }, "plant", 3, "2026-11-10", "2026-11-11"));
  // 畝立ての計画に、2 日に分けた実績をつないである
  const ridgeLog = (log, target, date) => ({
    id: ID[log], field_id: ID.f1, date, end_date: null, work_type: "ridge", finishes: log === "l2", spec: {}, note: "", created_at: AT,
    targets: [{ id: ID[target], log_id: ID[log], planting_id: ID.pl1, bed_id: ID.bed1, block_id: null, work_id: ID.w3, label: "A 畝1 試験菜", crop_name: "試験菜", area_m2: 30, spray_l: null }],
    inputs: [],
  });
  data.workLogs = [ridgeLog("l2", "t2", "2026-11-02"), ridgeLog("l1", "t1", "2026-11-01")];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  await setValue(`${DIALOG} [data-pe="target"]`, `bed:${ID.bed1}`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length === 2`, "畝 1 の作業");
  await setValue(`${DIALOG} .pe-planting [data-pe="crop"]`, ID.c2);
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-pe-act="rebuild"]'))`, "作り直すボタン");
  assert.match(await page.run(`document.querySelector("${DIALOG} .pe-notes").textContent`), /実績のある作業は残し、ほかの作業の日付は入れ直します。/);

  await page.click(`${DIALOG} [data-pe-act="rebuild"]`);
  const cards = `[...document.querySelectorAll("${DIALOG} .pe-planting .pe-card")].map((card) => card.dataset.id + "|" + card.querySelector("[data-pe=work_type]").value + "|" + card.querySelector("[data-pe=plan_start]").value)`;
  await page.waitFor(`(${cards}).length === 5`, "マルチありのひな形で作り直す");
  const shown = await page.run(cards);
  assert.deepEqual(shown.map((item) => item.split("|")[1]), ["ridge", "mulch", "plant", "harvest", "residue"]);
  assert.equal(shown[0], `${ID.w3}|ridge|2026-11-01`, "実績のある畝立ては、ID も日付もそのまま");
  assert.equal(shown[2], `${ID.w4}|plant|2026-11-10`, "定植は ID を引き継ぎ、日はそのまま");

  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}") && history.state?.fieldPlanDialog !== true`, "保存して閉じる");
  await page.waitSaved((saved) => saved.works.some((item) => item.planting_id === ID.pl1 && item.work_type === "mulch"), "作り直した作業が保存される");
  const saved = await page.saved();
  const ridge = saved.works.find((item) => item.id === ID.w3);
  assert.deepEqual([ridge.plan_start, ridge.plan_end], ["2026-11-01", "2026-11-02"], "実績のある作業は動かさない");
  assert.deepEqual(saved.workLogs.map((log) => log.targets[0].work_id), [ID.w3, ID.w3], "実績とのつながりは残る");
  assert.deepEqual(page.errors, []);
});

// 実績のある作付を消すときは、畝の図で畝を消すときと同じく、記録から外すことを確かめる。消さないと、記録は作付のない記録として残り、
// 同じ畝に入れ直した作付で農薬の使用回数が 0 から数え直しになる（2026-12-10。操作を乱数で選ぶテスト（2026-12 に detour-test に置き換えた）の、作付と実績を混ぜる版を作る前の試しで見つけた）
test("工程の計画: 実績のある作付を消すと、記録から外すことを確かめ、保存で記録を直す。元に戻すと記録も戻る", options, async () => {
  const data = seed();
  data.plantings.push({ id: ID.pl2, plan_id: ID.p1, bed_id: ID.bed2, seq: 1, crop_id: ID.c1, crop_name: "試験菜" });
  const target = (log, planting, bed, n) => ({ id: ID[`t${log}${n}`], log_id: ID[log], planting_id: planting, bed_id: bed, block_id: ID.b1, work_id: null, label: "A", crop_name: "試験菜", area_m2: 30, spray_l: null });
  const record = (log, date, targets) => ({ id: ID[log], field_id: ID.f1, date, end_date: null, work_type: "weed", finishes: false, spec: {}, note: "", created_at: AT, targets, inputs: [] });
  data.workLogs = [
    record("l1", "2026-11-03", [target("l1", ID.pl1, ID.bed1, 1)]),
    record("l2", "2026-11-04", [target("l2", ID.pl1, ID.bed1, 1), target("l2", ID.pl2, ID.bed2, 2)]),
    record("l3", "2026-11-05", [target("l3", ID.pl2, ID.bed2, 1)]),
  ];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  await setValue(`${DIALOG} [data-pe="target"]`, `bed:${ID.bed1}`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting").length === 1`, "畝 1 の作付");
  const remove = `${DIALOG} [data-pe-act="delete-planting"][data-owner="planting:${ID.pl1}"]`;
  await page.click(remove);
  await page.waitFor(`Boolean(document.querySelector("dialog.notice[open]"))`, "確かめ");
  assert.match(
    await page.run(`document.querySelector("dialog.notice[open] .notice-text").textContent`),
    /^作業の記録 2 件から、この作付を外します。そのうち、ほかに対象のない記録 1 件は、記録ごと消えます。外した記録は、この作付の農薬の使用回数にも数えなくなります。/
  );
  await page.click('dialog.notice [data-action="cancel"]');
  await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "確かめを閉じる");
  assert.equal(await page.run(`document.querySelectorAll("${DIALOG} .pe-planting").length`), 1, "キャンセルなら消さない");

  await page.click(remove);
  await page.waitFor(`document.querySelector('dialog.notice[open] [data-action="delete"]')?.textContent === "作付を削除"`, "確かめ");
  await page.click('dialog.notice [data-action="delete"]');
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting").length === 0`, "窓から作付が消える");
  assert.equal((await page.saved()).workLogs.length, 3, "保存するまでは記録を変えない");
  // 保存を待っている削除を知らせ、「作付がまだありません」とは出さない
  const body = await page.run(`document.querySelector("${DIALOG}").textContent`);
  assert.ok(body.includes("作付 1（試験菜）を削除します。「保存する」を押すまでは、まだ消えていません。"), body);
  assert.ok(!body.includes("作付がまだありません"), body);
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}") && history.state?.fieldPlanDialog !== true`, "保存して閉じる");
  const shape = (saved) => saved.workLogs.map((log) => [log.id, log.targets.map((item) => item.planting_id)]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  await page.waitSaved((saved) => !saved.plantings.some((item) => item.id === ID.pl1) && saved.workLogs.length === 2, "作付と、ほかに対象のない記録が消える");
  assert.deepEqual(shape(await page.saved()), [[ID.l2, [ID.pl2]], [ID.l3, [ID.pl2]]].sort((a, b) => (a[0] < b[0] ? -1 : 1)), "残る記録からは、消した作付を外す");

  // 元に戻すと、作付と記録が両方戻る
  await page.click("#undoBtn");
  await page.waitSaved((saved) => saved.plantings.some((item) => item.id === ID.pl1) && saved.workLogs.length === 3, "作付と記録が戻る");
  assert.deepEqual(shape(await page.saved()).find(([id]) => id === ID.l2)[1].sort(), [ID.pl1, ID.pl2].sort());
  assert.deepEqual(page.errors, []);
});

// 基準を替えると窓を描き直す。前は「並べ直す」の欄が閉じ、日を入れるには開き直す必要があった（2026-12-09、操作を乱数で選ぶテスト（2026-12 に detour-test に置き換えた）で見つけた）
test("工程の計画: 「並べ直す」の欄を開いて基準を替えても、欄は開いたまま。たたむと、描き直しても閉じたまま", options, async () => {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  await setValue(`${DIALOG} [data-pe="target"]`, `bed:${ID.bed1}`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length === 1`, "畝 1 の作業");
  const tools = `${DIALOG} .pe-planting details.pe-tools`;
  const mode = `${DIALOG} .pe-planting [data-pe="arrange-mode"]`;
  await page.click(`${tools} > summary`);
  await page.waitFor(`document.querySelector('${tools}').open`, "欄が開く");

  const other = await page.run(`[...document.querySelector('${mode}').options].map((o) => o.value).find((v) => v !== document.querySelector('${mode}').value)`);
  await setValue(mode, other);
  await page.waitFor(`document.querySelector('${mode}').value === ${JSON.stringify(other)}`, "基準が替わる");
  assert.equal(await page.run(`document.querySelector('${tools}').open`), true, "基準を替えても開いたまま");

  // たたんでから、ほかの欄の操作で描き直しても、閉じたまま
  await page.click(`${tools} > summary`);
  await page.waitFor(`!document.querySelector('${tools}').open`, "欄が閉じる");
  await page.click(`${DIALOG} .pe-planting [data-pe-act="add-work"]`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length === 2`, "作業が増えて描き直す");
  assert.equal(await page.run(`document.querySelector('${tools}').open`), false, "描き直しても閉じたまま");
  await page.click(`${DIALOG} .log-foot [data-act="close"]`);
  await page.click('dialog.notice [data-action="delete"]');
  await page.waitFor(`!document.querySelector("${DIALOG}") && history.state?.fieldPlanDialog !== true`, "捨てて閉じ、積んだ履歴が取り消される");
  assert.deepEqual(page.errors, []);
});

// 並べ直しても、実績のある作業は日付を動かさない（2026-12-10。schedule.js の keepActualDates）。前は全部の作業を動かし、収穫を終えた作付を
// 後ろへ並べ直すと、定植より前に収穫を終えた形になった（操作を乱数で選ぶテスト（2026-12 に detour-test に置き換えた）の比べで、でたらめの選び方で見つけた）
test("工程の計画: 並べ直しても、実績のある作業は日付を動かさず、欄にそう書き添える", options, async () => {
  const data = seed();
  data.works.push(work(ID.w4, { planting_id: ID.pl1 }, "plant", 3, "2026-11-10", "2026-11-10"));
  data.works.push(work(ID.w5, { planting_id: ID.pl1 }, "harvest", 4, "2027-01-05", "2027-01-20"));
  // 畝立ての計画に、実績をつないである
  data.workLogs = [{
    id: ID.l1, field_id: ID.f1, date: "2026-11-01", end_date: "2026-11-02", work_type: "ridge", finishes: true, spec: {}, note: "", created_at: AT, inputs: [],
    targets: [{ id: ID.t1, log_id: ID.l1, planting_id: ID.pl1, bed_id: ID.bed1, block_id: null, work_id: ID.w3, label: "A 畝1 試験菜", crop_name: "試験菜", area_m2: 30, spray_l: null }],
  }];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  await setValue(`${DIALOG} [data-pe="target"]`, `bed:${ID.bed1}`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length === 3`, "畝 1 の作業");
  const tools = `${DIALOG} .pe-planting details.pe-tools`;
  await page.click(`${tools} > summary`);
  await page.waitFor(`document.querySelector('${tools}').open`, "欄が開く");
  assert.equal(await page.run(`document.querySelector('${tools} p.muted')?.textContent`), "実績のある作業（畝立て）は、日付を動かしません。");

  const mode = `${DIALOG} .pe-planting [data-pe="arrange-mode"]`;
  if ((await page.run(`document.querySelector('${mode}').value`)) !== "plant") {
    await setValue(mode, "plant");
  }
  await setValue(`${DIALOG} .pe-planting [data-pe="arrange-date"]`, "2026-12-01");
  await page.click(`${DIALOG} .pe-planting [data-pe-act="arrange"]`);
  const starts = `Object.fromEntries([...document.querySelectorAll("${DIALOG} .pe-planting .pe-card")].map((card) => [card.querySelector("[data-pe=work_type]").value, card.querySelector("[data-pe=plan_start]").value]))`;
  await page.waitFor(`(${starts}).plant === "2026-12-01"`, "定植を 12/1 にして並べ直す");
  const shown = await page.run(starts);
  assert.equal(shown.ridge, "2026-11-01", "実績のある畝立ては動かさない");
  assert.ok(shown.harvest > "2026-12-01", "実績のない収穫は、定植のあとへ動く");

  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}") && history.state?.fieldPlanDialog !== true`, "保存して閉じる");
  await page.waitSaved((saved) => saved.works.some((item) => item.id === ID.w4 && item.plan_start === "2026-12-01"), "並べ直した作業が保存される");
  const ridge = (await page.saved()).works.find((item) => item.id === ID.w3);
  assert.deepEqual([ridge.plan_start, ridge.plan_end], ["2026-11-01", "2026-11-02"]);
  assert.deepEqual(page.errors, []);
});

test("工程の計画: 前の作付が続いている畝に作付を足すと、後の工程作業の実績があれば止め、残る工程作業の計画は確かめてから取りやめにし、管理作業は残す", options, async () => {
  const data = seed();
  // 作付 1 は収穫の計画が 12/31 まで。収穫の実績は 12/5 まで。そのあとに防除の実績（12/10）と、出荷作業の計画（12/15）がある
  data.works.push(work(ID.w4, { planting_id: ID.pl1 }, "harvest", 3, "2026-11-10", "2026-12-31"));
  data.works.push({ ...work(ID.w9, { planting_id: ID.pl1 }, "other", 9, "2026-12-15", "2026-12-15"), cancelled_on: null, detail: {} });
  const log = (id, target, date, type) => ({
    id, field_id: ID.f1, date, end_date: null, work_type: type, finishes: false, spec: {}, note: "", created_at: AT, inputs: [],
    targets: [{ id: target, log_id: id, planting_id: ID.pl1, bed_id: ID.bed1, block_id: ID.b1, work_id: null, label: "A 畝1 試験菜", crop_name: "試験菜", area_m2: 10, spray_l: null }],
  });
  data.workLogs = [log(ID.l1, ID.t1, "2026-12-05", "harvest"), log(ID.l2, ID.t2, "2026-12-10", "spray")];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  await setValue(`${DIALOG} [data-pe="target"]`, `bed:${ID.bed1}`);
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-pe="add-crop"]'))`, "作付を足す欄");
  await setValue(`${DIALOG} [data-pe="add-crop"]`, ID.c1);
  await setValue(`${DIALOG} [data-pe="add-mode"]`, "forward");

  // 12/1 から: 前の作付に 12/5 の収穫の実績があるので、足さない
  await setValue(`${DIALOG} [data-pe="add-date"]`, "2026-12-01");
  await page.click(`${DIALOG} [data-pe-act="add-planting"]`);
  await page.waitFor(`document.querySelector("dialog.notice[open]")?.textContent.includes("12/5 までの工程作業の実績があります")`, "後の工程作業の実績があるので止める");
  await page.click('dialog.notice[open] [data-action="close"]');
  await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "窓が閉じる");
  assert.equal(await page.run(`document.querySelectorAll("${DIALOG} .pe-planting").length`), 1);

  // 12/6 から: 前の作付の収穫の計画（〜12/31）を取りやめにしてから足す。防除の実績と出荷作業の計画は示して残す。保存するまでは DB は変わらない
  await setValue(`${DIALOG} [data-pe="add-date"]`, "2026-12-06");
  await page.click(`${DIALOG} [data-pe-act="add-planting"]`);
  await page.waitFor(`document.querySelector("dialog.notice[open]")?.textContent.includes("工程作業の計画 1 件（収穫）は、取りやめにします")`, "取りやめを確かめる");
  const text = await page.run(`document.querySelector("dialog.notice[open]").textContent`);
  assert.ok(text.includes("管理作業（実績 1 件、計画 1 件）は、取りやめずに残します"), text);
  await page.click('dialog.notice[open] [data-action="delete"]');
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting").length === 2`, "作付ができる");
  assert.equal((await savedWork(ID.w4)).cancelled_on ?? null, null);
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}")`, "保存して閉じる");
  await page.waitSaved((data) => data.works.find((work) => work.id === ID.w4).cancelled_on === "2026-12-06", "収穫の計画を取りやめにする");
  const saved = await page.saved();
  assert.equal(saved.works.find((item) => item.id === ID.w9).cancelled_on ?? null, null, "出荷作業の計画は残す");
  const added = saved.plantings.find((item) => item.bed_id === ID.bed1 && item.seq === 2);
  assert.equal(saved.works.filter((item) => item.planting_id === added.id).map((item) => item.plan_start).sort()[0], "2026-12-06");
  assert.deepEqual(page.errors, []);
});

test("工程の計画: 何も変えずに閉じるときは確かめない。実際に使うプランがなければ、工程の計画と収量と単価のタブだけ", options, async () => {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  await page.click(`${DIALOG} .log-head [data-act="close"]`);
  await page.waitFor(`!document.querySelector("dialog[open]")`, "確かめずに閉じる");
  // 開いたときに積んだ履歴の取り消しが終わってから、次の画面を読み込む（途中で読み込むと、戻るが読み込みとぶつかる）
  await page.waitFor(`history.state?.fieldPlanDialog !== true`, "積んだ履歴が取り消される");

  const data = seed();
  data.fields[0].active_plan_id = null;
  await page.loadApp(data);
  await page.click("#logAddBtn");
  await page.waitFor(`Boolean(document.querySelector("${DIALOG} .pe"))`, "工程の計画のタブで開く");
  // 収量と単価は、工程の計画と同じく、開いているプランの作付に付けるので、実際に使うプランがなくても使える
  assert.deepEqual(await page.run(`[...document.querySelectorAll('${DIALOG} [data-act="kind"]')].map((el) => el.disabled)`), [false, true, true, false]);
  await page.click(`${DIALOG} .log-head [data-act="close"]`);
  await page.waitFor(`history.state?.fieldPlanDialog !== true`, "積んだ履歴が取り消される");
  assert.deepEqual(page.errors, []);
});

test("工程の計画: 実績のある作業は、全体の一覧と同じく実績の日で無理を見る", options, async () => {
  const data = seed();
  // 畝立ては計画の日がなく、実績（11/1）だけある
  data.works = [work(ID.w3, { planting_id: ID.pl1 }, "ridge", 1, null, null), work(ID.w4, { planting_id: ID.pl1 }, "harvest", 2, "2026-12-10", "2026-12-12")];
  data.workLogs = [{
    id: ID.l1, field_id: ID.f1, date: "2026-11-01", end_date: null, work_type: "ridge", finishes: true, spec: {}, note: "", created_at: AT,
    targets: [{ id: ID.t1, log_id: ID.l1, planting_id: ID.pl1, bed_id: ID.bed1, block_id: null, work_id: ID.w3, label: "A 畝1 試験菜", crop_name: "試験菜", area_m2: 30, spray_l: null }],
    inputs: [],
  }];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  // 区画には作業がないので、カードではなく、相手を選ぶ欄が出るのを待つ
  await page.click('#blockHead [data-act="record"]');
  await page.waitFor(`Boolean(document.querySelector('${DIALOG} [data-pe="target"]'))`, "工程の計画のタブ");
  await setValue(`${DIALOG} [data-pe="target"]`, `bed:${ID.bed1}`);
  await page.waitFor(`document.querySelectorAll("${DIALOG} .pe-planting .pe-card").length === 2`, "畝 1 の作業");
  assert.equal(await page.run(`document.querySelector("${DIALOG} .pe-planting").textContent.includes("日付の入っていない作業")`), false, "実績の日があるので、日付のない作業として数えない");
  await closeDialog();
  assert.deepEqual(page.errors, []);
});

// 保存の遅れと失敗は、ローカルの保存の試験の設定（field_plan_local_test）で作る
const slowSaves = (control) => page.run(`localStorage.setItem("field_plan_local_test", ${JSON.stringify(JSON.stringify(control))})`);
const SAVING = 'document.body.classList.contains("schedule-saving")';
const status = () => page.run('document.getElementById("saveStatus").textContent');
const cardStart = (id) => page.run(`document.querySelector('${DIALOG} .pe-card[data-id="${id}"] [data-pe="plan_start"]').value`);

test("工程の計画: 保存するを押すと、返事を待たずに窓を閉じ、返事までは窓の保存を止める", { ...options, skip: options.skip || LOCAL_ONLY }, async () => {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  await setValue(`${DIALOG} .pe-card[data-id="${ID.w2}"] [data-pe="plan_start"]`, "2026-10-08");
  await slowSaves({ delay: 1500 });
  await page.click(`${DIALOG} [data-act="save"]`);

  // 返事の前: 窓は閉じ、画面のデータは直したあとの内容。保存はまだ
  await page.waitFor(`!document.querySelector("${DIALOG}")`, "返事を待たずに閉じる");
  assert.equal(await status(), "保存中…");
  assert.equal(await page.run(SAVING), true, "書き換えの操作を止めている");
  assert.equal((await savedWork(ID.w2)).plan_start, "2026-10-05", "まだ保存していない");

  // 返事の前に窓を開き直すと、直したあとの内容が出る。保存するは止めて、知らせる
  await openFromBlock();
  assert.equal(await cardStart(ID.w2), "2026-10-08");
  await page.click(`${DIALOG} [data-act="save"]`);
  assert.ok(await page.run(`Boolean(document.querySelector("${DIALOG}"))`), "止めたので窓は開いたまま");
  assert.match(await status(), /保存が終わってから操作してください/);
  await closeDialog();

  // 返事のあと: 保存される
  await page.waitFor(`!${SAVING}`, "保存の返事");
  assert.equal((await savedWork(ID.w2)).plan_start, "2026-10-08");
  assert.equal(await status(), "保存しました");
  await slowSaves({});
  assert.deepEqual(page.errors, []);
});

test("工程の計画: 保存に失敗したら知らせ、画面を保存されている内容に戻す", { ...options, skip: options.skip || LOCAL_ONLY }, async () => {
  await page.loadApp(seed());
  await page.click('.tab-btn[data-view="schedule"]');
  await openFromBlock();
  await setValue(`${DIALOG} .pe-card[data-id="${ID.w2}"] [data-pe="plan_start"]`, "2026-10-08");
  await slowSaves({ delay: 300, fail: true });
  await page.click(`${DIALOG} [data-act="save"]`);
  await page.waitFor(`!document.querySelector("${DIALOG}")`, "返事を待たずに閉じる");

  await page.waitFor(`document.querySelector("dialog.notice[open] .notice-text")?.textContent.includes("保存できませんでした。画面を、保存されている内容に戻します。")`, "失敗の知らせ");
  await page.waitFor(`!${SAVING}`, "読み直しを終える");
  await slowSaves({});
  await page.click('dialog.notice [data-action="close"]');
  assert.equal((await savedWork(ID.w2)).plan_start, "2026-10-05", "保存されていない");

  // 開き直すと、保存されている内容に戻っている
  await openFromBlock();
  assert.equal(await cardStart(ID.w2), "2026-10-05");
  await closeDialog();
  assert.deepEqual(page.errors, []);
});
