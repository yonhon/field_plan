// 日程の計算（app/schedule.js）のテスト。実行: node --test "tests/*.test.mjs"
import { test } from "./test-api.mjs";
import assert from "node:assert/strict";
import {
  DEFAULT_WORK_TYPES as types,
  WORK_COLORS,
  MANAGEMENT_TYPES,
  dayWidth,
  ganttWindow,
  isManagement,
  workName,
  TEMPLATES,
  addDays,
  rebuildWorks,
  keepActualDates,
  arrangeAfterPreps,
  bedRange,
  dayRange,
  diffDays,
  dueWorks,
  isPlannable,
  typesForCrop,
  existsOn,
  harvestEnd,
  planProblems,
  plantingStartDefault,
  prepOverlaps,
  prepWorks,
  scheduleAnchored,
  scheduleBefore,
  scheduleForward,
  sequenceProblems,
  dateError,
  settleDates,
  workDays,
  worksRange,
} from "../app/schedule.js";

let nextId = 0;
const worksOf = (codes, owner = {}) =>
  codes.map((code, i) => ({ id: `w${(nextId += 1)}`, block_id: null, planting_id: null, ...owner, work_type: code, seq: i + 1, plan_start: null, plan_end: null }));
const byType = (works) => Object.fromEntries(works.map((work) => [work.work_type, work]));

test("日付の足し算と差", () => {
  assert.equal(addDays("2027-06-30", 1), "2027-07-01");
  assert.equal(addDays("2028-03-01", -1), "2028-02-29");
  assert.equal(diffDays("2027-04-01", "2027-07-10"), 100);
  assert.equal(workDays({ plan_start: "2027-07-10", plan_end: "2027-07-12" }), 3);
});

test("区画の作業を、畝立ての日から逆算する", () => {
  const works = scheduleBefore(worksOf(TEMPLATES.block.green.codes), types, "2027-07-06");
  const found = byType(works);
  // すき込みのあと 21 日あけて畝立て、緑肥の播種のあと 50 日あけて伐採
  assert.equal(diffDays(found.incorporate.plan_end, "2027-07-06") - 1, 21);
  assert.equal(diffDays(found.green_sow.plan_end, found.mow.plan_start) - 1, 50);
  assert.deepEqual(sequenceProblems(works, types), []);
});

test("区画のひな形ごとに、畝立ての日から逆算した最初の作業の日", () => {
  assert.deepEqual(Object.keys(TEMPLATES.block), ["green", "both", "plain"]);
  const firstDay = (key) => scheduleBefore(worksOf(TEMPLATES.block[key].codes), types, "2027-07-06")[0].plan_start;
  assert.ok(firstDay("green") >= "2027-04-01");
  assert.equal(firstDay("both"), "2027-03-20");
  // 緑肥も太陽熱消毒もしなければ、4 日で終わる
  assert.equal(firstDay("plain"), "2027-07-02");
});

test("定植・播種の日を決めて、前は逆算、後ろは順に並べる", () => {
  const source = worksOf(TEMPLATES.bed.mulch.codes);
  const works = scheduleAnchored(source, types, 2, "2027-07-10");
  assert.deepEqual(
    works.map((work) => `${work.work_type} ${work.plan_start} ${work.plan_end}`),
    [
      "ridge 2027-07-06 2027-07-07",
      "mulch 2027-07-08 2027-07-09",
      "plant 2027-07-10 2027-07-12",
      "harvest 2027-07-13 2027-08-11",
      "residue 2027-08-12 2027-08-12",
    ]
  );
  assert.deepEqual(sequenceProblems(works, types), []);
});

test("入れてある日数は、並べ直しても保つ", () => {
  const works = worksOf(["solar", "rotary"]);
  Object.assign(works[0], { plan_start: "2027-05-01", plan_end: "2027-05-21" }); // 21 日に縮めた
  const result = scheduleBefore(works, types, "2027-07-06");
  assert.equal(workDays(result[0]), 21);
  assert.match(sequenceProblems(result, types)[0].message, /太陽熱消毒は 28 日が目安です（いま 21 日）/);
});

test("並びの中の重なりと、間隔の不足を指摘する", () => {
  const works = worksOf(["green_sow", "mow", "rotary", "amend"]);
  Object.assign(works[0], { plan_start: "2027-04-01", plan_end: "2027-04-01" });
  Object.assign(works[1], { plan_start: "2027-05-01", plan_end: "2027-05-01" });
  // 前の作業（伐採、5/1）より前に始まるロータリー。1 日の作業どうしでも、前の日より前は重なり
  Object.assign(works[2], { plan_start: "2027-04-30", plan_end: "2027-04-30" });
  const found = sequenceProblems(works, types);
  assert.deepEqual(found.map((problem) => problem.index), [1, 2, 3]);
  assert.match(found[0].message, /緑肥の播種のあとは 50 日あけるのが目安です（いま 29 日）/);
  assert.match(found[1].message, /重なっている/);
  assert.match(found[2].message, /日付が入っていません/);
});

// 区画 1 つに畝 1 本。区画は緑肥のひな形、畝はマルチありの作付を 1 つ
function plan({ ridge = "2027-07-06", removed_on = null } = {}) {
  const block = { id: "b1", start_date: null, end_date: null };
  const bed = { id: "bed1", block_id: "b1", seq: 1, start_date: null, removed_on };
  const planting = { id: "p1", bed_id: "bed1", seq: 1, crop_name: "オクラ" };
  const works = [
    ...scheduleBefore(worksOf(TEMPLATES.block.green.codes, { block_id: "b1" }), types, "2027-07-06"),
    ...scheduleForward(worksOf(TEMPLATES.bed.mulch.codes, { planting_id: "p1" }), types, ridge),
  ];
  return { blocks: [block], beds: [bed], plantings: [planting], works, workTypes: types };
}

test("無理のないプランには、指摘がない", () => {
  assert.deepEqual(planProblems(plan()), []);
});

test("管理作業の計画は、ほかの作業と重なっても指摘しない", () => {
  const base = plan();
  const plant = base.works.find((work) => work.work_type === "plant");
  // 定植と同じ日の灌水、定植より前の防除、区画の作業と重なる除草
  const extra = [
    { id: "m1", planting_id: "p1", block_id: null, work_type: "water", seq: 90, plan_start: plant.plan_start, plan_end: plant.plan_end },
    { id: "m2", planting_id: "p1", block_id: null, work_type: "spray", seq: 91, plan_start: "2027-06-01", plan_end: "2027-06-01" },
    { id: "m3", planting_id: null, block_id: "b1", work_type: "weed", seq: 92, plan_start: "2027-05-01", plan_end: "2027-05-03" },
  ];
  assert.deepEqual(planProblems({ ...base, works: [...base.works, ...extra] }), []);
});

test("作業の名前に、株の手入れとその他の中身を添える", () => {
  assert.equal(workName("株の手入れ", { items: ["摘葉", "誘引"] }), "株の手入れ（摘葉・誘引）");
  assert.equal(workName("株の手入れ", { items: ["中耕", "土寄せ"] }), "株の手入れ（中耕・土寄せ）");
  assert.equal(workName("その他", { items: ["発芽確認"] }), "その他（発芽確認）");
  assert.equal(workName("その他", { items: ["その他"], other: "支柱の撤去" }), "その他（支柱の撤去）");
  assert.equal(workName("防除", {}), "防除");
  assert.equal(workName("防除", undefined), "防除");
  assert.deepEqual(MANAGEMENT_TYPES.map(isManagement), MANAGEMENT_TYPES.map(() => true));
  assert.equal(isManagement("plant"), false);
});

test("区画に入れた収穫は、畝立ての前の作業と見ず、その日に畝にある作付の収穫として見る", () => {
  const data = plan();
  // p1 の収穫（7/x〜8/11）を、区画の作業に移す
  data.works = data.works.map((work) => (work.planting_id === "p1" && work.work_type === "harvest" ? { ...work, planting_id: null, block_id: "b1", seq: 99 } : work));
  // 区画の最後の作業は、収穫ではなく、すき込み（6/14）のまま。畝立て（7/6）を「区画の作業が終わる前」とは言わない
  assert.deepEqual(planProblems(data), []);
  // 次の作付は、区画の収穫の終わり（8/11）を、前の作付の収穫完了予定日として見る
  data.plantings.push({ id: "p2", bed_id: "bed1", seq: 2, crop_name: "リーフレタス" });
  data.works.push(...scheduleForward(worksOf(TEMPLATES.bed.bare.codes, { planting_id: "p2" }), types, "2027-08-05"));
  const overlap = planProblems(data);
  assert.equal(overlap.length, 1);
  assert.match(overlap[0].message, /前の作付の収穫完了予定日（8\/11）より前に始まっています/);
  // 次の作付が始まったあとの区画の収穫は、前の作付のものとは見ない（前の作付の収穫完了予定日は決まらない）
  data.works = data.works.map((work) => (work.block_id === "b1" && work.work_type === "harvest" ? { ...work, plan_start: "2027-09-20", plan_end: "2027-09-21" } : work));
  assert.match(planProblems(data).find((problem) => problem.planting_id === "p2").message, /前の作付の収穫完了予定日が決まっていません/);
});

