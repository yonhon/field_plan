// 区画と畝の図の主な操作（畝の削除・表示日・追加、記録の面積、苗数）を、Chrome で通して確かめる。実行: node --test "tests/e2e/*.test.mjs"
// 保存の失敗と送り直しは save-retry.test.mjs、図の編集と元に戻すは edit-undo.test.mjs
// 保存は ?local=1&strict=1 なので、保存の順序を誤ると、DB と同じように失敗する
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ID, findChrome, openBrowser } from "./browser.mjs";
import { AT, CANCEL, CONFIRM, bed, seed, stripTools } from "./strip-tools.mjs";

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

beforeEach(() => {
  page?.errors.splice(0);
});

const { shownBeds, labels, waitBeds, waitNoDialog, openStrip, chooseBed, chooseCrop, widenBed } = stripTools(() => page);


test("選んだ畝を完全に削除: キャンセルなら残り、削除すると図からすぐ消える", options, async () => {
  await openStrip(3);
  await chooseBed("bed1");

  await page.click("#stripDeleteBtn");
  await page.click(CANCEL);
  await waitNoDialog();
  assert.equal(await shownBeds(), "bed1,bed2,bed3");
  assert.equal((await page.saved()).beds.length, 3);

  await page.click("#stripDeleteBtn");
  await page.click(CONFIRM);
  await waitBeds("bed2,bed3");
  assert.equal(await labels(), "2/3", "残った畝の番号は変えない");
  assert.equal(await page.run(`document.getElementById("stripDeleteBtn").disabled`), true);
  await page.waitSaved((data) => data.beds.length === 2, "削除の保存");
  assert.deepEqual(page.errors, []);
});

test("記録のある畝を削除: 記録の対象から外し、ほかに対象のない記録は消え、元に戻すと両方戻る", options, async () => {
  const DAY = "2026-03-10";
  const data = seed(2);
  data.fields[0].active_plan_id = "p1";
  data.plantings = ["bed1", "bed2"].map((bedId, i) => ({ id: `pl${i + 1}`, plan_id: "p1", bed_id: bedId, seq: 1, crop_id: "c1", crop_name: "試験菜", note: "" }));
  const target = (n) => ({ id: `t${n}`, planting_id: `pl${n}`, bed_id: `bed${n}`, block_id: "b1", work_id: null, label: `A 畝${n} 試験菜`, crop_name: "試験菜", area_m2: 10, spray_l: null });
  const log = (id, targets) => ({ id, field_id: "f1", date: DAY, end_date: null, work_type: "spray", finishes: false, spec: {}, note: "", created_at: AT, inputs: [], targets: targets.map((item) => ({ ...item, id: `${id}-${item.id}`, log_id: id })) });
  data.workLogs = [log("both", [target(1), target(2)]), log("only1", [target(1)])];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`document.querySelectorAll("#strip .strip-bed").length === 2`, "図に畝が 2 本出る");
  await chooseBed("bed1");

  await page.click("#stripDeleteBtn");
  await page.waitFor(`document.querySelector("dialog.notice")?.textContent.includes("作業の記録 2 件")`, "記録の件数を知らせる");
  assert.match(await page.run(`document.querySelector("dialog.notice").textContent`), /ほかに対象のない記録 1 件は、記録ごと消えます/);
  assert.match(await page.run(`document.querySelector("dialog.notice").textContent`), /残る記録の畝の面積は、この畝がないものとして求め直します/);
  await page.click(CONFIRM);
  await waitBeds("bed2");
  await page.waitSaved((saved) => saved.workLogs.length === 1 && saved.workLogs[0].targets.length === 1, "記録から畝 1 が外れる");
  const [left] = (await page.saved()).workLogs;
  assert.equal(left.id, ID.both);
  assert.deepEqual(left.targets.map((item) => item.bed_id), [ID.bed2]);
  // 残った畝 2 の面積は、畝 1 のない並びで求め直す（入れておいた 10 ㎡ ではなくなり、区画の畝 1 本ぶんの面積になる）
  const expected = await page.run(`import("./logs.js").then(({ bedAreas }) => Math.round(bedAreas(${JSON.stringify(data.blocks[0])}, ${JSON.stringify(data.beds.filter((bed) => bed.id === ID.bed2))}).get(${JSON.stringify(ID.bed2)}) * 100) / 100)`);
  assert.ok(expected > 10);
  assert.equal(left.targets[0].area_m2, expected);

  await page.waitFor(`!document.getElementById("undoBtn").disabled`, "元に戻すが使える");
  await page.click("#undoBtn");
  await page.waitSaved((saved) => saved.workLogs.length === 2, "消えた記録が戻る");
  const saved = await page.saved();
  assert.equal(saved.beds.length, 2);
  assert.deepEqual(saved.workLogs.find((item) => item.id === ID.both).targets.map((item) => item.bed_id).sort(), [ID.bed1, ID.bed2]);
  assert.deepEqual(saved.workLogs.find((item) => item.id === ID.both).targets.map((item) => item.area_m2), [10, 10]);
  assert.deepEqual(saved.workLogs.find((item) => item.id === ID.only1).targets.map((item) => item.bed_id), [ID.bed1]);
  assert.deepEqual(page.errors, []);
});