test("区画に入れた収穫を、どの作付の収穫として見るか: その作付が始まった日から、次の作付が始まる前の日までに始まるもの", () => {
  const w = (id, owner, type, start, end, seq = 1) => ({ id, block_id: null, planting_id: null, ...owner, work_type: type, seq, plan_start: start, plan_end: end });
  const B = { block_id: "b1" };
  const P = (id) => ({ planting_id: id });
  // 同じ畝に 3 つの作付（並びは逆に入れる）。どれも定植だけを持ち、収穫は区画に入れる
  const base = {
    blocks: [{ id: "b1", start_date: null, end_date: null }],
    beds: [{ id: "bed1", block_id: "b1", seq: 1, start_date: null, removed_on: null }],
    plantings: [{ id: "p3", bed_id: "bed1", seq: 3 }, { id: "p2", bed_id: "bed1", seq: 2 }, { id: "p1", bed_id: "bed1", seq: 1 }],
    workTypes: types,
  };
  const run = (works) => planProblems({ ...base, works }).map((problem) => `${problem.planting_id || problem.block_id}: ${problem.message}`);
  const own = [w("a1", P("p1"), "plant", "2027-03-01", "2027-03-01"), w("a2", P("p2"), "plant", "2027-04-10", "2027-04-10"), w("a3", P("p3"), "plant", "2027-05-10", "2027-05-10")];
  const h1 = w("h1", B, "harvest", "2027-03-20", "2027-04-09", 9);
  // 3/20 の収穫は p1、4/20 の収穫は p2 のもの。どちらも次の作付が始まる前に終わる
  assert.deepEqual(run([...own, h1, w("h2", B, "harvest", "2027-04-20", "2027-05-09", 9)]), []);
  // p1 に収穫がなく、p2 の収穫が p3 の始まりより後まで続く
  assert.deepEqual(run([...own, w("h2", B, "harvest", "2027-04-20", "2027-05-12", 9)]), [
    "p2: 前の作付の収穫完了予定日が決まっていません。",
    "p3: 前の作付の収穫完了予定日（5/12）より前に始まっています。",
  ]);
  // p2 が始まる日（4/10）に始まる収穫は、p1 ではなく p2 のもの
  assert.deepEqual(run([...own, w("h3", B, "harvest", "2027-04-10", "2027-04-12", 9)]), ["p2: 前の作付の収穫完了予定日が決まっていません。"]);
  // 区画に入れた収穫のほかの畝の作業（残渣処理）は、作付の作業として見ない。日付のない収穫と、終了日だけの収穫も見ない
  const early = [own[0], own[1], w("a3", P("p3"), "plant", "2027-05-01", "2027-05-01")];
  assert.deepEqual(
    run([...early, h1, w("h2", B, "harvest", "2027-04-20", "2027-04-25", 9), w("r1", B, "residue", "2027-04-28", "2027-05-03", 10), w("hn", B, "harvest", null, null, 11), w("he", B, "harvest", null, "2027-04-26", 12)]),
    ["b1: 開始日を入れてください。", "b1: 日付の入っていない作業が 1 件あります。"]
  );
  // 作付の作業に開始日がなくても、前の作付の終わりを求められる
  assert.deepEqual(run([...own, h1, w("h2", B, "harvest", "2027-04-20", "2027-05-09", 9), w("x1", P("p1"), "ridge", null, "2027-02-27", 0)]), ["p1: 開始日を入れてください。"]);
  // 開始日だけの作業は、保存すると 1 日の作業になるので、その日の作業として見る（#17）
  assert.deepEqual(run([...own, h1, w("h2", B, "harvest", "2027-04-20", "2027-05-09", 9), w("x1", P("p1"), "ridge", "2027-02-27", null, 0)]), []);
  // 畝立ての前の区画の作業のうち、いちばん遅く終わるもの（並びの順ではなく日付）のあとをあける。日付のない作業と、種類の分からない作業も扱える
  assert.deepEqual(
    run([
      ...own,
      h1,
      w("h2", B, "harvest", "2027-04-20", "2027-05-09", 9),
      w("k1", B, "incorporate", "2027-02-25", "2027-02-25", 1),
      w("k2", B, "subsoil", "2027-02-20", "2027-02-20", 2),
      w("k3", B, "rotary", null, null, 3),
      w("k4", B, "custom", "2027-02-01", "2027-02-01", 4),
      w("k5", B, "rotary", "2027-02-10", null, 5), // 開始日だけなので、2/10 の 1 日の作業として見る
    ]),
    [
      "b1: 前の作業（すき込み（ロータリー））と重なっているか、順番が逆です。",
      "b1: 前の作業（心土破砕）と重なっているか、順番が逆です。",
      "b1: 日付の入っていない作業が 1 件あります。",
      "p1: 区画のすき込み（ロータリー）のあとは 21 日あけるのが目安です（いま 3 日）。",
    ]
  );
  // 作付が始まる前に始まる区画の収穫は、その作付のものではない（p1 は 3/1 から）
  assert.deepEqual(run([...own, w("h0", B, "harvest", "2027-02-20", "2027-02-25", 9)]), [
    "p2: 前の作付の収穫完了予定日が決まっていません。",
    "p3: 前の作付の収穫完了予定日が決まっていません。",
  ]);
  // 前の作付の収穫完了の日に始めてよいかは、いちばん遅く終わる収穫（作付自身の 3/30 の 1 日）で見る。区画の収穫（3/20〜3/25）ではない
  const p2Ridge = w("a2", P("p2"), "ridge", "2027-03-30", "2027-03-31");
  assert.deepEqual(run([own[0], w("o1", P("p1"), "harvest", "2027-03-30", "2027-03-30", 2), w("h4", B, "harvest", "2027-03-20", "2027-03-25", 9), p2Ridge]), []);
  // 前の作付の作業が終わる日に始めてよいかは、作付自身のいちばん遅い作業（4/5 の 1 日の残渣処理）で見る。区画の残渣処理（4/4〜4/5）は見ない
  const p1Own = [own[0], w("o1", P("p1"), "harvest", "2027-03-20", "2027-03-25", 2), w("o2", P("p1"), "residue", "2027-04-05", "2027-04-05", 3)];
  assert.deepEqual(run([...p1Own, w("r2", B, "residue", "2027-04-04", "2027-04-05", 10), w("a2", P("p2"), "ridge", "2027-04-05", "2027-04-06")]), []);
  // 作付の収穫に終わりの日がなくても（3/22 の 1 日の作業として見る）、区画の収穫と合わせて扱える
  assert.deepEqual(run([own[0], w("o3", P("p1"), "harvest", "2027-03-22", null, 2), w("h5", B, "harvest", "2027-03-20", "2027-03-25", 9), own[1]]), []);
});

test("区画の作業と、畝の最初の作業のつながり", () => {
  // すき込みは 6/14。21 日あけるので、畝立ては 7/6 から
  const early = planProblems(plan({ ridge: "2027-06-25" }));
  assert.equal(early.length, 1);
  assert.equal(early[0].planting_id, "p1");
  assert.match(early[0].message, /区画のすき込み（ロータリー）のあとは 21 日あけるのが目安です（いま 10 日）/);
  const overlapping = planProblems(plan({ ridge: "2027-06-10" }));
  // 重なる準備はまとめて 1 行。重なっているときは、あける日数の指摘は出さない
  assert.deepEqual(overlapping.map((problem) => problem.message), ["区画の作業（緑肥の伐採（モア） 6/12、堆肥・石灰・基肥 6/13、すき込み（ロータリー） 6/14）と重なっています。"]);
});

test("区画の準備は、作付と作付の合間に入れてよい。重なれば指摘し、準備のあとの作付は、あける日数を見る", () => {
  const data = plan(); // 作付 p1 は 7/6 から 8/12（残渣処理）まで
  const p1 = data.works.filter((work) => work.planting_id === "p1");
  const p1End = worksRange(p1).end;
  // 作付 p1 のあとに太陽熱消毒（用意 2 日、消毒 28 日）、そのあとに作付 p2
  const solar = scheduleForward(worksOf(["solar_prep", "solar"], { block_id: "b1" }), types, addDays(p1End, 1)).map((work, i) => ({ ...work, seq: 10 + i }));
  data.works.push(...solar);
  data.plantings.push({ id: "p2", bed_id: "bed1", seq: 2, crop_name: "葉物" });
  const second = (start) => scheduleForward(worksOf(TEMPLATES.bed.bare.codes, { planting_id: "p2" }), types, start);
  const run = (works) => planProblems({ ...data, works: [...data.works, ...works] }).map((problem) => `${problem.planting_id}: ${problem.message}`);
  const solarEnd = solar[1].plan_end;
  assert.deepEqual(run(second(addDays(solarEnd, 1))), []);
  // 消毒の途中に始めると、p2 は消毒と重なる。p1 は消毒より前に終わっているので、指摘しない
  assert.deepEqual(run(second(addDays(solarEnd, -3))), [`p2: 区画の作業（太陽熱消毒 ${dayRange(solar[1])}）と重なっています。`]);
  // 消毒が作付 p1 の途中に入ると、p1 の指摘になる
  const early = solar.map((work) => ({ ...work, plan_start: addDays(work.plan_start, -10), plan_end: addDays(work.plan_end, -10) }));
  const moved = planProblems({ ...data, works: [...data.works.filter((work) => !work.block_id || work.seq < 10), ...early, ...second(addDays(solarEnd, 1))] });
  assert.deepEqual(moved.map((problem) => problem.planting_id), ["p1"]);
  // 準備のあとにあける日数は、前の作付が終わったあとの準備で見る（すき込みのあと 21 日。前の作付 p1 の前のすき込みは見ない）
  const incorporate = { id: "inc2", block_id: "b1", planting_id: null, work_type: "incorporate", seq: 20, plan_start: addDays(p1End, 2), plan_end: addDays(p1End, 2) };
  const after = planProblems({ ...data, works: [...data.works.filter((work) => !work.block_id || work.seq < 10), incorporate, ...second(addDays(p1End, 13))] });
  assert.deepEqual(after.map((problem) => `${problem.planting_id}: ${problem.message}`), ["p2: 区画のすき込み（ロータリー）のあとは 21 日あけるのが目安です（いま 10 日）。"]);
});

test("作付どうしの重なりと、収穫完了予定日が未定の作付", () => {
  const data = plan();
  const first = data.works.filter((work) => work.planting_id === "p1");
  const end = harvestEnd(first); // 2027-08-11
  assert.equal(end, "2027-08-11");
  data.plantings.push({ id: "p2", bed_id: "bed1", seq: 2, crop_name: "リーフレタス" });
  const second = scheduleForward(worksOf(TEMPLATES.bed.bare.codes, { planting_id: "p2" }), types, "2027-08-05");
  data.works.push(...second);
  const overlap = planProblems(data);
  assert.equal(overlap.length, 1);
  assert.equal(overlap[0].planting_id, "p2");
  assert.equal(overlap[0].work_id, second[0].id);
  assert.match(overlap[0].message, /前の作付の収穫完了予定日（8\/11）より前に始まっています/);

  const restart = (date) => {
    data.works = data.works.filter((work) => work.planting_id !== "p2");
    data.works.push(...scheduleForward(worksOf(TEMPLATES.bed.bare.codes, { planting_id: "p2" }), types, date));
    return planProblems(data);
  };
  // 収穫完了の日に、2 日かかる畝立てを始めるのは、収穫と重なる
  assert.match(restart(end)[0].message, /前の作付の収穫完了予定日（8\/11）より前に始まっています/);
  // 残渣処理（1 日、8/12）の日に、次の作付の畝立てを始めてもよい（1 日の作業は同じ日に重ねられる）
  assert.deepEqual(restart(addDays(end, 1)), []);
  // 残渣処理より前（収穫完了の翌日に残渣処理が来る前）に始まるのは、前の作付の作業と重なる
  data.works = data.works.map((work) => (work.planting_id === "p1" && work.work_type === "residue" ? { ...work, plan_start: "2027-08-13", plan_end: "2027-08-13" } : work));
  assert.match(restart(addDays(end, 1))[0].message, /前の作付の作業が終わる日（8\/13）より前に始まっています/);
  data.works = data.works.map((work) => (work.planting_id === "p1" && work.work_type === "residue" ? { ...work, plan_start: "2027-08-12", plan_end: "2027-08-12" } : work));

  // 前の作付から収穫を外すと、収穫完了予定日が決まらない
  data.works = data.works.filter((work) => !(work.planting_id === "p1" && work.work_type === "harvest"));
  assert.match(planProblems(data)[0].message, /前の作付の収穫完了予定日が決まっていません/);
});

test("日付のない作業は、件数だけを指摘する", () => {
  const data = plan();
  data.works.filter((work) => work.planting_id === "p1").slice(2).forEach((work) => Object.assign(work, { plan_start: null, plan_end: null }));
  const found = planProblems(data);
  assert.equal(found.length, 1);
  assert.equal(found[0].work_id, null);
  assert.match(found[0].message, /日付の入っていない作業が 3 件あります/);
});

test("畝をなくす日より後の作業", () => {
  const found = planProblems(plan({ removed_on: "2027-08-01" }));
  assert.equal(found.length, 1);
  assert.equal(found[0].work_id, null);
  assert.match(found[0].message, /畝をなくす日（8\/1）より後に作業があります/);
});

test("今週の作業。なければ次の作業", () => {
  const works = scheduleBefore(worksOf(["subsoil", "rotary", "solar_prep", "solar", "amend", "rotary"]), types, "2027-07-06");
  const first = works[0].plan_start;
  assert.deepEqual(dueWorks(works, first).due.map((work) => work.work_type).slice(0, 2), ["subsoil", "rotary"]);
  // 太陽熱消毒の途中の週は、消毒だけが出る
  assert.deepEqual(dueWorks(works, addDays(works[3].plan_start, 5)).due.map((work) => work.work_type), ["solar"]);
  const before = dueWorks(works, "2027-01-01");
  assert.deepEqual(before.due, []);
  assert.deepEqual(before.upcoming.map((work) => work.work_type), ["subsoil"]);
  assert.deepEqual(dueWorks(works, "2028-01-01"), { due: [], upcoming: [] });
});

test("作付の期間と収穫完了予定日", () => {
  const works = scheduleForward(worksOf(TEMPLATES.bed.mulch.codes), types, "2027-07-06");
  // 期間は残渣処理まで。収穫完了予定日は、収穫の終了日
  assert.deepEqual(worksRange(works), { start: "2027-07-06", end: "2027-08-12" });
  assert.equal(harvestEnd(works), "2027-08-11");
  assert.equal(harvestEnd(works.slice(0, 3)), null);
  assert.equal(works.at(-1).work_type, "residue");
  assert.equal(worksRange(worksOf(["ridge"])), null);
});

test("区画や畝がその日にあるか", () => {
  assert.equal(existsOn(null, null, "2027-05-01"), true);
  assert.equal(existsOn("2027-06-01", null, "2027-05-31"), false);
  assert.equal(existsOn("2027-06-01", null, "2027-06-01"), true);
  // なくなる日には、もうない
  assert.equal(existsOn(null, "2027-11-01", "2027-10-31"), true);
  assert.equal(existsOn(null, "2027-11-01", "2027-11-01"), false);
});

test("かかる日数が 1 日の作業は、前後の作業と同じ日に重ねてよい", () => {
  const work = (code, start, end) => ({ id: code, work_type: code, plan_start: start, plan_end: end });
  // 畝立てとマルチ張りを同じ日に（どちらも 1 日）
  assert.deepEqual(sequenceProblems([work("ridge", "2027-06-01", "2027-06-01"), work("mulch", "2027-06-01", "2027-06-01")], types), []);
  // 2 日かかる畝立ての最後の日に、1 日のマルチ張り
  assert.deepEqual(sequenceProblems([work("ridge", "2027-06-01", "2027-06-02"), work("mulch", "2027-06-02", "2027-06-02")], types), []);
  // どちらも 2 日以上なら重なり
  assert.equal(sequenceProblems([work("ridge", "2027-06-01", "2027-06-02"), work("mulch", "2027-06-02", "2027-06-03")], types).length, 1);
  // 同じ日でも、前の日より前に始まるのは重なり
  assert.equal(sequenceProblems([work("ridge", "2027-06-02", "2027-06-02"), work("mulch", "2027-06-01", "2027-06-01")], types).length, 1);
  // あとに空ける日数がある作業（すき込みのあとの 21 日）は、1 日でも同じ日に重ねない
  const incorporate = sequenceProblems([work("incorporate", "2027-06-01", "2027-06-01"), work("ridge", "2027-06-01", "2027-06-01")], types);
  assert.equal(incorporate.length, 1);
});