test("記録のある畝の幅を変える: 今までの記録の面積にも当てはめるかを尋ね、当てはめると隣の畝も求め直す。当てはめなければそのまま", options, async () => {
  const DAY = "2026-03-10";
  const data = seed(2);
  data.fields[0].active_plan_id = "p1";
  data.plantings = ["bed1", "bed2"].map((bedId, i) => ({ id: `pl${i + 1}`, plan_id: "p1", bed_id: bedId, seq: 1, crop_id: "c1", crop_name: "試験菜", note: "" }));
  const target = (n) => ({ id: `t${n}`, log_id: "both", planting_id: `pl${n}`, bed_id: `bed${n}`, block_id: "b1", work_id: null, label: `A 畝${n} 試験菜`, crop_name: "試験菜", area_m2: 10, spray_l: null });
  data.workLogs = [{ id: "both", field_id: "f1", date: DAY, end_date: null, work_type: "spray", finishes: false, spec: {}, note: "", created_at: AT, inputs: [], targets: [target(1), target(2)] }];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`document.querySelectorAll("#strip .strip-bed").length === 2`, "図に畝が 2 本出る");
  const areas = async () => (await page.saved()).workLogs[0].targets.map((item) => item.area_m2);
  // 今の畝の形で求めた、2 本の畝の面積
  const expected = async () => {
    const saved = await page.saved();
    return page.run(`import("./logs.js").then(({ bedAreas }) => {
      const areas = bedAreas(${JSON.stringify(saved.blocks[0])}, ${JSON.stringify(saved.beds)});
      return ${JSON.stringify([ID.bed1, ID.bed2])}.map((id) => Math.round(areas.get(id) * 100) / 100);
    })`);
  };
  const ASK = `document.querySelector("dialog.notice[open]")?.textContent.includes("記録にも当てはめる")`;

  // 畝 1 の幅を 150 cm にする。少し待つと、記録 1 件の面積が変わると尋ねる。当てはめると、畝 1 と畝 2 の面積を今の形で求め直す
  // 尋ねるのは、形を変えてから 1.5 秒後。その時間は実際には待たずに進める（app/clock.js）
  await widenBed();
  assert.equal(await page.run(`Boolean(${ASK})`), false, "すぐには尋ねない");
  await page.advance(1500);
  assert.equal(await page.run(`Boolean(${ASK})`), true, "1.5 秒たつと、記録の面積に当てはめるかを尋ねる");
  assert.match(await page.run(`document.querySelector("dialog.notice[open]").textContent`), /今までの作業の記録 1 件（.+）で、畝の面積（畝＋通路）が変わります/);
  await page.click(CONFIRM);
  const applied = await expected();
  await page.waitSaved((saved) => JSON.stringify(saved.workLogs[0].targets.map((item) => item.area_m2)) === JSON.stringify(applied), "記録の面積が求め直される");
  assert.notDeepEqual(applied, [10, 10]);

  // もう一度幅を変えて、当てはめないと、記録の面積はそのまま。そのあと別の畝を触っても、同じ変更で尋ね直さない
  await page.run(`window.prompt = () => "200"`);
  await page.click('[data-dim="width:0"]');
  await page.advance(1500);
  assert.equal(await page.run(`Boolean(${ASK})`), true, "2 回目も尋ねる");
  await page.click('dialog.notice [data-action="cancel"]');
  await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "窓が閉じる");
  await page.advance(2000);
  assert.equal(await page.run(`Boolean(${ASK})`), false);
  assert.deepEqual(await areas(), applied);
  assert.deepEqual(page.errors, []);
});