test("工程表の表示期間と、1 日の幅", () => {
  // 全体は作業のある範囲。3 か月と 1 か月は今日を中心に
  assert.deepEqual(ganttWindow("all", "2026-07-01", "2027-06-30", "2026-10-27"), { from: "2026-07-01", to: "2027-06-30" });
  assert.deepEqual(ganttWindow("3m", "2026-07-01", "2027-06-30", "2026-10-27"), { from: "2026-09-12", to: "2026-12-11" });
  assert.deepEqual(ganttWindow("1m", "2026-07-01", "2027-06-30", "2026-10-27"), { from: "2026-10-12", to: "2026-11-11" });
  // 期間が幅にちょうど収まる幅。狭すぎれば 5px（横に送る）、広すぎれば 60px
  assert.equal(dayWidth(910, 91), 10);
  assert.equal(dayWidth(1000, 365), 5);
  assert.equal(dayWidth(1000, 10), 60);
});

// 以下は、Mutation testing（stryker.config.json）で、テストが気づかなかった書き換えを確かめる

// 作業 1 つ。seq は並びの順（配列の順とは別）
const job = (id, code, start, end, owner = {}, seq = 1) => ({ id, block_id: null, planting_id: null, ...owner, work_type: code, seq, plan_start: start, plan_end: end });

test("作業の計画の日付の決まり: 開始日だけは 1 日の作業、終了日だけと前後が逆は保存しない（#17）", () => {
  assert.deepEqual(settleDates("2027-06-01", ""), { plan_start: "2027-06-01", plan_end: "2027-06-01" });
  assert.deepEqual(settleDates("2027-06-01", "2027-06-03"), { plan_start: "2027-06-01", plan_end: "2027-06-03" });
  assert.deepEqual(settleDates("", "2027-06-03"), { plan_start: null, plan_end: "2027-06-03" }, "終了日だけは補わない（dateError で止める）");
  assert.deepEqual(settleDates("", ""), { plan_start: null, plan_end: null });
  assert.equal(dateError(null, "2027-06-03"), "開始日を入れてください。");
  assert.equal(dateError("2027-06-03", "2027-06-02"), "終了日は、開始日より後の日にしてください。");
  assert.equal(dateError("2027-06-03", "2027-06-03"), null, "同じ日はよい");
  assert.equal(dateError("2027-06-03", "2027-06-04"), null);
  assert.equal(dateError("2027-06-03", null), null, "開始日だけは、保存するときに 1 日の作業にする");
  assert.equal(dateError(null, null), null, "両方空は、日付のない作業");
});

test("並びの指摘: 終了日が開始日より前、期間に意味がある作業の短すぎ、片方の日付だけ、名前のない種類", () => {
  assert.deepEqual(sequenceProblems([job("a", "ridge", "2027-06-03", "2027-06-01")], types), [{ index: 0, message: "終了日は、開始日より後の日にしてください。" }]);
  // 太陽熱消毒（目安 28 日）は、短いと言う。28 日ちょうどは言わない
  assert.deepEqual(sequenceProblems([job("a", "solar", "2027-06-01", "2027-06-20")], types), [{ index: 0, message: "太陽熱消毒は 28 日が目安です（いま 20 日）。" }]);
  assert.deepEqual(sequenceProblems([job("a", "solar", "2027-06-01", "2027-06-28")], types), []);
  // 目安がちょうど 7 日の作業から、期間に意味がある作業として見る
  const week = [{ code: "week", label: "七日の作業", default_days: 7, min_gap_days: 0 }];
  assert.deepEqual(sequenceProblems([job("a", "week", "2027-06-01", "2027-06-03")], week), [{ index: 0, message: "七日の作業は 7 日が目安です（いま 3 日）。" }]);
  // 収穫と、目安の短い作業（畝立て 2 日）は、短くても言わない
  assert.deepEqual(sequenceProblems([job("a", "harvest", "2027-06-01", "2027-06-05")], types), []);
  assert.deepEqual(sequenceProblems([job("a", "ridge", "2027-06-01", "2027-06-01")], types), []);
  // 開始日だけは 1 日の作業として見る（保存するとそうなる。#17）。終了日だけは、開始日を入れるよう言う。両方空は、日付がない
  assert.deepEqual(
    sequenceProblems([job("a", "ridge", "2027-06-01", null), job("b", "ridge", null, "2027-06-03"), job("c", "ridge", null, null)], types),
    [{ index: 1, message: "開始日を入れてください。" }, { index: 2, message: "日付が入っていません。" }]
  );
  // 種類の表にない作業は、コードで書く
  const custom = sequenceProblems([job("a", "custom", "2027-06-01", "2027-06-02"), job("b", "ridge", "2027-06-02", "2027-06-03")], types);
  assert.deepEqual(custom, [{ index: 1, message: "前の作業（custom）と重なっているか、順番が逆です。" }]);
});

test("プランの指摘: 区画が始まる日より前、なくなる日以降の作業。区画の日がなければ見ない", () => {
  const check = (block, works) =>
    planProblems({ blocks: [{ id: "b1", start_date: null, end_date: null, ...block }], beds: [], plantings: [], works, workTypes: types }).map((problem) => problem.message);
  const dates = { start_date: "2027-05-01", end_date: "2027-09-01" };
  assert.deepEqual(check(dates, [job("a", "rotary", "2027-05-01", "2027-05-01", { block_id: "b1" }), job("b", "amend", "2027-08-31", "2027-08-31", { block_id: "b1" }, 2)]), []);
  assert.deepEqual(check(dates, [job("a", "rotary", "2027-04-30", "2027-04-30", { block_id: "b1" })]), ["区画が始まる日（5/1）より前に作業があります。"]);
  assert.deepEqual(check(dates, [job("a", "rotary", "2027-09-01", "2027-09-01", { block_id: "b1" })]), ["区画がなくなる日（9/1）以降に作業があります。"]);
  assert.deepEqual(check(dates, []), []);
  assert.deepEqual(check({}, [job("a", "rotary", "2027-04-30", "2027-04-30", { block_id: "b1" })]), []);
});

// 区画 2 つに、畝 1 本ずつ、作付 1 つずつ。配列の順は、並びの順（seq）と逆にしてある
function twoBlocks(p1Start = "2027-05-03") {
  const p1 = scheduleForward([job("p1-ridge", "ridge", null, null, { planting_id: "p1" }, 1), job("p1-mulch", "mulch", null, null, { planting_id: "p1" }, 2)], types, p1Start);
  return {
    blocks: [{ id: "b1" }, { id: "b2" }],
    beds: [{ id: "bed1", block_id: "b1" }, { id: "bed2", block_id: "b2" }],
    plantings: [{ id: "p2", bed_id: "bed2", seq: 1 }, { id: "p1", bed_id: "bed1", seq: 1 }],
    works: [
      job("b1-amend", "amend", "2027-05-02", "2027-05-02", { block_id: "b1" }, 2),
      job("b1-rotary", "rotary", "2027-05-01", "2027-05-01", { block_id: "b1" }, 1),
      job("b2-rotary", "rotary", "2027-05-20", "2027-05-20", { block_id: "b2" }, 1),
      p1[1],
      p1[0],
      // 区画 2 のロータリー（5/20）と重なる
      job("p2-ridge", "ridge", "2027-05-19", "2027-05-21", { planting_id: "p2" }, 1),
    ],
    workTypes: types,
  };
}

test("プランの指摘は、区画ごと、畝ごと、作付ごとに、並びの順で見る", () => {
  assert.deepEqual(planProblems(twoBlocks()), [
    { block_id: null, planting_id: "p2", work_id: "p2-ridge", message: "区画の作業（ロータリー 5/20）と重なっています。" },
  ]);
  // 区画の最後の作業（1 日の堆肥・石灰・基肥、5/2）と同じ日に、畝立てを始めてよい
  assert.equal(planProblems(twoBlocks("2027-05-02")).length, 1);
});

test("プランの指摘: 畝ができる日より前、畝をなくす日より後の作業", () => {
  const withBed = (bed) => {
    const data = twoBlocks();
    data.beds[0] = { ...data.beds[0], ...bed };
    return planProblems(data).filter((problem) => problem.planting_id === "p1").map((problem) => problem.message);
  };
  // 作付 p1 は 5/3 から 5/6 まで
  assert.deepEqual(withBed({ start_date: "2027-05-03", removed_on: "2027-05-07" }), []);
  assert.deepEqual(withBed({ start_date: "2027-05-04" }), ["畝ができる日（5/4）より前に作業があります。"]);
  // なくす日は新しい区画へ引き継ぐ日なので、その日の作業までは古い畝の作業として認める
  assert.deepEqual(withBed({ removed_on: "2027-05-06" }), []);
  assert.deepEqual(withBed({ removed_on: "2027-05-05" }), ["畝をなくす日（5/5）より後に作業があります。"]);
});

test("プランの指摘: 畝幅が品目の設定と 1 cm 以上違う", () => {
  const withCrop = (crop) => {
    const data = twoBlocks();
    data.beds[0] = { ...data.beds[0], shape: [[0, 0], [10, 0], [10, 0.6], [0, 0.6]] };
    data.plantings[1] = { ...data.plantings[1], crop_id: "c1" };
    return planProblems({ ...data, crops: [{ id: "c0", bed_width_cm: 90 }, { id: "c1", ...crop }] })
      .filter((problem) => problem.planting_id === "p1")
      .map((problem) => problem.message);
  };
  assert.deepEqual(withCrop({ bed_width_cm: 60 }), []);
  assert.deepEqual(withCrop({ bed_width_cm: 60.5 }), []);
  assert.deepEqual(withCrop({ bed_width_cm: 61 }), ["畝幅が、品目の設定（61 cm）と違います（いま 60 cm）。"]);
  assert.deepEqual(withCrop({ bed_width_cm: 0 }), []);
  assert.deepEqual(withCrop({}), []);
});

test("プランの指摘: 日付のない作業の件数は、日付のある作業の指摘と別に数える", () => {
  const data = twoBlocks();
  data.works.push(
    job("p1-plant", "plant", null, null, { planting_id: "p1" }, 3),
    job("p1-harvest", "harvest", null, null, { planting_id: "p1" }, 4),
    // マルチ張り（5/5〜5/6）と重なる
    job("p1-residue", "residue", "2027-05-06", "2027-05-07", { planting_id: "p1" }, 5)
  );
  const mine = planProblems(data).filter((problem) => problem.planting_id === "p1").map((problem) => problem.message);
  assert.deepEqual(mine, ["前の作業（マルチ張り）と重なっているか、順番が逆です。", "日付の入っていない作業が 2 件あります。"]);
});

test("プランの指摘: 前の作付の最後の日に、次の作付を始めてよいのは、どちらかが 1 日の作業のとき", () => {
  const follow = (previous, next) =>
    planProblems({
      blocks: [{ id: "b1" }],
      beds: [{ id: "bed1", block_id: "b1" }],
      plantings: [{ id: "p1", bed_id: "bed1", seq: 1 }, { id: "p2", bed_id: "bed1", seq: 2 }],
      works: [...previous.map((work, i) => ({ ...work, planting_id: "p1", seq: i + 1 })), { ...next, planting_id: "p2" }],
      workTypes: types,
    }).map((problem) => problem.message);
  const harvest = job("h", "harvest", "2027-06-01", "2027-06-10");
  // 収穫（10 日）の最後の日に、1 日の定植
  assert.deepEqual(follow([harvest], job("n", "plant", "2027-06-10", "2027-06-10")), []);
  // 1 日の収穫の日に、2 日の畝立て
  assert.deepEqual(follow([job("h", "harvest", "2027-06-10", "2027-06-10")], job("n", "ridge", "2027-06-10", "2027-06-11")), []);
  // 収穫のあとの 2 日の残渣処理の最後の日に、2 日の畝立て
  const residue = job("r", "residue", "2027-06-12", "2027-06-13");
  assert.deepEqual(follow([harvest, residue], job("n", "ridge", "2027-06-13", "2027-06-14")), ["前の作付の作業が終わる日（6/13）より前に始まっています。"]);
  assert.deepEqual(follow([harvest, residue], job("n", "ridge", "2027-06-14", "2027-06-15")), []);
});

test("作業の期間、収穫完了予定日、日数: 片方の日付しかない作業は数えない。並びの順によらない", () => {
  const works = [job("b", "harvest", "2027-07-05", "2027-07-20"), job("a", "harvest", "2027-07-01", "2027-07-10"), job("c", "residue", "2027-07-21", null)];
  assert.deepEqual(worksRange(works), { start: "2027-07-01", end: "2027-07-20" });
  assert.equal(harvestEnd([works[1], works[0]]), "2027-07-20");
  assert.equal(harvestEnd(works), "2027-07-20");
  assert.equal(workDays(works[2]), null);
  assert.equal(workDays(job("d", "ridge", null, "2027-07-01")), null);
});

test("並べるときの日数: 日付が逆さまの作業は、目安の日数にする。表にない種類は 1 日", () => {
  const placed = scheduleForward([job("a", "ridge", "2027-06-05", "2027-06-04"), job("b", "custom", null, null, {}, 2)], types, "2027-07-01");
  assert.deepEqual(
    placed.map((work) => [work.plan_start, work.plan_end]),
    [
      ["2027-07-01", "2027-07-02"],
      ["2027-07-03", "2027-07-03"],
    ]
  );
  assert.equal(isPlannable({ code: "spray", plannable: false }), false);
  assert.equal(isPlannable({ code: "ridge" }), true);
});

test("品目に合わせた作業の目安: 定植・播種のあとの日数と、収穫の日数", () => {
  const of = (list, code) => list.find((type) => type.code === code);
  assert.equal(typesForCrop(types, null), types);
  // 定植・播種から収穫開始まで 40 日。定植に 5 日かけるなら、あとに 35 日あける
  const planted = typesForCrop(types, { grow_days: 40, harvest_days: 20 }, [job("p", "plant", "2027-06-01", "2027-06-05")]);
  assert.equal(of(planted, "plant").min_gap_days, 35);
  assert.equal(of(planted, "harvest").default_days, 20);
  // 定植の日がない、または日付が逆さまなら、定植の目安（3 日）で決める
  assert.equal(of(typesForCrop(types, { grow_days: 40 }), "plant").min_gap_days, 37);
  assert.equal(of(typesForCrop(types, { grow_days: 40 }, [job("p", "plant", "2027-06-05", "2027-06-01")]), "plant").min_gap_days, 37);
  // 日数の決まりがなければ、そのまま
  const plain = typesForCrop(types, { grow_days: null }, []);
  assert.equal(of(plain, "plant").min_gap_days, 0);
  assert.equal(of(plain, "harvest").default_days, 30);
  assert.equal(of(typesForCrop(types, { grow_days: 2 }), "plant").min_gap_days, 0);
});

test("今週の作業の境目: 7 日目に始まる作業は入り、8 日目は入らない。今日終わる作業も入る", () => {
  const works = [
    job("c", "ridge", "2027-07-08", "2027-07-08"),
    job("b", "ridge", "2027-07-07", "2027-07-07"),
    job("e", "ridge", "2027-06-25", "2027-07-01"),
    job("d", "ridge", null, null),
    job("a", "ridge", "2027-07-01", "2027-07-01"),
  ];
  assert.deepEqual(dueWorks(works, "2027-07-01").due.map((work) => work.id), ["e", "a", "b"]);
  assert.deepEqual(dueWorks(works, "2027-07-02", 1).due.map((work) => work.id), []);
  // 次の作業は、同じ日に始まる作業をまとめて返す
  const next = dueWorks([...works, job("f", "mulch", "2027-06-25", "2027-06-26")], "2027-06-01");
  assert.deepEqual(next.upcoming.map((work) => work.id), ["e", "f"]);
});

test("区画の準備の作業: 畝立ての前の種類で、日付のある区画の作業だけ。区画の収穫、管理作業、ほかの区画、作付の作業は入れない", () => {
  const w = (id, code, owner, start = "2027-05-01") => ({ id, block_id: null, planting_id: null, ...owner, work_type: code, seq: 1, plan_start: start, plan_end: start });
  const works = [
    w("solar", "solar", { block_id: "b1" }),
    w("harvest", "harvest", { block_id: "b1" }),
    w("water", "water", { block_id: "b1" }),
    w("other-block", "rotary", { block_id: "b2" }),
    w("planting", "rotary", { planting_id: "p1" }),
    w("undated", "rotary", { block_id: "b1" }, null),
    { ...w("both", "rotary", { block_id: "b1" }), planting_id: "p1" },
  ];
  assert.deepEqual(prepWorks(works, "b1", types).map((work) => work.id), ["solar"]);
  // 種類の表にない作業は、準備として扱う（scope が bed でない）
  assert.deepEqual(prepWorks([w("custom", "custom_prep", { block_id: "b1" })], "b1", types).map((work) => work.id), ["custom"]);
});