test("選んだ畝を表示日でなくす: 図からすぐ消える", options, async () => {
  await openStrip(3);
  await chooseBed("bed2");
  await page.click("#stripRemoveBtn");
  await page.click(CONFIRM);
  await waitBeds("bed1,bed3");
  assert.deepEqual(page.errors, []);
});

test("記録と計画のある畝を表示日でなくす: その日の実績は認め、残る工程作業の計画は取りやめ、管理作業は残す。後の工程作業の実績があればなくせない", options, async () => {
  const DAY = "2026-03-10";
  const data = seed(2);
  data.fields[0].active_plan_id = "p1";
  data.plantings = ["bed1", "bed2"].map((bedId, i) => ({ id: `pl${i + 1}`, plan_id: "p1", bed_id: bedId, seq: 1, crop_id: "c1", crop_name: "試験菜", note: "" }));
  // 畝 1 は収穫の計画が月末まで残ったまま、DAY に片付けた（残渣処理）。そのあとの出荷作業の計画と、防除の実績がある。
  // 畝 2 は DAY より後にも収穫の実績がある
  const work = (id, type, start, end) => ({ id, plan_id: "p1", block_id: null, planting_id: "pl1", work_type: type, seq: 1, plan_start: start, plan_end: end, note: "", cancelled_on: null, detail: {} });
  data.works = [work("w1", "harvest", "2026-03-20", "2026-03-31"), work("w2", "other", "2026-03-15", "2026-03-15")];
  const log = (id, n, date, type) => ({
    id, field_id: "f1", date, end_date: null, work_type: type, finishes: false, spec: {}, note: "", created_at: AT, inputs: [],
    targets: [{ id: `${id}-t`, log_id: id, planting_id: `pl${n}`, bed_id: `bed${n}`, block_id: "b1", work_id: null, label: `A 畝${n} 試験菜`, crop_name: "試験菜", area_m2: 10, spray_l: null }],
  });
  data.workLogs = [log("l1", 1, DAY, "residue"), log("l3", 1, "2026-03-12", "spray"), log("l2", 2, "2026-03-12", "harvest")];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`document.querySelectorAll("#strip .strip-bed").length === 2`, "図に畝が 2 本出る");
  await page.setValue("#blockHead .view-date-input", DAY);

  await chooseBed("bed2");
  await page.click("#stripRemoveBtn");
  // お知らせの窓は閉じても残るので、開いている窓で見る
  await page.waitFor(
    `document.querySelector("dialog.notice[open]")?.textContent.includes("この畝の作付に、2026/3/12 までの工程作業の実績があるので、この畝は 2026/3/12 より前の日にはなくせません。")`,
    "後の工程作業の実績があるので、なくせない"
  );
  await page.click('dialog.notice[open] [data-action="close"]');
  await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "窓が閉じる");

  await chooseBed("bed1");
  await page.click("#stripRemoveBtn");
  await page.waitFor(`document.querySelector("dialog.notice[open]")?.textContent.includes("工程作業の計画 1 件（収穫）は、取りやめにします")`, "取りやめる計画を知らせる");
  const text = await page.run(`document.querySelector("dialog.notice[open]").textContent`);
  assert.ok(text.includes("管理作業（実績 1 件、計画 1 件）は、取りやめずに残します"), text);
  await page.click(CONFIRM);
  await waitBeds("bed2");
  await page.waitSaved((saved) => saved.works.find((item) => item.work_type === "harvest").cancelled_on === DAY, "収穫の計画を取りやめにする");
  const saved = await page.saved();
  assert.equal(saved.beds.find((item) => item.id === ID.bed1).removed_on, DAY);
  assert.equal(saved.beds.find((item) => item.id === ID.bed2).removed_on, null);
  assert.equal(saved.works.find((item) => item.work_type === "other").cancelled_on, null, "管理作業の計画は残す");
  assert.deepEqual(page.errors, []);
});