test("準備との重なり: 期間が重なれば重なる。1 日の作業が同じ日に接するのは重ならない", () => {
  const w = (id, code, start, end) => ({ id, block_id: null, planting_id: null, work_type: code, seq: 1, plan_start: start, plan_end: end });
  const own = [w("ridge", "ridge", "2027-05-10", "2027-05-11"), w("plant", "plant", "2027-05-12", "2027-05-14"), w("undated", "harvest", null, null)];
  const hits = (prep) => prepOverlaps([prep], own, types).map((work) => work.id);
  assert.deepEqual(hits(w("a", "rotary", "2027-05-09", "2027-05-09")), []); // 前の日に終わる
  assert.deepEqual(hits(w("b", "rotary", "2027-05-10", "2027-05-10")), []); // 1 日の準備が、始まる日に接する
  assert.deepEqual(hits(w("c", "solar", "2027-05-01", "2027-05-10")), ["c"]); // 1 日でない準備と、1 日でない畝立てが同じ日にかかる
  assert.deepEqual(hits(w("d", "rotary", "2027-05-12", "2027-05-12")), ["d"]); // 途中
  assert.deepEqual(hits(w("e", "rotary", "2027-05-14", "2027-05-14")), []); // 1 日の準備が、終わる日に接する
  assert.deepEqual(hits(w("f", "solar", "2027-05-14", "2027-05-20")), ["f"]); // 1 日でない準備が、1 日でない定植・播種の終わる日に重なる
  assert.deepEqual(hits(w("g", "rotary", "2027-05-15", "2027-05-15")), []); // 次の日
  // 準備のあとにあける日数があれば、同じ日には接しない
  assert.deepEqual(hits(w("h", "incorporate", "2027-05-10", "2027-05-10")), ["h"]);
  assert.deepEqual(prepOverlaps([w("i", "rotary", "2027-05-12", "2027-05-12")], [w("x", "ridge", null, null)], types), []);
});

test("準備と重ならないように並べる: 重なる準備のいちばん遅い終わりと、あける日数のあとから。重ならなくなるまで繰り返す", () => {
  const prep = (id, code, start, end) => ({ id, block_id: "b1", planting_id: null, work_type: code, seq: 1, plan_start: start, plan_end: end });
  const arrange = (start) => scheduleForward(worksOf(["ridge", "plant"], { planting_id: "p1" }), types, start); // 畝立て 2 日、定植・播種 3 日
  const first = (works) => works[0].plan_start;
  // 重ならなければ、そのまま
  assert.equal(first(arrangeAfterPreps([prep("a", "solar", "2027-06-01", "2027-06-28")], types, arrange, "2027-05-01")), "2027-05-01");
  // 太陽熱消毒（〜6/28）と重なれば、その次の日から
  assert.equal(first(arrangeAfterPreps([prep("a", "solar", "2027-05-03", "2027-05-30")], types, arrange, "2027-05-01")), "2027-05-31");
  // すき込み（あける日数 21 日）のあとなら、22 日目から。並べ直した先でまた重なれば、さらに後へ
  const chain = [prep("a", "incorporate", "2027-05-02", "2027-05-02"), prep("b", "solar", "2027-05-24", "2027-06-20")];
  assert.equal(first(arrangeAfterPreps(chain, types, arrange, "2027-05-01")), "2027-06-21");
  assert.equal(first(arrangeAfterPreps([], types, arrange, "2027-05-01")), "2027-05-01");
});

test("新しい作付を並べ始める日の初期値: 表示日と、畝ができる日の遅いほう", () => {
  assert.equal(plantingStartDefault("2026-12-07", { start_date: null }), "2026-12-07");
  assert.equal(plantingStartDefault("2026-12-07", { start_date: "2026-12-04" }), "2026-12-07");
  assert.equal(plantingStartDefault("2026-12-07", { start_date: "2026-12-10" }), "2026-12-10");
  assert.equal(plantingStartDefault("2026-12-07", null), "2026-12-07");
  assert.equal(dayRange({ plan_start: "2027-05-01", plan_end: "2027-05-01" }), "5/1");
  assert.equal(dayRange({ plan_start: "2027-05-01", plan_end: "2027-05-03" }), "5/1〜5/3");
});

test("準備との重なり: いちばん早く始まる作業と、いちばん遅く終わる作業で、同じ日に接するかを見る（並びの順によらない）", () => {
  const w = (id, code, start, end) => ({ id, block_id: null, planting_id: null, work_type: code, seq: 1, plan_start: start, plan_end: end });
  // 並びの先頭は、途中の 1 日でない定植・播種
  const own = [w("plant", "plant", "2027-05-11", "2027-05-19"), w("residue", "residue", "2027-05-20", "2027-05-20"), w("ridge", "ridge", "2027-05-10", "2027-05-10")];
  // 1 日でない準備が、1 日の畝立ての日に終わる。1 日の残渣処理の日に始まる
  assert.deepEqual(prepOverlaps([w("a", "solar", "2027-05-01", "2027-05-10")], own, types), []);
  assert.deepEqual(prepOverlaps([w("b", "solar", "2027-05-20", "2027-06-16")], own, types), []);
});

test("準備のあとにあける日数: その作付の前の準備で見る。前の作付の最後の日に始めた準備は次の作付のもの。重なりの指摘は、いちばん早く始まる作業に付ける", () => {
  const w = (id, owner, code, start, end, seq = 1) => ({ id, block_id: null, planting_id: null, ...owner, work_type: code, seq, plan_start: start, plan_end: end });
  const B = { block_id: "b1" };
  const base = {
    blocks: [{ id: "b1", start_date: null, end_date: null }],
    beds: [{ id: "bed1", block_id: "b1", seq: 1, start_date: null, removed_on: null }],
    plantings: [{ id: "p1", bed_id: "bed1", seq: 1 }, { id: "p2", bed_id: "bed1", seq: 2 }],
    workTypes: types,
  };
  // 作付の指摘だけを見る（区画の作業どうしの間隔は、区画の行に出る）
  const run = (works) => planProblems({ ...base, works }).filter((problem) => problem.planting_id).map((problem) => `${problem.planting_id}: ${problem.message}`);
  const p1 = [
    w("p1a", { planting_id: "p1" }, "ridge", "2027-05-01", "2027-05-01"),
    w("p1h", { planting_id: "p1" }, "harvest", "2027-05-02", "2027-05-09", 2),
    w("p1b", { planting_id: "p1" }, "residue", "2027-05-10", "2027-05-10", 3),
  ];
  const p2 = (start) => [w("p2a", { planting_id: "p2" }, "ridge", start, start)];
  const gap21 = (n) => `p2: 区画のすき込み（ロータリー）のあとは 21 日あけるのが目安です（いま ${n} 日）。`;
  // すき込みの次の日に始めると、あけた日は 0 日
  assert.deepEqual(run([...p1, w("inc", B, "incorporate", "2027-05-12", "2027-05-12"), ...p2("2027-05-13")]), [gap21(0)]);
  // 前の作付の最後の日（5/10）に始めたすき込みは、次の作付 p2 のための準備
  assert.deepEqual(run([...p1, w("inc", B, "incorporate", "2027-05-10", "2027-05-10"), ...p2("2027-05-15")]), [gap21(4)]);
  // 作付 p2 より後の準備（太陽熱消毒）があっても、p2 の前の準備で見る
  assert.deepEqual(run([...p1, w("inc", B, "incorporate", "2027-05-12", "2027-05-12"), w("solar", B, "solar", "2027-06-10", "2027-07-07", 2), ...p2("2027-05-15")]), [gap21(2)]);
  // 1 日の準備が、作付の始まる日に接していれば、その準備で見る（その前のすき込みは見ない）
  assert.deepEqual(run([...p1, w("inc", B, "incorporate", "2027-05-11", "2027-05-11"), w("rot", B, "rotary", "2027-05-20", "2027-05-20", 2), ...p2("2027-05-20")]), []);
  // 前の作付より前のすき込みは、次の作付 p2 では見ない（p1 では見る）
  const early = [w("inc", B, "incorporate", "2027-04-25", "2027-04-25"), ...p1, ...p2("2027-05-12")];
  assert.deepEqual(run(early), ["p1: 区画のすき込み（ロータリー）のあとは 21 日あけるのが目安です（いま 5 日）。"]);
  // 重なりの指摘は、並びの順ではなく、いちばん早く始まる作業に付ける
  const reversed = [w("late", { planting_id: "p1" }, "residue", "2027-05-10", "2027-05-10", 1), w("early", { planting_id: "p1" }, "ridge", "2027-05-01", "2027-05-01", 2)];
  const found = planProblems({ ...base, plantings: [base.plantings[0]], works: [...reversed, w("solar", B, "solar", "2027-05-05", "2027-05-08")] });
  assert.deepEqual(found.filter((problem) => problem.message.startsWith("区画の作業（")).map((problem) => problem.work_id), ["early"]);
});

test("作付が畝にある期間は、工程作業だけで見る。管理作業（育苗の播種を含む）と、取りやめた計画は入れない", () => {
  const w = (type, start, end, cancelled_on = null) => ({ work_type: type, plan_start: start, plan_end: end, cancelled_on });
  assert.deepEqual(["nursery_sow", "spray", "other", "plant", "harvest", "bed_other"].map(isManagement), [true, true, true, false, false, false]);
  const works = [w("nursery_sow", "2027-03-15", "2027-03-15"), w("spray", "2027-03-20", "2027-03-20"), w("plant", "2027-04-12", "2027-04-14"), w("harvest", "2027-05-01", "2027-05-20")];
  assert.deepEqual(bedRange(works), { start: "2027-04-12", end: "2027-05-20" });
  assert.deepEqual(worksRange(works), { start: "2027-03-15", end: "2027-05-20" });
  // 工程作業がなければ null
  assert.equal(bedRange(works.slice(0, 2)), null);
  // 取りやめた計画は入れない。工程作業（他）は、ほかの工程作業と同じに入れる
  assert.deepEqual(bedRange([w("ridge", "2027-04-01", "2027-04-02", "2027-03-01"), ...works]), { start: "2027-04-12", end: "2027-05-20" });
  assert.equal(bedRange([w("plant", "2027-04-12", "2027-04-14", "2027-03-01")]), null);
  assert.deepEqual(bedRange([w("bed_other", "2027-04-05", "2027-04-05"), ...works]), { start: "2027-04-05", end: "2027-05-20" });
});

test("作業の種類: 育苗の播種は管理作業、工程作業（他）は工程作業の最後に並ぶ。その他は管理作業（他）", () => {
  const byCode = new Map(types.map((type) => [type.code, type]));
  assert.equal(isPlannable(byCode.get("nursery_sow")), false);
  assert.equal(byCode.get("nursery_sow").sort, 195);
  assert.deepEqual(byCode.get("bed_other"), { code: "bed_other", label: "工程作業（他）", sort: 140, default_days: 1, min_gap_days: 0, scope: "bed" });
  assert.equal(byCode.get("other").label, "管理作業（他）");
  // 並びは、工程作業のあとに管理作業
  const codes = types.map((type) => type.code);
  assert.deepEqual(codes.slice(codes.indexOf("residue"), codes.indexOf("spray") + 1), ["residue", "bed_other", "nursery_sow", "spray"]);
  assert.ok(types.filter(isPlannable).every((type) => !isManagement(type.code)));
  assert.ok(types.filter((type) => !isPlannable(type)).every((type) => isManagement(type.code)));
});