test("工程作業の実績がなく、計画が表示日より後の作付は、管理作業の実績があっても畝に入る前なので、畝をなくせない", options, async () => {
  const DAY = "2026-03-10";
  const data = seed(1);
  data.fields[0].active_plan_id = "p1";
  data.plantings = [{ id: "pl1", plan_id: "p1", bed_id: "bed1", seq: 1, crop_id: "c1", crop_name: "試験菜", note: "" }];
  // 計画は収穫だけ（3/20 から）。DAY に防除をした（12-08 に、防除の実績だけで畝に入った扱いになっていた件）
  data.works = [{ id: "w1", plan_id: "p1", block_id: null, planting_id: "pl1", work_type: "harvest", seq: 1, plan_start: "2026-03-20", plan_end: "2026-03-31", note: "", cancelled_on: null, detail: {} }];
  data.workLogs = [
    {
      id: "l1", field_id: "f1", date: DAY, end_date: null, work_type: "spray", finishes: false, spec: {}, note: "", created_at: AT, inputs: [],
      targets: [{ id: "l1-t", log_id: "l1", planting_id: "pl1", bed_id: "bed1", block_id: "b1", work_id: null, label: "A 畝1 試験菜", crop_name: "試験菜", area_m2: 10, spray_l: null }],
    },
  ];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`document.querySelectorAll("#strip .strip-bed").length === 1`, "図に畝が出る");
  await page.setValue("#blockHead .view-date-input", DAY);
  await chooseBed("bed1");
  await page.click("#stripRemoveBtn");
  await page.waitFor(
    `document.querySelector("dialog.notice[open]")?.textContent.includes("表示日より後に畝に入る作付（試験菜。2026/3/20 から）があるので、この畝はなくせません。作付が畝に入る日は、工程作業（畝立て、定植、収穫など）の最初の実績の日、実績がなければ最初の計画の日です。")`,
    "後に畝に入る作付があるので、なくせない"
  );
  assert.deepEqual(page.errors, []);
});