test("作業の種類はどれも、名前と、畝か区画かと、ほかと違う色を持つ", () => {
  assert.equal(types.length, 21);
  for (const type of types) {
    assert.ok(type.label, type.code);
    assert.ok(["bed", "block"].includes(type.scope), type.code);
    assert.match(WORK_COLORS[type.code] || "", /^#[0-9a-f]{6}$/, type.code);
  }
  const colors = types.map((type) => WORK_COLORS[type.code]);
  assert.equal(new Set(colors).size, colors.length);
  assert.equal(WORK_COLORS.bed_other, "#5c6bc0");
});

test("工程作業（他）は、畝立ての前にも、残渣処理の後にも置ける。順番の確かめと並べ直しは、作付の中の並びで見る", () => {
  const before = scheduleForward(worksOf(["bed_other", "ridge", "plant", "harvest", "residue", "bed_other"], { planting_id: "p1" }), types, "2027-04-01");
  assert.deepEqual(before.map((work) => work.plan_start), ["2027-04-01", "2027-04-02", "2027-04-04", "2027-04-07", "2027-05-07", "2027-05-08"]);
  assert.deepEqual(sequenceProblems(before, types), []);
});

test("管理作業（育苗の播種）は、前の作付の期間、畝ができる前、区画の準備と重なってもよい。工程作業なら指摘する", () => {
  const w = (id, owner, type, start, end, seq = 1) => ({ id, block_id: null, planting_id: null, ...owner, work_type: type, seq, plan_start: start, plan_end: end });
  const base = {
    blocks: [{ id: "b1", start_date: null, end_date: null }],
    beds: [{ id: "bed1", block_id: "b1", seq: 1, start_date: null, removed_on: null }],
    plantings: [{ id: "p1", bed_id: "bed1", seq: 1 }, { id: "p2", bed_id: "bed1", seq: 2 }],
    workTypes: types,
  };
  const run = (works, data = base) => planProblems({ ...data, works }).map((problem) => `${problem.planting_id || problem.block_id}: ${problem.message}`);
  const p1 = [w("a1", { planting_id: "p1" }, "plant", "2027-03-01", "2027-03-01", 1), w("a2", { planting_id: "p1" }, "harvest", "2027-03-20", "2027-04-09", 2)];
  const p2 = (first) => [w("c1", { planting_id: "p2" }, first, "2027-03-15", "2027-03-15", 1), w("c2", { planting_id: "p2" }, "plant", "2027-04-12", "2027-04-12", 2)];
  // p1 の収穫中（3/15）に、p2 の育苗の播種
  assert.deepEqual(run([...p1, ...p2("nursery_sow")]), []);
  // 同じ日に畝立てなら、前の作付の収穫と重なる
  assert.deepEqual(run([...p1, ...p2("ridge")]), ["p2: 前の作付の収穫完了予定日（4/9）より前に始まっています。"]);
  // 畝ができる日（4/1）より前の育苗の播種は指摘しない。定植が畝ができる前なら指摘する
  const later = { ...base, beds: [{ ...base.beds[0], start_date: "2027-04-01" }], plantings: [base.plantings[1]] };
  assert.deepEqual(run(p2("nursery_sow"), later), []);
  assert.deepEqual(run([w("c1", { planting_id: "p2" }, "nursery_sow", "2027-03-15", "2027-03-15", 1), w("c2", { planting_id: "p2" }, "plant", "2027-03-30", "2027-03-30", 2)], later), [
    "p2: 畝ができる日（4/1）より前に作業があります。",
  ]);
  // 区画の太陽熱消毒（3/1〜3/28）の途中の育苗の播種は、準備と重ならない
  const solar = w("k1", { block_id: "b1" }, "solar", "2027-03-01", "2027-03-28", 1);
  assert.deepEqual(run([solar, ...p2("nursery_sow")], { ...base, plantings: [base.plantings[1]] }), []);
  assert.deepEqual(prepOverlaps([solar], p2("nursery_sow"), types), []);
  assert.deepEqual(prepOverlaps([solar], p2("ridge"), types), [solar]);
});

test("準備のあとに並べ直すときは、最初の作業を準備のあとに置く", () => {
  const preps = [{ id: "k1", block_id: "b1", planting_id: null, work_type: "solar", seq: 1, plan_start: "2027-04-01", plan_end: "2027-04-20" }];
  const arrange = (start) => scheduleForward(worksOf(["ridge", "plant", "harvest"], { planting_id: "p1" }), types, start);
  const works = arrangeAfterPreps(preps, types, arrange, "2027-04-10");
  const by = byType(works);
  assert.equal(by.ridge.plan_start, "2027-04-21");
  assert.deepEqual(prepOverlaps(preps, works, types), []);
});

test("前の作付の作業が終わる日と同じ日に始めてよいかは、前の作付の工程作業で見る（後にある管理作業は見ない）", () => {
  const w = (id, owner, type, start, end, seq) => ({ id, block_id: null, planting_id: null, ...owner, work_type: type, seq, plan_start: start, plan_end: end });
  const data = {
    blocks: [{ id: "b1", start_date: null, end_date: null }],
    beds: [{ id: "bed1", block_id: "b1", seq: 1, start_date: null, removed_on: null }],
    plantings: [{ id: "p1", bed_id: "bed1", seq: 1 }, { id: "p2", bed_id: "bed1", seq: 2 }],
    workTypes: types,
  };
  const P1 = { planting_id: "p1" };
  // p1 は 4/12 まで 3 日の残渣処理。そのあと 4/15 に（次の作の）育苗の播種を p1 に入れた。p2 は 4/12 から 2 日の畝立て
  const works = [
    w("a1", P1, "plant", "2027-03-01", "2027-03-01", 1),
    w("a2", P1, "harvest", "2027-03-20", "2027-04-09", 2),
    w("a3", P1, "residue", "2027-04-10", "2027-04-12", 3),
    w("a4", P1, "nursery_sow", "2027-04-15", "2027-04-15", 4),
    w("c1", { planting_id: "p2" }, "ridge", "2027-04-12", "2027-04-13", 1),
  ];
  const messages = planProblems({ ...data, works }).map((problem) => `${problem.planting_id}: ${problem.message}`);
  assert.ok(messages.includes("p2: 前の作付の作業が終わる日（4/12）より前に始まっています。"), messages.join("\n"));
});

// 品目を選び直して作業を作り直すとき、実績のある作業は残して動かさず、同じ種類の作業は ID とメモを引き継ぐ（2026-12-10）
test("rebuildWorks: 実績のある作業は残して動かさない。同じ種類は早い順に当て、ID とメモを引き継ぐ。当たらない作業は、実績がなければ消す", () => {
  const w = (id, type, start, end = start, note = "") => ({ id, work_type: type, plan_start: start, plan_end: end, note });
  const template = [w("t1", "ridge", "2026-03-01"), w("t2", "mulch", "2026-03-03"), w("t3", "plant", "2026-03-05"), w("t4", "harvest", "2026-04-25", "2026-05-08"), w("t5", "residue", "2026-05-09")];
  const actual = (ids, starts = {}) => (work) => (ids.includes(work.id) ? { start: starts[work.id] || work.plan_start } : null);
  const show = (list) => list.map((item) => `${item.id}:${item.work_type}:${item.plan_start}${item.note ? `:${item.note}` : ""}`);

  // マルチなしからマルチあり。畝立てに実績がある（2/27 に行った）。畝立ては残して動かさず、マルチ張りは足し、ほかは ID とメモを引き継ぐ
  const bare = [w("r", "ridge", "2026-02-25"), w("p", "plant", "2026-03-05", "2026-03-05", "苗は 128 穴"), w("h", "harvest", "2026-04-20", "2026-04-30"), w("x", "residue", "2026-05-01")];
  assert.deepEqual(show(rebuildWorks(bare, template, actual(["r"], { r: "2026-02-27" }))), [
    "r:ridge:2026-02-25",
    "t2:mulch:2026-03-03",
    "p:plant:2026-03-05:苗は 128 穴",
    "h:harvest:2026-04-25",
    "x:residue:2026-05-09",
  ]);
  const harvest = rebuildWorks(bare, template, actual([])).find((item) => item.id === "h");
  assert.deepEqual([harvest.plan_start, harvest.plan_end], ["2026-04-25", "2026-05-08"], "実績がなければ、ひな形の日付にする");

  // 同じ種類が 2 つ。どちらも実績がなければ 1 つにまとめ（早いほうを引き継ぐ）、実績があればそれを優先して残す。両方にあれば両方残す
  const twice = [w("h2", "harvest", "2026-05-01"), w("h1", "harvest", "2026-04-20")];
  const harvests = (list) => list.filter((item) => item.work_type === "harvest").map((item) => item.id);
  assert.deepEqual(harvests(rebuildWorks(twice, template, actual([]))), ["h1"]);
  assert.deepEqual(harvests(rebuildWorks(twice, template, actual(["h2"]))), ["h2"]);
  assert.deepEqual(harvests(rebuildWorks(twice, template, actual(["h1", "h2"]))), ["h1", "h2"]);

  // ひな形にない種類（マルチありからなし）。実績がなければ消し、あれば残す
  const noMulch = template.filter((item) => item.work_type !== "mulch");
  const mulched = [w("m", "mulch", "2026-03-02")];
  assert.deepEqual(rebuildWorks(mulched, noMulch, actual([])).map((item) => item.id), ["t1", "t3", "t4", "t5"]);
  assert.deepEqual(rebuildWorks(mulched, noMulch, actual(["m"])).map((item) => item.id), ["t1", "m", "t3", "t4", "t5"]);

  // 並びは日付の順。実績のある作業は実績の日で並べ、日付のない作業は最後
  const late = [w("r", "ridge", "2026-02-25"), w("n", "care", null)];
  assert.deepEqual(rebuildWorks(late, template.slice(0, 3), actual(["r", "n"], { r: "2026-03-04", n: "2026-03-10" })).map((item) => item.id), ["t2", "r", "t3", "n"]);
  assert.deepEqual(rebuildWorks([w("n", "care", null)], [], actual(["n"], { n: null })).map((item) => item.id), ["n"]);
  // 日付のない実績の作業は最後。同じ日なら、ひな形の順（残した実績の作業は、ひな形の作業のあと）
  assert.deepEqual(rebuildWorks([w("n", "care", null)], template.slice(0, 2), actual(["n"], { n: null })).map((item) => item.id), ["t1", "t2", "n"]);
  assert.deepEqual(rebuildWorks([w("c", "care", "2026-03-01")], template.slice(0, 2), actual(["c"])).map((item) => item.id), ["t1", "c", "t2"]);
  const sameDay = [w("s1", "ridge", "2026-03-01"), w("s2", "mulch", "2026-03-01"), w("s3", "plant", "2026-03-01")];
  assert.deepEqual(rebuildWorks([w("c", "care", "2026-03-01"), w("e", "care", "2026-03-01")], sameDay, actual(["c", "e"])).map((item) => item.id), ["s1", "s2", "s3", "c", "e"]);

  // 日付のない今の作業は、日付のある作業のあとに当てる（並びの向きによらない）
  const undated = [w("u", "harvest", null), w("d", "harvest", "2026-04-10")];
  assert.deepEqual(harvests(rebuildWorks(undated, template, actual([]))), ["d"]);
  assert.deepEqual(harvests(rebuildWorks([...undated].reverse(), template, actual([]))), ["d"]);
  const three = [w("h3", "harvest", "2026-05-20"), w("h2", "harvest", "2026-05-01"), w("h1", "harvest", "2026-04-20")];
  assert.deepEqual(harvests(rebuildWorks(three, template, actual([]))), ["h1"]);
  assert.deepEqual(harvests(rebuildWorks([three[1], three[2], three[0]], template, actual([]))), ["h1"]);
  assert.deepEqual(harvests(rebuildWorks([three[2], three[0], three[1]], template, actual([]))), ["h1"]);

  // ひな形に同じ種類が 2 つ（区画のひな形のロータリーなど）。今の作業を早い順に 1 つずつ当てる。実績のある作業は、その 1 つぶんに当たる
  const rotary = [w("a1", "rotary", "2026-03-01"), w("a2", "rotary", "2026-03-10")];
  const twoRotary = [w("y", "rotary", "2026-03-12"), w("x", "rotary", "2026-03-02")];
  assert.deepEqual(show(rebuildWorks(twoRotary, rotary, actual([]))), ["x:rotary:2026-03-01", "y:rotary:2026-03-10"]);
  assert.deepEqual(show(rebuildWorks(twoRotary, rotary, actual(["x"]))), ["x:rotary:2026-03-02", "y:rotary:2026-03-10"]);
});

// 並べ直すとき、実績のある作業は日付を動かさない（2026-12-10）。動かすと、計画だけが実績から離れる（収穫を終えた作付を後ろへ並べ直すと、
// 定植より前に収穫を終えた形になり、作業を作り直すと収穫がいちばん前に並んだ）
test("keepActualDates: 並べ直した作業のうち、実績のある作業だけを並べ直す前の日付に戻す。並びと、ほかの作業の日付はそのまま", () => {
  const w = (id, type, start, end = start) => ({ id, work_type: type, plan_start: start, plan_end: end });
  const before = [w("r", "ridge", "2026-03-01"), w("p", "plant", "2026-03-05"), w("h", "harvest", "2026-04-25", "2026-05-08")];
  const after = [w("r", "ridge", "2026-08-11"), w("p", "plant", "2026-08-15"), w("h", "harvest", "2026-10-04", "2026-10-17")];
  const done = (ids) => (work) => ids.includes(work.id);
  const show = (list) => list.map((item) => `${item.id}:${item.plan_start}〜${item.plan_end}`);
  assert.deepEqual(show(keepActualDates(before, after, done(["h"]))), ["r:2026-08-11〜2026-08-11", "p:2026-08-15〜2026-08-15", "h:2026-04-25〜2026-05-08"]);
  assert.deepEqual(show(keepActualDates(before, after, done([]))), show(after), "実績がなければ、並べ直したまま");
  assert.deepEqual(show(keepActualDates(before, after, done(["r", "p", "h"]))), show(before));
  // 並べ直す前にない作業（ID が違う）は、並べ直したまま
  assert.deepEqual(show(keepActualDates([], after, done(["r"]))), show(after));
});