test("選んだ畝の入れ替わる日を変える: 前へは古い計画を取りやめ、後ろへは新しい計画をずらせる。新しい側の記録より後へは動かせない", options, async () => {
  const DAY = "2026-03-10";
  const data = seed(1);
  data.fields[0].active_plan_id = "p1";
  // 畝 1 を DAY になくし、同じ場所に畝 2 が DAY にできる
  data.beds[0].removed_on = DAY;
  data.beds.push({ ...bed(2), shape: [[3, 2], [5, 2], [5, 18], [3, 18]], start_date: DAY });
  data.plantings = ["bed1", "bed2"].map((bedId, i) => ({ id: `pl${i + 1}`, plan_id: "p1", bed_id: bedId, seq: 1, crop_id: "c1", crop_name: "試験菜", note: "" }));
  const work = (id, planting, type, start, end) => ({ id, plan_id: "p1", block_id: null, planting_id: planting, work_type: type, seq: 1, plan_start: start, plan_end: end, note: "", cancelled_on: null, detail: {} });
  data.works = [work("w1", "pl1", "harvest", "2026-03-01", "2026-03-09"), work("w2", "pl2", "ridge", "2026-03-11", "2026-03-11")];
  // 新しい作付の工程作業の実績（3/12 の定植）。管理作業の実績なら、新しい畝ができる前でもぶつからない
  data.workLogs = [{
    id: "l1", field_id: "f1", date: "2026-03-12", end_date: null, work_type: "plant", finishes: false, spec: {}, note: "", created_at: AT, inputs: [],
    targets: [{ id: "l1-t", log_id: "l1", planting_id: "pl2", bed_id: "bed2", block_id: "b1", work_id: null, label: "A 畝2 試験菜", crop_name: "試験菜", area_m2: 10, spray_l: null }],
  }];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await page.setValue("#blockHead .view-date-input", "2026-03-05");
  await waitBeds("bed1");
  const changeTo = async (date) => {
    await chooseBed("bed1");
    await page.click("#stripHandoverBtn");
    await page.waitFor(`Boolean(document.querySelector('dialog.notice[open] input[name="date"]'))`, "日を選ぶ窓が開く");
    assert.equal(await page.run(`document.querySelector('dialog.notice[open] input[name="date"]').value`), (await page.saved()).beds.find((item) => item.id === ID.bed1).removed_on, "今の日が入っている");
    await page.setValue('dialog.notice[open] input[name="date"]', date);
    await page.click('dialog.notice[open] [data-action="ok"]');
  };
  const saved = async () => {
    const all = await page.saved();
    return [all.beds.map((item) => item.removed_on || item.start_date).join(), all.works.map((item) => `${item.plan_start}~${item.plan_end}${item.cancelled_on ? "x" : ""}`).join()];
  };

  // 前へ: 古い収穫の計画（〜3/9）は取りやめにする。新しい計画はそのまま
  await changeTo("2026-03-08");
  await page.waitFor(`document.querySelector("dialog.notice[open]")?.textContent.includes("工程作業の計画 1 件（収穫）は、取りやめにします")`, "取りやめる計画を知らせ、ずらすかを尋ねる");
  await page.click('dialog.notice[open] [data-action="keep"]');
  await page.waitSaved((data) => data.beds[0].removed_on === "2026-03-08", "保存する");
  assert.deepEqual(await saved(), ["2026-03-08,2026-03-08", "2026-03-01~2026-03-09x,2026-03-11~2026-03-11"]);
  await waitNoDialog();

  // 新しい作付の 3/12 の記録より後へは動かせない
  await changeTo("2026-03-13");
  await page.waitFor(`document.querySelector("dialog.notice[open]")?.textContent.includes("3/12 の記録があります")`, "新しい側の記録とぶつかる");
  await page.click('dialog.notice[open] [data-action="close"]');
  await page.waitFor(`!document.querySelector("dialog.notice[open]")`, "窓が閉じる");

  // 後ろへ: 新しい計画も 2 日ずらす。取りやめた古い計画は、取りやめのまま
  await changeTo("2026-03-10");
  await page.click('dialog.notice[open] [data-action="shift"]');
  await page.waitSaved((data) => data.beds[0].removed_on === "2026-03-10", "保存する");
  assert.deepEqual(await saved(), ["2026-03-10,2026-03-10", "2026-03-01~2026-03-09x,2026-03-13~2026-03-13"]);
  assert.deepEqual(page.errors, []);
});

test("区画の畝をすべて表示日でなくす: 図からすぐ消える", options, async () => {
  await openStrip(2);
  await page.click("#stripRemoveAllBtn");
  await page.click(CONFIRM);
  await waitBeds("");
  assert.deepEqual(page.errors, []);
});

test("品目を選んで右端に足す: 畝と作付と作業が保存される", options, async () => {
  await openStrip(2);
  await chooseCrop("#stripCrop");
  await page.setValue("#stripCount", "2");
  await page.click("#stripAddBtn");
  await page.waitSaved((data) => data.works.length > 0, "作付と作業の保存");
  await page.waitFor(`document.getElementById("saveStatus").textContent === "保存しました"`, "保存しましたと出る");
  const data = await page.saved();
  assert.equal(data.beds.length, 4);
  assert.deepEqual(data.plantings.map((planting) => planting.crop_name), ["試験菜", "試験菜"]);
  await page.waitFor(`document.querySelectorAll("#strip .strip-bed-label").length === 4`, "図に 4 本");
  assert.equal(await labels(), "1/2/3 試験菜/4 試験菜");
  assert.deepEqual(page.errors, []);
});

test("品目を選んで図の＋で足す: 畝と作付が保存される", options, async () => {
  await openStrip(2);
  await chooseCrop("#stripCrop");
  await page.click('.strip-insert[data-insert="1"]');
  await page.waitSaved((data) => data.plantings.length === 1, "作付の保存");
  const data = await page.saved();
  assert.equal(data.beds.length, 3);
  assert.equal(data.plantings[0].crop_name, "試験菜");
  // 足した畝は左から 2 本目だが、番号は区画の続きの 3（今ある畝の番号は変えない）
  assert.equal(await shownBeds(), `bed1,${data.beds.find((bed) => bed.seq === 3).id},bed2`);
  await page.waitFor(`document.querySelector("#strip").textContent.includes("3 試験菜")`, "足した畝は畝3");
  assert.deepEqual(page.errors, []);
});

test("右端に足す: 番号のいちばん大きい畝が途中にあっても、長さはいちばん右の畝に合わせる", options, async () => {
  // 左から畝1、畝3（短い。あとで足した）、畝2。番号は振り直さないので、畝3 は右端ではない
  const data = seed(0);
  data.beds = [
    { ...bed(1), shape: [[3, 2], [4, 2], [4, 18], [3, 18]] },
    { ...bed(3), shape: [[6, 2], [7, 2], [7, 10], [6, 10]] },
    { ...bed(2), shape: [[9, 2], [10, 2], [10, 18], [9, 18]] },
  ];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`document.querySelectorAll("#strip .strip-bed").length === 3`, "図に 3 本");
  await page.click("#stripAddBtn");
  await page.waitSaved((data) => data.beds.length === 4, "畝の保存");
  const added = (await page.saved()).beds.find((item) => item.seq === 4);
  const ys = added.shape.map((point) => point[1]);
  assert.deepEqual([Math.min(...ys), Math.max(...ys)], [2, 18], "畝2 と同じ長さと前後の位置");
  assert.ok(Math.min(...added.shape.map((point) => point[0])) > 10, "畝2 の右");
  assert.deepEqual(page.errors, []);
});

test("品目を決めずに足す: 畝だけが保存される", options, async () => {
  await openStrip(1);
  await page.click("#stripAddBtn");
  await page.waitFor(`document.querySelectorAll("#strip .strip-bed").length === 2`, "図に 2 本");
  await page.waitSaved((data) => data.beds.length === 2, "畝の保存");
  assert.equal((await page.saved()).plantings.length, 0);
  assert.deepEqual(page.errors, []);
});

// 作付のない畝の欄を押すと、窓の工程の計画がその畝で開き、そこで作付を足せる
test("畝に作付を追加する: 作付と作業が保存される", options, async () => {
  await openStrip(1);
  await page.click(`.strip-column-bed[data-open="${ID.bed1}"]`);
  await page.waitFor(`Boolean(document.querySelector('dialog.log-dialog[open] [data-pe="add-crop"]'))`, "窓の工程の計画");
  await chooseCrop('dialog.log-dialog[open] [data-pe="add-crop"]');
  await page.click('dialog.log-dialog[open] [data-pe-act="add-planting"]');
  await page.click('dialog.log-dialog[open] [data-act="save"]');
  await page.waitSaved((data) => data.works.length > 0, "作付と作業の保存");
  assert.equal((await page.saved()).plantings[0].crop_name, "試験菜");
  assert.deepEqual(page.errors, []);
});

test("株の並びと苗数: 定植の実績に株間と条数があれば、その値で描く", options, async () => {
  const data = seed(2);
  data.fields[0].active_plan_id = "p1";
  Object.assign(data.crops[0], { plant_gap_cm: 15, row_gap_cm: 15, row_count: 4 });
  data.plantings = [1, 2].map((seq) => ({ id: `pl${seq}`, plan_id: "p1", bed_id: `bed${seq}`, seq: 1, crop_id: "c1", crop_name: "試験菜" }));
  // 畝 1 だけ、株間 20 cm・条間 20 cm・3 条で植えた
  data.workLogs = [
    {
      id: "l1",
      field_id: "f1",
      date: "2026-01-02",
      end_date: null,
      work_type: "plant",
      finishes: true,
      spec: { plant_gap_cm: 20, row_gap_cm: 20, row_count: 3 },
      note: "",
      created_at: AT,
      targets: [{ id: "t1", log_id: "l1", planting_id: "pl1", bed_id: "bed1", block_id: "b1", work_id: null, label: "A 畝1 試験菜", crop_name: "試験菜", area_m2: 16, spray_l: null }],
      inputs: [],
    },
  ];
  await page.loadApp(data);
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`document.querySelectorAll("#strip .strip-bed").length === 2`, "図に畝が 2 本出る");
  const box = (id) =>
    page.run(`(() => {
      const box = document.querySelector('#strip .strip-bed[data-bed="${id}"]');
      return { plants: box.querySelectorAll(".strip-plant").length, spacing: box.querySelector(".strip-spacing")?.innerHTML };
    })()`);
  // 〇は条の数 × 2 株
  assert.deepEqual(await box(ID.bed1), { plants: 6, spacing: "条間20cm<br>株間20cm" });
  assert.deepEqual(await box(ID.bed2), { plants: 8, spacing: "条間15cm<br>株間15cm" });
  // 苗数: 16 m ÷ 0.2 m = 80 株 × 3 条、16 m ÷ 0.15 m = 106 株 × 4 条
  const numbers = await page.run(`[...document.querySelectorAll("#strip .strip-numbers")].map((line) => line.textContent).join("/")`);
  assert.equal(numbers, "苗 240/苗 424");
  assert.deepEqual(page.errors, []);
});

test("日程で開いていた畝を、次に開いたときも開く（URL に区画があるときも）", options, async () => {
  await openStrip(3);
  await chooseBed("bed2");
  const prefs = await page.run(`localStorage.getItem("field_plan_prefs")`);
  assert.equal(JSON.parse(prefs)[ID.f1].schedulePlace[ID.p1].target, ID.bed2);

  await page.loadApp(seed(3), { field_plan_current_field: ID.f1, field_plan_prefs: prefs });
  await page.click('.tab-btn[data-view="schedule"]');
  await page.waitFor(`document.querySelector('.strip-bed[data-bed="${ID.bed2}"]')?.classList.contains("is-selected")`, "前に開いていた bed2 を開く");

  // 再読み込み（URL は #schedule/block/b1）でも、畝に戻す
  await page.run(`location.reload()`);
  await page.waitFor(`document.querySelector('.strip-bed[data-bed="${ID.bed2}"]')?.classList.contains("is-selected")`, "再読み込みでも bed2 を開く");
  assert.equal(await page.run(`location.hash`), `#schedule/block/${ID.b1}`);
  assert.deepEqual(page.errors, []);
});
