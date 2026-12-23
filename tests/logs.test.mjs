// 作業の記録の計算（app/logs.js）のテスト。実行: node --test "tests/*.test.mjs"
import { test } from "./test-api.mjs";
import assert from "node:assert/strict";
import {
  AFTER_BED_DAYS,
  lateStarts,
  startShifts,
  laterText,
  areaStandard,
  bedAreas,
  bedRemoval,
  logsWithout,
  recordTargetText,
  handoverChange,
  handoverGroup,
  compressedAxis,
  dayGap,
  defaultDilution,
  firstHarvestDay,
  goingLog,
  formatAmount,
  inputText,
  parseUsage,
  usageRange,
  usageWarnings,
  lateWorks,
  logEnd,
  matchWork,
  pesticideCounts,
  previousChoice,
  sprayCounts,
  sprayWarnings,
  standardChoice,
  usageTable,
  shiftAfterActual,
  cropDiffText,
  specDiff,
  SPEC_FIELDS,
  areaChanges,
  blockPlantings,
  reareaTargets,
  specText,
  withBlockShares,
  layoutBars,
  orderByDate,
  stackLanes,
  withActualDates,
  workStatus,
  plantingOnDate,
  plantingStart,
  productAmount,
  splitByArea,
  targetChoices,
  isBlockTarget,
  targetSummary,
  toBaseAmount,
  workActuals,
} from "../app/logs.js";
import { useKeys } from "../app/pesticide.js";

const near = (actual, expected, digits = 6) => assert.ok(Math.abs(actual - expected) < 10 ** -digits, `${actual} != ${expected}`);
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

// 10 m × 6 m の区画に、長さ 8 m・幅 0.7 m の畝を 3 本（隙間 0.6 m）
const block = { id: "k1", name: "区画A", shape: rect(0, 0, 10, 6), start_date: null, end_date: null };
const beds = [
  { id: "b1", block_id: "k1", seq: 1, shape: rect(1, 1, 9, 1.7), start_date: null, removed_on: null },
  { id: "b2", block_id: "k1", seq: 2, shape: rect(1, 2.3, 9, 3.0), start_date: null, removed_on: null },
  { id: "b3", block_id: "k1", seq: 3, shape: rect(1, 3.6, 9, 4.3), start_date: null, removed_on: "2026-05-01" },
];

test("畝＋通路の面積は、両隣との隙間を半分ずつ持ち、端の畝は区画の端までを持つ", () => {
  const areas = bedAreas(block, beds);
  near(areas.get("b1"), 8 * (1.0 + 0.7 + 0.3)); // 区画の端まで 1.0 m、隣まで 0.6 m の半分
  near(areas.get("b2"), 8 * (0.3 + 0.7 + 0.3));
  near(areas.get("b3"), 8 * (0.3 + 0.7 + 1.7)); // 区画の端まで 1.7 m
  // 足すと、畝の長さ × 区画の幅になる
  near([...areas.values()].reduce((sum, area) => sum + area, 0), 8 * 6);
  // 畝の並びの順は問わない
  near(bedAreas(block, [...beds].reverse()).get("b2"), 8 * 1.3);
  assert.equal(bedAreas(block, []).size, 0);
});

const plantings = [
  { id: "p1", bed_id: "b1", seq: 1, crop_name: "レタス", crop_id: "c1", mulch: null },
  { id: "p2", bed_id: "b1", seq: 2, crop_name: "ニンジン", crop_id: null, mulch: false },
  { id: "p3", bed_id: "b2", seq: 1, crop_name: "レタス", crop_id: "c1", mulch: false },
  { id: "p4", bed_id: "b3", seq: 1, crop_name: "レタス", crop_id: "c1", mulch: null },
];
const crops = [{ id: "c1", name: "レタス", mulch: true }];
const works = [
  { id: "w1", planting_id: "p1", work_type: "ridge", seq: 1, plan_start: "2026-03-01", plan_end: "2026-03-02" },
  { id: "w2", planting_id: "p1", work_type: "plant", seq: 2, plan_start: "2026-03-10", plan_end: "2026-03-12" },
  { id: "w3", planting_id: "p1", work_type: "harvest", seq: 3, plan_start: "2026-04-20", plan_end: "2026-04-30" },
  { id: "w4", planting_id: "p2", work_type: "plant", seq: 1, plan_start: "2026-05-10", plan_end: "2026-05-10" },
  { id: "w5", planting_id: "p3", work_type: "plant", seq: 1, plan_start: "2026-03-10", plan_end: "2026-03-12" },
  { id: "w6", planting_id: "p3", work_type: "plant", seq: 2, plan_start: "2026-03-20", plan_end: "2026-03-20" },
  { id: "w7", block_id: "k1", work_type: "rotary", seq: 1, plan_start: "2026-02-20", plan_end: "2026-02-20" },
];

test("区画の作業・記録を分ける作付: その日に畝にある作付（次の作付が始まるまで）、なければ次に入る作付。重みは、選んだ畝の畝＋通路の面積", () => {
  const plantingsOn = blockPlantings({ blocks: [block], beds, plantings, works });
  const ids = (date) => plantingsOn("k1", date).map((item) => [item.planting.id, item.bed.id, Math.round(item.weight * 10) / 10]);
  // 4/1: 畝1 は p1。畝2 の p3 は、作付の作業（3/20 まで）のあとも、次の作付がないので畝にある（区画で収穫する作付など）。
  // 畝3 の p4 は日付がなく、ずっとある扱い。3 本で区画を分ける
  assert.deepEqual(ids("2026-04-01"), [["p1", "b1", 16], ["p3", "b2", 10.4], ["p4", "b3", 21.6]]);
  // 畝立ての前（2/20）は、次に入る作付
  assert.deepEqual(ids("2026-02-20").map((item) => item[0]), ["p1", "p3", "p4"]);
  // 5/10 は畝3 がもうない。畝1 は p2（5/10 から）。5/9 までは、収穫を終えた p1 のまま
  assert.deepEqual(ids("2026-05-10").map((item) => item[0]), ["p2", "p3"]);
  assert.deepEqual(ids("2026-05-09").map((item) => item[0]), ["p1", "p3"]);
  // 作付が始まる日は、作付の記録も見る（p2 の 4/25 の記録で、4/25 から畝1 は p2）
  const withLog = blockPlantings({ blocks: [block], beds, plantings, works, logs: [{ date: "2026-04-25", targets: [{ planting_id: "p2" }] }] });
  assert.deepEqual(withLog("k1", "2026-04-25").map((item) => item.planting.id), ["p2", "p3", "p4"]);
  // 区画も日付もなければ空
  assert.deepEqual(plantingsOn("nothing", "2026-04-01"), []);
  assert.deepEqual(plantingsOn("k1", null), []);
  // 畝がまだない日は、あとでできる畝で分ける
  const later = beds.map((bed) => ({ ...bed, start_date: "2026-06-01", removed_on: null }));
  assert.deepEqual(blockPlantings({ blocks: [block], beds: later, plantings, works })("k1", "2026-02-01").map((item) => item.bed.id), ["b1", "b2", "b3"]);
});

test("区画の作業・記録を分ける作付: 畝をなくした日は、なくした畝の作付（同じ日にできた畝より先）。次の日からは、あとでできる畝", () => {
  const D = "2026-12-04";
  const rect = (x0, x1) => [[x0, 0], [x1, 0], [x1, 10], [x0, 10]];
  const area = { id: "k9", shape: rect(0, 10) };
  const ids = (beds, date) => blockPlantings({ blocks: [area], beds, plantings: [{ id: "old", bed_id: "o" }, { id: "new", bed_id: "n" }], works: [] })("k9", date).map((item) => item.planting.id);
  const old = { id: "o", block_id: "k9", shape: rect(1, 2), start_date: null, removed_on: D };
  // 片付けた区画に、12/7 に畝を置いた（区画2 の大根と葉ネギ）
  const later = { id: "n", block_id: "k9", shape: rect(1, 3), start_date: "2026-12-07", removed_on: null };
  assert.deepEqual(ids([old, later], "2026-12-03"), ["old"]);
  assert.deepEqual(ids([old, later], D), ["old"]);
  assert.deepEqual(ids([old, later], "2026-12-05"), ["new"]);
  // 片付けた日に、そのまま畝を立てた
  assert.deepEqual(ids([old, { ...later, start_date: D }], D), ["old"]);
  assert.deepEqual(ids([old, { ...later, start_date: D }], "2026-12-05"), ["new"]);
});

test("区画の作業と、区画を対象にした記録を、その日に区画にある作付にも付ける", () => {
  const harvest = { id: "wh", block_id: "k1", planting_id: null, work_type: "harvest", seq: 9, plan_start: "2026-04-01", plan_end: "2026-04-03" };
  const undated = { id: "wu", block_id: "k1", planting_id: null, work_type: "harvest", seq: 10, plan_start: null, plan_end: null };
  const spray = { id: "L1", date: "2026-04-01", work_type: "spray", targets: [{ block_id: "k1", bed_id: null, planting_id: null, crop_name: "", label: "区画A", area_m2: 48 }], inputs: [{ kind: "pesticide", reg_no: 100, name: "試験乳剤" }] };
  const mixed = { id: "L2", date: "2026-04-01", work_type: "spray", targets: [{ planting_id: "p1", bed_id: "b1", block_id: "k1", crop_name: "レタス", area_m2: 20 }, { ...spray.targets[0], area_m2: null }] };
  // 畝を消した記録の対象（品目の名前が残る）は、区画の対象ではない
  const orphan = { id: "L3", date: "2026-04-01", work_type: "spray", targets: [{ block_id: "k1", bed_id: null, planting_id: null, crop_name: "レタス", label: "区画A 畝9 レタス", area_m2: 5 }] };
  const plain = { id: "L4", date: "2026-04-01", work_type: "spray", targets: [{ planting_id: "p1" }] };
  const shared = withBlockShares({ blocks: [block], beds, plantings, works: [...works, harvest, undated], logs: [spray, mixed, orphan, plain] });
  // 区画の収穫は、4/1 に区画にある p1、p3、p4 の収穫にもなる。区画のロータリー（2/20）は、次に入る p1、p3、p4 に
  const copies = shared.works.filter((work) => work.from_block);
  assert.deepEqual(copies.map((work) => [work.id, work.planting_id, work.block_id]), [
    ["w7", "p1", null],
    ["w7", "p3", null],
    ["w7", "p4", null],
    ["wh", "p1", null],
    ["wh", "p3", null],
    ["wh", "p4", null],
  ]);
  assert.equal(shared.works.length, works.length + 2 + copies.length);
  // 区画の防除の記録は、区画の対象を残したまま、p1、p3、p4 の対象を足す。面積は区画の 48 ㎡ を畝＋通路の面積の比で分ける
  const added = shared.logs[0].targets.slice(1);
  assert.equal(shared.logs[0].targets[0], spray.targets[0]);
  assert.deepEqual(added.map((target) => [target.planting_id, target.bed_id, target.label, target.crop_name, target.from_block]), [
    ["p1", "b1", "区画A 畝1 レタス", "レタス", true],
    ["p3", "b2", "区画A 畝2 レタス", "レタス", true],
    ["p4", "b3", "区画A 畝3 レタス", "レタス", true],
  ]);
  near(added[0].area_m2, 16);
  near(added[1].area_m2, 10.4);
  near(added[2].area_m2, 21.6);
  assert.deepEqual([added[0].spray_l, added[0].harvest_kg], [null, null]);
  // もう p1 を対象にしている記録には、p3 と p4 だけを足す（区画の面積が空なら、面積も空）
  assert.deepEqual(shared.logs[1].targets.slice(2).map((target) => [target.planting_id, target.area_m2]), [["p3", null], ["p4", null]]);
  // 品目の名前のある対象と、区画の対象のない記録は、そのまま
  assert.equal(shared.logs[2], orphan);
  assert.equal(shared.logs[3], plain);
  // 区画の防除も、p4 の使用回数に数える（元の記録だけなら数えない）
  assert.equal(pesticideCounts([spray], "p4").products.size, 0);
  assert.equal(pesticideCounts(shared.logs, "p4").products.get("100"), 1);
  // 足した写しは、作付ごとの計算にだけ使う。元の記録と作業は変えない
  assert.equal(spray.targets.length, 1);
  assert.equal(harvest.planting_id, null);
});

test("区画の作業・記録を分ける作付: ほかの区画、畝の並び、日付のない作付", () => {

  // 区画 k2（もう 1 つの区画）には、日付のない作付が 2 つ（並びが逆）ある畝と、なくなった畝と、あとでできる畝
  const k2 = { id: "k2", name: "区画B", shape: rect(0, 10, 10, 16), start_date: null, end_date: null };
  const k2Beds = [
    { id: "c1", block_id: "k2", seq: 1, shape: rect(1, 11, 9, 11.7), start_date: "2025-01-01", removed_on: "2026-01-01" },
    { id: "c2", block_id: "k2", seq: 2, shape: rect(1, 13, 9, 13.7), start_date: "2026-09-01", removed_on: null },
  ];
  const k2Plantings = [
    { id: "q0", bed_id: "c1", seq: 1, crop_name: "カブ" }, // なくなった畝の作付（日付なし）は、あとでできる畝で分けるときに入れない
    { id: "q2", bed_id: "c2", seq: 2, crop_name: "" },
    { id: "q1", bed_id: "c2", seq: 1, crop_name: "カブ" },
  ];
  const data = { blocks: [block, k2], beds: [...beds, ...k2Beds], plantings: [...plantings, ...k2Plantings], works };
  const plantingsOn = blockPlantings(data);
  // 6/1 は k2 にある畝がない（畝1 はもうない）。あとでできる畝2 だけで、作付は日付がないのでどちらも始まっている扱いの、並びのあとの q2。面積は k2 の形で求める
  const k2On = plantingsOn("k2", "2026-06-01");
  assert.deepEqual(k2On.map((item) => [item.planting.id, item.bed.id]), [["q2", "c2"]]);
  near(k2On[0].weight, 8 * 6);
  // 区画 k1 の作付には、k2 の畝が入らない
  assert.deepEqual(plantingsOn("k1", "2026-02-20").map((item) => item.bed.id), ["b1", "b2", "b3"]);
  // 日付がなければ、日付のない作付があっても空
  assert.deepEqual(plantingsOn("k2", null), []);

  // 写しの細かいところ
  const shared = withBlockShares({
    ...data,
    works: [
      ...works,
      { id: "wk", block_id: "k2", planting_id: null, work_type: "harvest", plan_start: "2026-06-01", plan_end: "2026-06-02" },
      // 作付の作業は、区画が入っていても写さない
      { id: "wp", block_id: "k2", planting_id: "q2", work_type: "harvest", plan_start: "2026-06-01", plan_end: "2026-06-02" },
      { id: "wn", block_id: "k2", planting_id: null, work_type: "harvest", plan_start: null, plan_end: null },
    ],
    logs: [
      // 品目のない作付の対象の名前と品目、面積の入っていない区画の対象
      { id: "La", date: "2026-06-01", targets: [{ block_id: "k2", label: "区画B" }] },
      { id: "Lb", date: "2026-06-01" },
    ],
  });
  assert.deepEqual(
    shared.works.filter((work) => work.from_block).map((work) => [work.id, work.planting_id]),
    [["w7", "p1"], ["w7", "p3"], ["w7", "p4"], ["wk", "q2"]]
  );
  assert.deepEqual(shared.logs[0].targets[1], {
    block_id: "k2",
    bed_id: "c2",
    planting_id: "q2",
    crop_name: "",
    label: "区画B 畝2",
    area_m2: null,
    spray_l: null,
    harvest_kg: null,
    from_block: true,
  });
  assert.equal(shared.logs[1].targets, undefined);
  // 作業も記録もなければ空
  assert.deepEqual(withBlockShares({ blocks: [block], beds, plantings }), { works: [], logs: [] });
  // 畝の面積が 0（大きさのない畝）なら、面積は分けられない（空）
  const flat = { blocks: [block], beds: [{ id: "f1", block_id: "k1", seq: 1, shape: rect(1, 1, 1, 1), start_date: null, removed_on: null }], plantings: [{ id: "pf", bed_id: "f1", seq: 1 }] };
  assert.equal(withBlockShares({ ...flat, logs: [{ date: "2026-01-01", targets: [{ block_id: "k1", label: "区画A", area_m2: 10 }] }] }).logs[0].targets[1].area_m2, null);
  // 作付の並びが日付の順でなくても、その日に畝にある作付を選ぶ（並びの先の作付は、まだ始まっていない）
  const swapped = blockPlantings({
    ...flat,
    plantings: [{ id: "late", bed_id: "f1", seq: 1 }, { id: "now", bed_id: "f1", seq: 2 }],
    works: [
      { id: "x1", planting_id: "late", work_type: "plant", plan_start: "2026-06-01", plan_end: "2026-06-30" },
      { id: "x2", planting_id: "now", work_type: "plant", plan_start: "2026-03-01", plan_end: "2026-03-30" },
    ],
  });
  assert.deepEqual(swapped("k1", "2026-03-15").map((item) => item.planting.id), ["now"]);
  // 日付がなければ、ずっとある畝の日付のない作付があっても空
  assert.deepEqual(blockPlantings({ ...flat, works: [] })("k1", null), []);
  assert.equal(blockPlantings({ ...flat, works: [] })("k1", "2026-01-01").length, 1);
});

test("畝を最初からなかったことにしたあと、記録の畝の面積を、記録の日に区画にある畝で求め直す", () => {
  // 畝2 を消したあと。3/15 は畝1 と畝3 で区画を分ける（畝1: 端まで 1.0 m と、畝3 までの隙間 1.9 m の半分。畝3: 半分と端まで 1.7 m）
  const rest = beds.filter((bed) => bed.id !== "b2");
  const log = {
    id: "L",
    date: "2026-03-15",
    targets: [
      { bed_id: "b1", planting_id: "p1", block_id: "k1", area_m2: 16 },
      { bed_id: "b3", planting_id: "p4", block_id: "k1", area_m2: 21.6 },
      { bed_id: null, planting_id: null, block_id: "k1", area_m2: 48 }, // 区画の対象は、そのまま
      { bed_id: "gone", planting_id: null, block_id: "k1", area_m2: 5 }, // 畝の並びにない畝も、そのまま
    ],
  };
  const result = reareaTargets(log, [block], rest);
  assert.deepEqual(result.targets.map((target) => target.area_m2), [21.2, 26.8, 48, 5]);
  assert.equal(result.targets[2], log.targets[2]);
  assert.equal(log.targets[0].area_m2, 16); // 元の記録は変えない
  // 6/1 は畝3 がもうない（5/1 でなくした）。畝1 だけで区画を分ける
  assert.deepEqual(reareaTargets({ ...log, date: "2026-06-01", targets: log.targets.slice(0, 1) }, [block], rest).targets[0].area_m2, 48);
  // 小数 2 桁に丸める（区画の幅を 6.001 m にすると、畝1 は 21.2032…）
  const wide = { ...block, shape: rect(0, 0, 10, 6.001) };
  assert.equal(reareaTargets(log, [wide], rest).targets[0].area_m2, 21.2);
  assert.equal(reareaTargets(log, [wide], rest).targets[1].area_m2, 26.81);
  // ほかの区画の畝は、その区画の形と、その区画の畝だけで求める（区画B に畝が 1 本なら、区画の幅 6 m × 長さ 8 m）
  const k2 = { id: "k2", name: "区画B", shape: rect(0, 10, 10, 16), start_date: null, end_date: null };
  const c2 = { id: "c2", block_id: "k2", seq: 1, shape: rect(1, 13, 9, 13.7), start_date: null, removed_on: null };
  const both = reareaTargets({ ...log, targets: [log.targets[0], { bed_id: "c2", block_id: "k2", area_m2: 1 }] }, [block, k2], [...rest, c2]);
  assert.deepEqual(both.targets.map((target) => target.area_m2), [21.2, 48]);
  // 区画が見つからない畝と、対象のない記録
  assert.deepEqual(reareaTargets(log, [], rest).targets.map((target) => target.area_m2), [16, 21.6, 48, 5]);
  assert.deepEqual(reareaTargets({ id: "E", date: "2026-03-15" }, [block], rest), { id: "E", date: "2026-03-15", targets: [] });
});

test("畝の形を変える前と後で、求め直した記録の畝の面積が変わる記録と、その対象だけを後の値にした記録", () => {
  const before = { blocks: [block], beds };
  // 畝2 を 0.3 m 畝1 の側へ動かす（畝1 と畝2 の隙間が狭まり、畝2 と畝3 の隙間が広がる）
  const moved = beds.map((bed) => (bed.id === "b2" ? { ...bed, shape: rect(1, 2.0, 9, 2.7) } : bed));
  const after = { blocks: [block], beds: moved };
  const log = (id, date, targets) => ({ id, date, targets });
  const logs = [
    // 畝1・畝2 の記録。畝1 の面積は前からずれていた（記録した 99）が、求め直しても変わらない分は直さない
    log("L1", "2026-03-15", [
      { bed_id: "b1", area_m2: 99 },
      { bed_id: "b2", area_m2: 10.4 },
      { bed_id: null, block_id: "k1", area_m2: 48 },
    ]),
    // 畝2 がない記録（区画の対象だけ）
    log("L2", "2026-03-15", [{ bed_id: null, block_id: "k1", area_m2: 48 }]),
    { id: "L3", date: "2026-03-15" },
  ];
  const changes = areaChanges(logs, before, after);
  assert.deepEqual(changes.map((item) => item.id), ["L1"]);
  // 畝1: 端まで 1.0 m と、畝2 までの隙間 0.3 m の半分 → 8 ×（1.0 + 0.7 + 0.15）。畝2: 隙間の半分 0.15 と 0.45 → 8 × 1.3
  assert.deepEqual(changes[0].targets.map((target) => target.area_m2), [14.8, 10.4, 48]);
  assert.equal(changes[0].targets[2], logs[0].targets[2]);
  // 畝1 は求め直すと 16 → 14.8 に変わるので後の値。畝2 は 10.4 のまま（変わらない）なので、記録の値のまま
  assert.equal(changes[0].targets[1], logs[0].targets[1]);
  // 形が同じなら、何も変わらない
  assert.deepEqual(areaChanges(logs, before, before), []);
});

test("その日の作付は、その日までに始まった作付のうちいちばん新しいもの。始まった日は、記録があれば記録の日", () => {
  const onBed1 = plantings.filter((item) => item.bed_id === "b1");
  assert.equal(plantingOnDate(onBed1, works, "2026-02-01").id, "p1"); // まだ始まっていなくても、次に来る作付
  assert.equal(plantingOnDate(onBed1, works, "2026-04-30").id, "p1");
  // 収穫を終えたあとも、次の作付（5/10 から）が始まるまでは前の作付（残渣処理などの記録のため）
  assert.equal(plantingOnDate(onBed1, works, "2026-05-01").id, "p1");
  assert.equal(plantingOnDate(onBed1, works, "2026-05-10").id, "p2");
  // 次の作付がなければ、最後の作付のまま（計画に収穫がない、作りかけの作付も）
  assert.equal(plantingOnDate(onBed1, works, "2026-12-01").id, "p2");
  // 計画と実績の両方があれば実績を優先する。p2 の最初の記録が 4/25 なら、4/25 から p2
  const early = [{ date: "2026-04-25", targets: [{ planting_id: "p2" }] }];
  assert.equal(plantingOnDate(onBed1, works, "2026-04-25", early).id, "p2");
  assert.equal(plantingOnDate(onBed1, works, "2026-04-24", early).id, "p1");
  // 作業に日付のない作付は、始まっている扱い
  assert.equal(plantingOnDate([{ id: "x", seq: 1 }], [], "2030-01-01").id, "x");
});

test("対象は品目ごとにまとめ、マルチの有無で分ける。その日にない畝は出さない", () => {
  const data = { blocks: [block], beds, plantings, works, crops };
  const choices = targetChoices(data, "2026-03-15");
  // 畝1・畝3 のレタスは品目の設定でマルチあり、畝2 のレタスは作付でマルチなし
  assert.deepEqual(
    choices.crops.map((group) => [group.name, group.mulch, group.items.map((item) => item.bed_id)]),
    [
      ["レタス", false, ["b2"]],
      ["レタス", true, ["b1", "b3"]],
    ]
  );
  const item = choices.crops[1].items[0];
  assert.equal(item.label, "区画A 畝1 レタス");
  assert.equal(item.planting_id, "p1");
  near(item.area_m2, 16);
  assert.deepEqual(choices.blocks.map((item) => [item.block_id, item.label, item.area_m2]), [["k1", "区画A", 60]]);
  // 畝3 は 5/1 でなくなる。5/10 には畝1 がニンジンになる。畝2 は次の作付がないので、レタスのまま
  const may = targetChoices(data, "2026-05-10");
  assert.deepEqual(
    may.crops.map((group) => [group.name, group.items.map((item) => item.bed_id)]),
    [
      ["ニンジン", ["b1"]],
      ["レタス", ["b2"]],
    ]
  );
});

const log = (id, date, workId, finishes = false) => ({ id, date, finishes, targets: [{ work_id: workId }, { work_id: null }] });

test("計画の作業の実績は、最初の記録の日と、終わりの印の付いた記録の日", () => {
  const actuals = workActuals([log("l1", "2026-03-11", "w2", true), log("l2", "2026-03-10", "w2"), log("l3", "2026-03-13", "w5")]);
  assert.deepEqual(actuals.get("w2"), { start: "2026-03-10", end: "2026-03-11", last: "2026-03-11" });
  assert.deepEqual(actuals.get("w5"), { start: "2026-03-13", end: null, last: "2026-03-13" });
  assert.equal(actuals.has("w1"), false);
});

test("何日かにわたる記録は、1 件で始めた日と終えた日を持つ", () => {
  // 3/10〜3/12 の 1 件で終えた作業
  const done = workActuals([{ ...log("l1", "2026-03-10", "w2", true), end_date: "2026-03-12" }]);
  assert.deepEqual(done.get("w2"), { start: "2026-03-10", end: "2026-03-12", last: "2026-03-12" });
  // 作業中（3/13 に始めて 3/15 まで進んだ。まだ終わっていない）
  const going = workActuals([{ ...log("l2", "2026-03-13", "w5"), end_date: "2026-03-15" }]);
  assert.deepEqual(going.get("w5"), { start: "2026-03-13", end: null, last: "2026-03-15" });
  // 工程の無理を見るときは、計画の終了日か、進んだ日の遅いほうまで続くとみなす
  const [moved] = withActualDates([{ id: "w5", plan_start: "2026-03-12", plan_end: "2026-03-14" }], going);
  assert.deepEqual([moved.plan_start, moved.plan_end], ["2026-03-13", "2026-03-15"]);
  // 終えた日が空、または始めた日と同じなら 1 日の作業
  assert.equal(logEnd({ date: "2026-03-10", end_date: null }), "2026-03-10");
  assert.equal(logEnd({ date: "2026-03-10", end_date: "2026-03-10" }), "2026-03-10");
  assert.equal(logEnd({ date: "2026-03-10", end_date: "2026-03-12" }), "2026-03-12");
});

test("工程表で動かしたあとの並びは、実績のある作業は実績の日で並べ、日付のない作業は前の作業の直後に残す", () => {
  const w = (id, seq, start, end = start) => ({ id, seq, plan_start: start, plan_end: end });
  const ids = (list) => list.map((work) => work.id);
  // 2026-12-08 の区画4 畝1: 畝立て・マルチ・定植は計画の日がなく、実績だけある。収穫は 2 月
  const melon = [w("ridge", 1, null), w("mulch", 2, null), w("plant", 3, null), w("harvest", 4, "2027-02-10", "2027-02-20"), w("harvest2", 5, "2027-02-21")];
  const done = new Map([
    ["ridge", { start: "2026-10-23", end: "2026-10-23", last: "2026-10-23" }],
    ["mulch", { start: "2026-10-23", end: "2026-10-23", last: "2026-10-23" }],
    ["plant", { start: "2026-11-02", end: "2026-11-02", last: "2026-11-02" }],
  ]);
  assert.deepEqual(ids(orderByDate(melon, done)), ["ridge", "mulch", "plant", "harvest", "harvest2"], "実績の日で並べる（計画の日だけだと後ろへ回る）");
  // 実績を見ない（実際に使うプランでない）ときは、日付のない作業を動かさない
  assert.deepEqual(ids(orderByDate(melon, new Map())), ["ridge", "mulch", "plant", "harvest", "harvest2"], "先頭の日付のない作業は先頭のまま");
  // 工程の途中の日付のない作業は、すぐ前の作業の直後に残る。日付のある作業は日付の順
  const middle = [w("a", 1, "2026-03-10"), w("x", 2, null), w("b", 3, "2026-03-05"), w("c", 4, "2026-03-20")];
  assert.deepEqual(ids(orderByDate(middle, new Map())), ["b", "a", "x", "c"]);
  // 同じ日は、今の順番のまま
  assert.deepEqual(ids(orderByDate([w("q", 2, "2026-03-01"), w("p", 1, "2026-03-01")], new Map())), ["p", "q"]);
  // 貼り付けた作業（moved）は、元の作付の順番を持つので、すぐ前の作業として数えない
  const pasted = [w("a", 1, "2026-03-01"), w("new", 1, "2026-03-30"), w("x", 2, null), w("b", 3, "2026-03-10")];
  assert.deepEqual(ids(orderByDate(pasted, new Map(), new Set(["new"]))), ["a", "x", "b", "new"]);
  assert.deepEqual(ids(orderByDate(pasted, new Map())), ["a", "b", "new", "x"], "数えると、日付のない作業が貼り付けた作業に付いて動く");
});

test("記録につなぐのは、同じ種類で、取りやめておらず、まだ終わっていない最初の作業", () => {
  const none = new Map();
  assert.equal(matchWork(works, { planting_id: "p3" }, "plant", none).id, "w5");
  // 1 つ目が終わっていれば 2 つ目
  assert.equal(matchWork(works, { planting_id: "p3" }, "plant", workActuals([log("l1", "2026-03-11", "w5", true)])).id, "w6");
  // 始めただけ（終わりの印がない）なら、まだ 1 つ目
  assert.equal(matchWork(works, { planting_id: "p3" }, "plant", workActuals([log("l1", "2026-03-11", "w5")])).id, "w5");
  // 取りやめた作業は選ばない
  const cancelled = works.map((work) => (work.id === "w5" ? { ...work, cancelled_on: "2026-03-01" } : work));
  assert.equal(matchWork(cancelled, { planting_id: "p3" }, "plant", none).id, "w6");
  assert.equal(matchWork(works, { block_id: "k1" }, "rotary", none).id, "w7");
  assert.equal(matchWork(works, { planting_id: "p3" }, "water", none), null);
});

test("品目ごとの液の量を面積の比で分け、希釈倍率から製品の量を出す", () => {
  const parts = splitByArea([{ area_m2: 10 }, { area_m2: 30 }], 8);
  near(parts[0], 2);
  near(parts[1], 6);
  assert.deepEqual(splitByArea([{}, {}], 3), [1.5, 1.5]);
  assert.deepEqual(splitByArea([{ area_m2: 1 }], 0), [null]);
  near(productAmount(10.5, 2000), 5.25);
  assert.equal(productAmount(10, null), null);
});

test("対象を品目ごとの本数で短く表す", () => {
  assert.equal(
    targetSummary([
      { bed_id: "b1", crop_name: "レタス" },
      { bed_id: "b2", crop_name: "レタス" },
      { bed_id: null, planting_id: null, crop_name: "ニンジン" },
      { block_id: "k1", crop_name: "", label: "区画A" },
    ]),
    "レタス 2 本、ニンジン、区画A"
  );
});

test("区画の記録の対象か: 畝を消して畝と作付の ID だけが空になった対象は、区画の対象にしない", () => {
  assert.equal(isBlockTarget({ block_id: "k1", bed_id: null, planting_id: null, crop_name: "", label: "区画A" }), true);
  assert.equal(isBlockTarget({ block_id: "k1", bed_id: "b1", planting_id: "p1", crop_name: "レタス" }), false);
  assert.equal(isBlockTarget({ block_id: "k1", bed_id: null, planting_id: null, crop_name: "レタス", label: "区画A 畝3 レタス" }), false);
  assert.equal(isBlockTarget({ block_id: "k1", bed_id: "b1", planting_id: null, crop_name: "" }), false);
  assert.equal(isBlockTarget({ block_id: null, bed_id: null, planting_id: null, crop_name: "" }), false);
});

test("作業の状態と、遅れている作業", () => {
  const actuals = workActuals([log("l1", "2026-03-10", "w1", true), log("l2", "2026-03-11", "w5")]);
  const today = "2026-03-15";
  assert.equal(workStatus(works[0], actuals, today), "done");
  assert.equal(workStatus(works[4], actuals, today), "late"); // 始めたが、予定の終了日を過ぎた
  assert.equal(workStatus(works[3], actuals, today), "planned");
  assert.equal(workStatus({ ...works[4], cancelled_on: "2026-03-12" }, actuals, today), "cancelled");
  assert.equal(workStatus({ id: "x", plan_end: "2026-03-20" }, workActuals([log("l3", "2026-03-14", "x")]), today), "started");
  // 遅れているのは、予定の終了日を過ぎて終わっていない作業。終了日の早い順、同じ日なら順番の順
  assert.deepEqual(lateWorks(works, actuals, today).map((work) => work.id), ["w7", "w5", "w2"]);
});

test("計画と実績のずれは、終了日どうしで比べる", () => {
  const work = { plan_end: "2026-03-12" };
  assert.equal(dayGap(work, { start: "2026-03-10", end: "2026-03-12" }), "予定どおり");
  assert.equal(dayGap(work, { start: "2026-03-10", end: "2026-03-14" }), "2 日遅れ");
  assert.equal(dayGap(work, { start: "2026-03-10", end: "2026-03-11" }), "1 日早い");
  assert.equal(dayGap(work, { start: "2026-03-10", end: null }), "");
});

test("実績のある作業は、実績の日に置き換える", () => {
  const actuals = workActuals([log("l1", "2026-03-11", "w2", true), log("l2", "2026-03-13", "w5")]);
  const moved = withActualDates(works, actuals);
  assert.deepEqual([moved[1].plan_start, moved[1].plan_end], ["2026-03-11", "2026-03-11"]);
  // 始めただけなら、開始日だけ。予定の終了日が開始日より前なら、開始日にそろえる
  assert.deepEqual([moved[4].plan_start, moved[4].plan_end], ["2026-03-13", "2026-03-13"]);
  assert.equal(moved[0], works[0]);
});

test("実績に合わせて、終わっていない後ろの作業を、遅れた日数だけずらす", () => {
  const own = works.filter((work) => work.planting_id === "p1");
  // 定植が 3/14 に終わった（予定は 3/12）。収穫を 2 日後ろへずらし、間隔と日数はそのまま
  const actuals = workActuals([log("l1", "2026-03-02", "w1", true), log("l2", "2026-03-14", "w2", true)]);
  const shift = shiftAfterActual(own, actuals);
  assert.equal(shift.days, 2);
  assert.deepEqual(shift.works.map((work) => [work.id, work.plan_start, work.plan_end]), [["w3", "2026-04-22", "2026-05-02"]]);
  // 早く終われば前へ。予定どおりなら、ずらす作業はない
  assert.equal(shiftAfterActual(own, workActuals([log("l3", "2026-03-11", "w2", true)])).days, -1);
  assert.deepEqual(shiftAfterActual(own, workActuals([log("l4", "2026-03-12", "w2", true)])).works, []);
  // 終わった作業がなければ、ずらせない
  assert.equal(shiftAfterActual(own, new Map()), null);
});

test("定植の仕様の、計画との差", () => {
  const diff = specDiff({ plant_gap_cm: 30, row_gap_cm: 20, staggered: true }, { plant_gap_cm: 25, row_gap_cm: 20, row_count: 3, staggered: false });
  assert.deepEqual(diff.map((item) => [item.key, item.planned, item.actual]), [["plant_gap_cm", 25, 30], ["staggered", false, true]]);
  assert.deepEqual(specDiff({}, { plant_gap_cm: 25 }), []);
});

test("定植の仕様と、品目の設定値との違いの文", () => {
  const crop = { plant_gap_cm: 15, row_gap_cm: 15, row_count: 4, staggered: false };
  assert.equal(cropDiffText({ plant_gap_cm: 20, row_gap_cm: 20, row_count: 3 }, crop, "実績"), "株間、条間、条数の実績値20cm、20cm、3条に対し、品目の設定値は15cm、15cm、4条です。");
  assert.equal(cropDiffText({ plant_gap_cm: 30, staggered: true }, crop, "計画"), "株間、千鳥の計画値30cm、千鳥に対し、品目の設定値は15cm、千鳥なしです。");
  // 品目に値がない項目は「なし」
  assert.equal(cropDiffText({ plant_gap_cm: 20 }, { ...crop, plant_gap_cm: null }, "実績"), "株間の実績値20cmに対し、品目の設定値はなしです。");
  // 同じなら空。仕様がなくても空
  assert.equal(cropDiffText({ plant_gap_cm: 15, row_count: 4 }, crop, "実績"), "");
  assert.equal(cropDiffText({}, crop, "実績"), "");
  assert.equal(cropDiffText(null, crop, "実績"), "");
});

test("作業のない期間を詰めた時間の軸", () => {
  // 3/1〜3/2 と 3/20 の作業。前後 1 日を残し、間の 15 日（3/4〜3/18）を 2 日ぶんに詰める
  const axis = compressedAxis([["2026-03-01", "2026-03-02"], ["2026-03-20", "2026-03-20"]]);
  assert.equal(axis.first, "2026-02-28");
  assert.equal(axis.last, "2026-03-21");
  assert.deepEqual(axis.breaks.map((item) => [item.x, item.width, item.days, item.start]), [[4, 2, 15, "2026-03-04"]]);
  assert.equal(axis.x("2026-03-01"), 1);
  assert.equal(axis.x("2026-03-19"), 6);
  assert.equal(axis.x("2026-03-20"), 7);
  assert.equal(axis.total, 9);
  assert.deepEqual(axis.ticks.map((tick) => [tick.x, tick.day]), [[0, "2026-03-01"], [6, "2026-03-20"]]);
  // 2 日以下の空きは詰めない
  assert.equal(compressedAxis([["2026-03-01", "2026-03-01"], ["2026-03-05", "2026-03-05"]]).breaks.length, 0);
  assert.equal(compressedAxis([]), null);
});

// 防除の記録。standard は記録した時点の使用基準の写し
const useRow = {
  crop_name: "レタス",
  crop: "レタス",
  dilution_min: 1000,
  dilution_max: 2000,
  liquid_min: 100,
  liquid_max: 300,
  preharvest_days: 7,
  times_max: 3,
  total_max: [3, 2],
  totals: ["3回以内", "2回以内(定植後は1回以内)"],
};
const pesticide = (regNo, ingredients) => ({ kind: "pesticide", reg_no: regNo, name: `剤${regNo}`, standard: { product: `剤${regNo}`, ingredients, rows: [useRow] } });
const spray = (id, date, plantingIds, inputs) => ({ id, date, work_type: "spray", targets: plantingIds.map((plantingId) => ({ planting_id: plantingId })), inputs });

test("農薬の使用回数は、作付ごとに、登録番号と有効成分で数える", () => {
  const logs = [
    spray("s1", "2026-03-01", ["p1", "p3"], [pesticide(100, ["成分A", "成分B"])]),
    spray("s2", "2026-03-10", ["p1"], [pesticide(200, ["成分A", ""])]),
    // 1 件の記録で、同じ成分を含む剤が 2 つあっても 1 回
    spray("s3", "2026-03-12", ["p1"], [pesticide(100, ["成分A", "成分B"]), pesticide(200, ["成分A", ""])]),
  ];
  const counts = pesticideCounts(logs, "p1");
  assert.deepEqual([...counts.products.entries()], [["100", 2], ["200", 2]]);
  assert.deepEqual([...counts.ingredients.entries()], [["成分A", 3], ["成分B", 2]]);
  assert.equal(pesticideCounts(logs, "p3").ingredients.get("成分A"), 1);
  assert.equal(pesticideCounts(logs, "p1", "s3").ingredients.get("成分A"), 2);
  const table = usageTable(logs, "p1", "レタス");
  assert.deepEqual(
    table.ingredients.map((item) => [item.name, item.count, item.max, Boolean(item.condition)]),
    [["成分A", 3, 3, false], ["成分B", 2, 2, true]]
  );
  assert.deepEqual(table.products.map((item) => [item.reg_no, item.count, item.max, item.ingredients]), [["100", 2, 3, ["成分A", "成分B"]], ["200", 2, 3, ["成分A"]]]);
  // 最後の防除（3/12）と、収穫 7 日前まで
  assert.equal(firstHarvestDay(logs, "p1", "レタス"), "2026-03-19");
  assert.equal(firstHarvestDay(logs, "p2", "レタス"), null);
  // 使用基準の写しがない記録は、本剤の名前を記録に入れた名前で出す。上限は空
  const plain = usageTable([spray("s4", "2026-03-01", ["p1"], [{ kind: "pesticide", reg_no: "300", name: "粒剤 5", standard: null }])], "p1", "レタス");
  assert.deepEqual(plain.products, [{ reg_no: "300", count: 1, name: "粒剤 5", max: null, ingredients: [] }]);
});

test("農薬の使用回数の表は、最初に使った順に並べる。記録の並び（新しい順）に左右されない", () => {
  // 記録は DB から新しい順に届く
  const logs = [
    spray("s2", "2026-03-10", ["p1"], [pesticide(200, ["成分C", ""]), pesticide(300, ["成分B", ""])]),
    spray("s1", "2026-03-01", ["p1"], [pesticide(100, ["成分A", ""])]),
  ];
  const table = usageTable(logs, "p1", "レタス");
  assert.deepEqual(table.ingredients.map((item) => item.name), ["成分A", "成分C", "成分B"], "古い日から、同じ日は記録の資材の順");
  assert.deepEqual(table.products.map((item) => item.reg_no), ["100", "200", "300"]);
});

test("防除の指摘", () => {
  const none = { products: new Map(), ingredients: new Map() };
  const used = { products: new Map([["100", 3]]), ingredients: new Map([["成分A", 3], ["成分B", 1]]) };
  const base = { date: "2026-03-20", regNo: 100, ingredients: ["成分A", "成分B"] };
  const group = (extra) => ({ name: "レタス", area: 100, liters: 2, row: useRow, plantings: [{ id: "p1", harvestStart: "2026-04-01" }], ...extra });
  // 基準どおり（2000 倍、100 ㎡ に 20 L は 10 a あたり 200 L）。総使用回数の条件だけを知らせる
  assert.deepEqual(sprayWarnings({ ...base, dilution: 2000, groups: [group({ liters: 20 })], countsOf: () => none }), [
    "レタス: 成分B の総使用回数には条件があります。確かめてください: 2回以内(定植後は1回以内)",
  ]);
  const warnings = sprayWarnings({ ...base, dilution: 800, groups: [group({ plantings: [{ id: "p1", harvestStart: "2026-03-25" }] })], countsOf: () => used });
  assert.ok(warnings.some((text) => text.includes("基準（1000 倍以上）より濃く")));
  assert.ok(warnings.some((text) => text.includes("10 a あたり 20 L")));
  assert.ok(warnings.some((text) => text.includes("本剤の使用回数が、この防除で 4 回")));
  assert.ok(warnings.some((text) => text.includes("成分A を含む農薬の使用回数が、この防除で 4 回")));
  assert.ok(!warnings.some((text) => text.includes("成分B を含む農薬の使用回数")));
  assert.ok(warnings.some((text) => text.includes("収穫の開始（03/25）まで 5 日")));
  // 作物名をまだ選んでいない品目は、何も言わない（当てはめの正誤は判定しない）
  assert.deepEqual(sprayWarnings({ ...base, dilution: 2000, groups: [group({ row: null })], countsOf: () => none }), []);
});

test("作物名と使い方の選択: 写しから読む、前回の選択を入れる", () => {
  // 品目ごとに選んだ写し（品目の名前で探す）と、区画で選んだ写し（まとまりの名前で探す）
  const perGroup = { rows: [{ crop_name: "リーフレタス", group: "リーフレタス（マルチ）", crop: "非結球レタス", target: "アブラムシ類", method: "散布" }] };
  assert.deepEqual(standardChoice(perGroup, { cropName: "リーフレタス" }), { crop: "非結球レタス", use_key: "アブラムシ類|散布" });
  assert.equal(standardChoice(perGroup, { cropName: "キャベツ" }), null);
  const block = { rows: [{ crop_name: "", group: "区画1", crop: "野菜類", target: "一年生雑草", method: "全面土壌散布" }] };
  assert.deepEqual(standardChoice(block, { groupName: "区画1" }), { crop: "野菜類", use_key: "一年生雑草|全面土壌散布" });
  // 品目ごとに選ぶ前の写し（使い方を一番上に持つ）
  const old = { target: "ネキリムシ類", method: "土壌混和", rows: [{ crop_name: "リーフレタス", crop: "レタス" }] };
  assert.deepEqual(standardChoice(old, { cropName: "リーフレタス" }), { crop: "レタス", use_key: "ネキリムシ類|土壌混和" });
  assert.equal(standardChoice(null, { cropName: "リーフレタス" }), null);
  // 適用病害虫が空の登録（展着剤の「添加」など）は、空のまま選んだものとして読む
  const adjuvant = { rows: [{ crop_name: "大根", group: "大根（マルチ）", crop: "野菜類", target: "", method: "添加" }] };
  assert.deepEqual(standardChoice(adjuvant, { cropName: "大根" }), { crop: "野菜類", use_key: "|添加" });
  // 適用病害虫を写していない写しは、選んでいないものとして読む
  const noTarget = { rows: [{ crop_name: "大根", crop: "野菜類", method: "添加" }] };
  assert.deepEqual(standardChoice(noTarget, { cropName: "大根" }), { crop: "野菜類", use_key: "" });

  // この農薬（100）の使用基準の行
  const rows = [
    { crop: "非結球レタス", target: "アブラムシ類", method: "散布" },
    { crop: "非結球レタス", target: "ヨトウムシ", method: "散布" },
    { crop: "レタス", target: "アブラムシ類", method: "散布" },
    { crop: "野菜類(いちごを除く)", target: "ハダニ類", method: "散布" },
  ];
  const input = (regNo, crop, target) => ({ kind: "pesticide", reg_no: regNo, standard: { rows: [{ crop_name: "リーフレタス", crop, target, method: "散布" }] } });
  const log = (id, date, inputs) => ({ id, date, inputs });
  const where = { regNo: 100, cropName: "リーフレタス" };
  // 1. 同じ農薬の、いちばん新しい記録の選択（ほかの農薬の記録が新しくても）
  const logs = [
    log("a", "2026-09-01", [input(100, "レタス", "アブラムシ類")]),
    log("b", "2026-10-01", [input(100, "非結球レタス", "ヨトウムシ")]),
    log("c", "2026-10-10", [input(200, "野菜類(いちごを除く)", "ハダニ類")]),
  ];
  assert.deepEqual(previousChoice(logs, where, rows), { crop: "非結球レタス", use_key: "ヨトウムシ|散布" });
  // 直している記録の選択は使わない
  assert.deepEqual(previousChoice(logs, { ...where, excludeLogId: "b" }, rows), { crop: "レタス", use_key: "アブラムシ類|散布" });
  // 2. 同じ農薬の記録がなければ、その品目でいちばん新しく選んだ作物名（この農薬にあるときだけ。使い方は 1 つならそれ）
  assert.deepEqual(previousChoice([logs[2]], where, rows), { crop: "野菜類(いちごを除く)", use_key: "ハダニ類|散布" });
  assert.deepEqual(previousChoice([log("d", "2026-10-11", [input(300, "非結球レタス", "ナメクジ類")])], where, rows), { crop: "非結球レタス", use_key: "" });
  // この農薬にない作物名や、ほかの品目の選択は使わない
  assert.equal(previousChoice([log("e", "2026-10-12", [input(300, "だいこん", "アブラムシ類")])], where, rows), null);
  assert.equal(previousChoice(logs, { regNo: 100, cropName: "キャベツ" }, rows), null);
  // 適用病害虫が空の登録も、前回の選択を入れる
  const adjuvantRows = [{ crop: "野菜類", target: "", method: "添加" }];
  const adjuvantLog = log("f", "2026-11-04", [{ kind: "pesticide", reg_no: 400, standard: { rows: [{ crop_name: "リーフレタス", crop: "野菜類", target: "", method: "添加" }] } }]);
  assert.deepEqual(previousChoice([adjuvantLog], { regNo: 400, cropName: "リーフレタス" }, adjuvantRows), { crop: "野菜類", use_key: "|添加" });
});

test("使い方・適用病害虫の選択肢: 適用病害虫が空の登録は、指定なしと書く", () => {
  const input = {
    _uses: {
      rows: [
        { crop: "野菜類", target: "", method: "添加" },
        { crop: "野菜類", target: "アブラムシ類", method: "散布" },
        { crop: "だいこん", target: "アブラムシ類", method: "散布" },
      ],
    },
  };
  assert.deepEqual(useKeys(input, "野菜類"), [
    { key: "アブラムシ類|散布", label: "アブラムシ類／散布", method: "散布" },
    { key: "|添加", label: "添加（適用病害虫の指定なし）", method: "添加" },
  ]);
});

test("面積あたりの使用量（粒剤など）を読み、基準と比べる", () => {
  assert.deepEqual(parseUsage("6kg/10a"), { min: 6, max: 6, unit: "g" }); // 6 kg / 1000 ㎡ = 6 g/㎡
  assert.deepEqual(parseUsage("4～6kg/10a"), { min: 4, max: 6, unit: "g" });
  assert.deepEqual(parseUsage("500mL/10a"), { min: 0.5, max: 0.5, unit: "mL" });
  assert.deepEqual(parseUsage("1~2g/m2"), { min: 1, max: 2, unit: "g" });
  assert.deepEqual(parseUsage("原液として3リットル/10a"), { min: 3, max: 3, unit: "mL" });
  assert.deepEqual(parseUsage("100mL/10a(少量散布)"), { min: 0.1, max: 0.1, unit: "mL" });
  assert.deepEqual(parseUsage("3~6kg/10a(3~6g/株)"), { min: 3, max: 6, unit: "g" });
  for (const text of ["1000倍", "2g/株", "<圃場>1穴当り1mL", "原液", "", null]) {
    assert.equal(parseUsage(text), null, text);
  }
  // リーフレタス 2 畝（36.8 ㎡ ずつ）に 6kg/10a → 441.6 g。912 g は超える
  const row = { dilution_text: "6kg/10a" };
  const groups = [{ area: 36.8, row }, { area: 36.8, row }];
  const range = usageRange(groups);
  assert.deepEqual([range.min.toFixed(1), range.max.toFixed(1), range.unit], ["441.6", "441.6", "g"]);
  assert.deepEqual(usageWarnings({ amount: 912, unit: "g", groups }), ["使用量 912 g は、この面積の基準（441.6 g）を超えます"]);
  assert.deepEqual(usageWarnings({ amount: 0.44, unit: "kg", groups }), []);
  assert.deepEqual(usageWarnings({ amount: 700, unit: "g", groups: [{ area: 100, row: { dilution_text: "4~6kg/10a" } }] }), [
    "使用量 700 g は、この面積の基準（400 g〜600 g）を超えます",
  ]);
  // 少なく使う分には言わない
  assert.deepEqual(usageWarnings({ amount: 100, unit: "g", groups: [{ area: 100, row: { dilution_text: "4~6kg/10a" } }] }), []);
  // 面積あたりでない基準や、g と mL の違いは比べない
  assert.deepEqual(usageWarnings({ amount: 912, unit: "mL", groups }), []);
  assert.equal(usageRange([{ area: 36.8, row }, { area: 10, row: { dilution_text: "1000倍" } }]), null);
  assert.equal(formatAmount(1234, "g"), "1.2 kg");
});

test("初めの希釈倍率は、下限のうちいちばん大きいもの", () => {
  assert.equal(defaultDilution([{ dilution_min: 1000 }, { dilution_min: 2000 }, null]), 2000);
  assert.equal(defaultDilution([{ dilution_min: null }]), null);
});

// 以下は、Mutation testing（stryker.config.json）で、テストが気づかなかった書き換えを確かめる

test("防除の指摘の境目: 基準ちょうどは言わない。超えたら言う", () => {
  const none = { products: new Map(), ingredients: new Map() };
  const base = { date: "2026-03-20", regNo: 100, ingredients: ["成分A", "成分B"], countsOf: () => none };
  const group = (extra) => ({ name: "レタス", area: 100, liters: 0, row: useRow, plantings: [{ id: "p1", harvestStart: "2026-04-10" }], ...extra });
  const about = (word, list) => list.filter((text) => text.includes(word));
  // 希釈倍率。下限（1000 倍）ちょうどは基準の中
  assert.deepEqual(about("希釈倍率", sprayWarnings({ ...base, dilution: 1000, groups: [group()] })), []);
  assert.deepEqual(about("希釈倍率", sprayWarnings({ ...base, dilution: 999, groups: [group()] })), ["レタス: 希釈倍率 999 倍は、基準（1000 倍以上）より濃くなります"]);
  // 希釈倍率を入れていない、または、基準に希釈倍率がない（粒剤など）ときは比べない
  assert.deepEqual(about("希釈倍率", sprayWarnings({ ...base, dilution: null, groups: [group()] })), []);
  assert.deepEqual(about("希釈倍率", sprayWarnings({ ...base, dilution: 0, groups: [group()] })), []);
  assert.deepEqual(about("希釈倍率", sprayWarnings({ ...base, dilution: 500, groups: [group({ row: { ...useRow, dilution_min: null } })] })), []);
  // 散布液量。100 ㎡ に 10 L は 10 a あたり 100 L（下限ちょうど）、30 L は 300 L（上限ちょうど）
  const liquid = (extra) => about("散布液量", sprayWarnings({ ...base, dilution: 2000, groups: [group(extra)] }));
  assert.deepEqual(liquid({ liters: 10 }), []);
  assert.deepEqual(liquid({ liters: 30 }), []);
  assert.deepEqual(liquid({ liters: 31 }), ["レタス: 散布液量が 10 a あたり 310 L で、基準（100〜300 L）の外です"]);
  assert.deepEqual(liquid({ liters: 9.9 }), ["レタス: 散布液量が 10 a あたり 99 L で、基準（100〜300 L）の外です"]);
  // 面積がない、散布液量の基準がない（粒剤など）ときは比べない
  assert.deepEqual(liquid({ liters: 5, area: 0 }), []);
  assert.deepEqual(liquid({ liters: 5, row: { ...useRow, liquid_min: null, liquid_max: null } }), []);
  // 使用時期。収穫の開始まで 7 日（収穫 7 日前まで）ちょうどは満たす
  const harvest = (start) => about("使用時期", sprayWarnings({ ...base, dilution: 2000, groups: [group({ plantings: [{ id: "p1", harvestStart: start }] })] }));
  assert.deepEqual(harvest("2026-03-27"), []);
  assert.deepEqual(harvest("2026-03-26"), ["レタス: 収穫の開始（03/26）まで 6 日で、使用時期（収穫 7 日前まで）を満たしません"]);
  assert.deepEqual(harvest(null), []);
});

test("防除の指摘: まとまりに作付が 2 つ以上あれば、回数はいちばん多い作付、収穫はいちばん早い作付で言う", () => {
  const counts = {
    p1: { products: new Map([["100", 1]]), ingredients: new Map([["成分A", 1]]) },
    p2: { products: new Map([["100", 3]]), ingredients: new Map([["成分A", 3], ["成分B", 2]]) },
    p3: { products: new Map(), ingredients: new Map() },
  };
  const plantings = [
    { id: "p3", harvestStart: null },
    { id: "p2", harvestStart: "2026-04-10" },
    { id: "p1", harvestStart: "2026-03-24" },
  ];
  const warnings = sprayWarnings({
    date: "2026-03-20",
    dilution: 2000,
    regNo: 100,
    ingredients: ["成分A", "成分B"],
    groups: [{ name: "レタス", area: 100, liters: 0, row: useRow, plantings }],
    countsOf: (id) => counts[id],
  });
  assert.ok(warnings.includes("レタス: 本剤の使用回数が、この防除で 4 回になり、上限（3 回）を超えます"));
  assert.ok(warnings.includes("レタス: 成分A を含む農薬の使用回数が、この防除で 4 回になり、上限（3 回）を超えます"));
  assert.ok(warnings.includes("レタス: 成分B を含む農薬の使用回数が、この防除で 3 回になり、上限（2 回）を超えます"));
  assert.ok(warnings.includes("レタス: 収穫の開始（03/24）まで 4 日で、使用時期（収穫 7 日前まで）を満たしません"));
});

test("この防除が何回目か: 作付ごとの回数のうち、いちばん多いものに 1 を足す。作付がなければ 1 回目", () => {
  const counts = {
    p1: { products: new Map([["100", 1]]), ingredients: new Map([["成分A", 1]]) },
    p2: { products: new Map([["100", 3]]), ingredients: new Map([["成分A", 3], ["成分B", 2]]) },
  };
  const countsOf = (id) => counts[id];
  assert.deepEqual(sprayCounts({ regNo: 100, ingredients: ["成分A", "", "成分B"], plantingIds: ["p1", "p2"], countsOf }), { product: 4, ingredients: [4, null, 3] });
  assert.deepEqual(sprayCounts({ regNo: "100", ingredients: ["成分A"], plantingIds: ["p1"], countsOf }), { product: 2, ingredients: [2] });
  assert.deepEqual(sprayCounts({ regNo: 200, ingredients: ["成分C"], plantingIds: ["p2"], countsOf }), { product: 1, ingredients: [1] });
  assert.deepEqual(sprayCounts({ regNo: 100, ingredients: ["成分A", ""], plantingIds: [], countsOf }), { product: 1, ingredients: [1, null] });
  assert.deepEqual(sprayCounts({ regNo: 100, plantingIds: ["p1"], countsOf }), { product: 2, ingredients: [] });
  // 作付のないまとまりは 1 回目なので、回数の上限は超えない。総使用回数の条件は知らせる
  assert.deepEqual(
    sprayWarnings({ date: "2026-03-20", dilution: 2000, regNo: 100, ingredients: ["成分A", "成分B"], groups: [{ name: "区画1", area: 100, liters: 0, row: useRow, plantings: [] }], countsOf }),
    ["区画1: 成分B の総使用回数には条件があります。確かめてください: 2回以内(定植後は1回以内)"]
  );
});

test("まとまりの面積の基準の量: 散布液量の基準があれば基準散布量（L）、なければ面積あたりの使用量", () => {
  assert.deepEqual(areaStandard(useRow, 100), { kind: "liquid", min: 10, max: 30, unit: "L" });
  assert.deepEqual(areaStandard({ ...useRow, liquid_min: 0, liquid_max: 50 }, 100), { kind: "liquid", min: 0, max: 5, unit: "L" });
  assert.deepEqual(areaStandard({ dilution_text: "4~6kg/10a", liquid_min: null }, 50), { kind: "usage", min: 200, max: 300, unit: "g" });
  assert.deepEqual(areaStandard({ dilution_text: "500mL/10a" }, 100), { kind: "usage", min: 50, max: 50, unit: "mL" });
  assert.equal(areaStandard({ dilution_text: "1000倍", liquid_min: null }, 100), null);
  assert.equal(areaStandard(useRow, 0), null);
  assert.equal(areaStandard(null, 100), null);
});

// 以下は、農薬の計算の関数（`// mutator-critical`）で、テストが気づかなかった書き換えを確かめる

test("農薬の使用回数の表: 写しにその作物の行がない記録、上限の欄がない古い写し、行も成分もない写しも読む", () => {
  const input = (standard, extra = {}) => ({ kind: "pesticide", reg_no: "100", name: "剤100", standard, ...extra });
  // 写しに、レタスの行がない（ほかの品目で選んだ）。上限はわからない
  const other = usageTable([spray("s1", "2026-03-01", ["p1"], [input({ product: "剤100", ingredients: ["成分A", "成分B"], rows: [{ ...useRow, crop_name: "キャベツ" }] })])], "p1", "レタス");
  assert.deepEqual(other.products, [{ reg_no: "100", count: 1, name: "剤100", max: null, ingredients: ["成分A", "成分B"] }]);
  assert.deepEqual(other.ingredients, [
    { name: "成分A", count: 1, max: null, condition: "" },
    { name: "成分B", count: 1, max: null, condition: "" },
  ]);
  // 有効成分ごとの上限と条件の欄がない、古い写し
  const old = usageTable([spray("s1", "2026-03-01", ["p1"], [input({ product: "剤100", ingredients: ["成分A"], rows: [{ crop_name: "レタス", crop: "レタス", times_max: 2 }] })])], "p1", "レタス");
  assert.deepEqual(old.products[0].max, 2);
  assert.deepEqual(old.ingredients, [{ name: "成分A", count: 1, max: null, condition: "" }]);
  // 行のない写し、有効成分のない写し
  assert.equal(usageTable([spray("s1", "2026-03-01", ["p1"], [input({ product: "剤100", ingredients: ["成分A"] })])], "p1", "レタス").products[0].max, null);
  const bare = usageTable([spray("s1", "2026-03-01", ["p1"], [input({ product: "剤100", rows: [useRow] })])], "p1", "レタス");
  assert.deepEqual(bare.products, [{ reg_no: "100", count: 1, name: "剤100", max: 3, ingredients: [] }]);
  assert.deepEqual(bare.ingredients, []);
  assert.deepEqual([...pesticideCounts([spray("s1", "2026-03-01", ["p1"], [input({ product: "剤100", rows: [useRow] })])], "p1").ingredients.entries()], []);
});

test("農薬の使用回数の表: 上限は、いちばん新しい写しの、その作物の行。肥料と、登録番号のない農薬の写しは使わない", () => {
  const input = (rows, extra = {}) => ({ kind: "pesticide", reg_no: "100", name: "剤100", standard: { product: "剤100", ingredients: ["成分A"], rows }, ...extra });
  const logs = [
    spray("s1", "2026-03-01", ["p1"], [input([useRow])]),
    // 新しい写しには、キャベツの行が先にある
    spray("s2", "2026-03-05", ["p1"], [input([{ ...useRow, crop_name: "キャベツ", times_max: 1, total_max: [1] }, { ...useRow, times_max: 5, total_max: [4] }])]),
  ];
  const table = usageTable(logs, "p1", "レタス");
  assert.equal(table.products[0].max, 5);
  assert.equal(table.ingredients[0].max, 4);
  // さらに新しい記録の、肥料と、登録番号のない農薬（名前を手で入れた）の写しは、上限に使わない
  const noisy = [
    ...logs,
    spray("s3", "2026-03-09", ["p1"], [
      input([{ ...useRow, times_max: 9, total_max: [9] }], { kind: "fertilizer", name: "肥料" }),
      input([{ ...useRow, times_max: 9, total_max: [9] }], { reg_no: null, name: "手で入れた農薬" }),
    ]),
  ];
  const kept = usageTable(noisy, "p1", "レタス");
  assert.deepEqual(kept.products.map((item) => [item.reg_no, item.count, item.max]), [["100", 2, 5]]);
  assert.deepEqual(kept.ingredients.map((item) => [item.name, item.count, item.max]), [["成分A", 2, 4]]);
});

test("収穫してよい最初の日: 写しのない記録、行のない写し、その作物の行のない写しは使わない", () => {
  const logs = [
    spray("a", "2026-03-10", ["p1"], [{ kind: "pesticide", reg_no: "700", name: "手で入れた農薬" }]),
    spray("b", "2026-03-11", ["p1"], [{ kind: "pesticide", reg_no: "701", standard: { product: "剤701" } }]),
    spray("c", "2026-03-12", ["p1"], [{ kind: "pesticide", reg_no: "702", standard: { rows: [{ ...useRow, crop_name: "キャベツ" }] } }]),
  ];
  assert.equal(firstHarvestDay(logs, "p1", "レタス"), null);
  assert.equal(firstHarvestDay([...logs, spray("d", "2026-03-01", ["p1"], [pesticide(100, ["成分A", ""])])], "p1", "レタス"), "2026-03-08");
});

test("防除の指摘: 収穫のいちばん早い作付は、並びの途中にあっても選ぶ。数えない成分と、成分を渡さないときは、条件を言わない", () => {
  const none = { products: new Map(), ingredients: new Map() };
  const base = { date: "2026-03-20", dilution: 2000, regNo: 100, countsOf: () => none };
  const group = (extra) => ({ name: "レタス", area: 100, liters: 0, row: useRow, plantings: [{ id: "p1", harvestStart: null }], ...extra });
  const plantings = [
    { id: "p1", harvestStart: "2026-03-24" },
    { id: "p2", harvestStart: "2026-04-10" },
    { id: "p3", harvestStart: null },
  ];
  assert.ok(sprayWarnings({ ...base, ingredients: ["成分A"], groups: [group({ plantings })] }).includes("レタス: 収穫の開始（03/24）まで 4 日で、使用時期（収穫 7 日前まで）を満たしません"));
  // 1 番目の成分は数えない（空）。その位置の条件は言わない
  const row = { ...useRow, totals: ["1回(定植前)", "2回以内(定植後は1回以内)"] };
  assert.deepEqual(sprayWarnings({ ...base, ingredients: ["", "成分B"], groups: [group({ row })] }), [
    "レタス: 成分B の総使用回数には条件があります。確かめてください: 2回以内(定植後は1回以内)",
  ]);
  assert.deepEqual(sprayWarnings({ ...base, groups: [group({ row })] }), []);
});

test("面積あたりの使用量の読み方: 2 桁の上限、空白、小数の面積。まとまりがなければ基準はない", () => {
  assert.deepEqual(parseUsage("4~12kg/10a"), { min: 4, max: 12, unit: "g" });
  assert.deepEqual(parseUsage("6 kg/10a"), { min: 6, max: 6, unit: "g" });
  assert.deepEqual(parseUsage("4 ~ 6 kg / 10a"), { min: 4, max: 6, unit: "g" }); // 空白が何か所あっても読む
  assert.deepEqual(parseUsage("5g/1.25m2"), { min: 4, max: 4, unit: "g" });
  assert.equal(usageRange([]), null);
});

test("前回の選択: 区画で選んだ記録、同じ日の記録の入れた順、肥料の写し、登録から消えた使い方", () => {
  const rows = [
    { crop: "野菜類", target: "一年生雑草", method: "全面土壌散布" },
    { crop: "レタス", target: "アブラムシ類", method: "散布" },
    { crop: "非結球レタス", target: "アブラムシ類", method: "散布" },
    { crop: "非結球レタス", target: "ヨトウムシ", method: "散布" },
  ];
  // 区画で選んだ記録は、区画の名前で探す
  const block = { id: "k", date: "2026-10-01", inputs: [{ kind: "pesticide", reg_no: 100, standard: { rows: [{ crop_name: "", group: "区画1", crop: "野菜類", target: "一年生雑草", method: "全面土壌散布" }] } }] };
  assert.deepEqual(previousChoice([block], { regNo: 100, groupName: "区画1" }, rows), { crop: "野菜類", use_key: "一年生雑草|全面土壌散布" });
  const input = (crop, target, extra = {}) => ({ kind: "pesticide", reg_no: 100, standard: { rows: [{ crop_name: "リーフレタス", crop, target, method: "散布" }] }, ...extra });
  const where = { regNo: 100, cropName: "リーフレタス" };
  // 同じ日の記録は、後に入れたほう。届く順によらない
  const early = { id: "a", date: "2026-10-01", created_at: "2026-10-01T08:00:00Z", inputs: [input("レタス", "アブラムシ類")] };
  const late = { id: "b", date: "2026-10-01", created_at: "2026-10-01T09:00:00Z", inputs: [input("非結球レタス", "ヨトウムシ")] };
  assert.deepEqual(previousChoice([early, late], where, rows), { crop: "非結球レタス", use_key: "ヨトウムシ|散布" });
  assert.deepEqual(previousChoice([late, early], where, rows), { crop: "非結球レタス", use_key: "ヨトウムシ|散布" });
  // 新しい記録の肥料の写しは使わない
  const fertilizer = { id: "f", date: "2026-10-05", inputs: [input("非結球レタス", "ヨトウムシ", { kind: "fertilizer" })] };
  assert.deepEqual(previousChoice([fertilizer, early], where, rows), { crop: "レタス", use_key: "アブラムシ類|散布" });
  // 前回の使い方が、いまの登録にない
  assert.deepEqual(previousChoice([{ id: "g", date: "2026-10-01", inputs: [input("レタス", "ハダニ類")] }], where, rows), { crop: "レタス", use_key: "" });
});

test("農薬の使用回数に、肥料と、登録番号のない農薬（名前を手で入れた）は数えない", () => {
  const logs = [
    spray("s1", "2026-03-01", ["p1"], [
      { kind: "fertilizer", reg_no: "F1", name: "肥料", standard: { ingredients: ["成分A"] } },
      { kind: "pesticide", reg_no: null, name: "手で入れた農薬", standard: { ingredients: ["成分B"] } },
    ]),
    { id: "s2", date: "2026-03-02" },
    spray("s3", "2026-03-03", ["p1"], [{ kind: "pesticide", reg_no: "100", name: "剤100" }]),
  ];
  const counts = pesticideCounts(logs, "p1");
  assert.deepEqual([...counts.products.entries()], [["100", 1]]);
  assert.deepEqual([...counts.ingredients.entries()], []);
});

test("収穫してよい最初の日: その作物の行の使用時期で、いちばん遅い日。ほかの作物の行や肥料は使わない", () => {
  // 記録は新しい順に届く。3/15 + 7 日 と 3/1 + 7 日のうち、遅いほう
  const newer = spray("n", "2026-03-15", ["p1"], [pesticide(100, ["成分A", ""])]);
  const older = spray("o", "2026-03-01", ["p1"], [pesticide(100, ["成分A", ""])]);
  assert.equal(firstHarvestDay([newer, older], "p1", "レタス"), "2026-03-22");
  // 写しに、ほかの作物の行が先にあっても、レタスの行（14 日前まで）を使う
  const rows = [{ ...useRow, crop_name: "キャベツ", preharvest_days: 30 }, { ...useRow, preharvest_days: 14 }];
  const other = spray("c", "2026-03-10", ["p1"], [{ kind: "pesticide", reg_no: "500", standard: { rows } }]);
  assert.equal(firstHarvestDay([other], "p1", "レタス"), "2026-03-24");
  // 対象の作付が 2 つ以上ある記録も数える
  assert.equal(firstHarvestDay([spray("m", "2026-03-20", ["p2", "p1"], [pesticide(100, ["成分A", ""])])], "p1", "レタス"), "2026-03-27");
  // 肥料と、使用時期の決まりのない行は使わない
  const skipped = spray("f", "2026-03-30", ["p1"], [
    { kind: "fertilizer", standard: { rows: [useRow] } },
    { kind: "pesticide", reg_no: "600", standard: { rows: [{ ...useRow, preharvest_days: null }] } },
  ]);
  assert.equal(firstHarvestDay([older, skipped], "p1", "レタス"), "2026-03-08");
});

test("農薬の使用回数の表: その作付の記録だけを、その作物の行で読む。上限と条件は新しい記録の写し", () => {
  const input = (regNo, name, standard) => ({ kind: "pesticide", reg_no: regNo, name, standard });
  const cabbage = { ...useRow, crop_name: "キャベツ", times_max: 1, total_max: [1, 1], totals: ["1回以内", "1回以内(定植時)"] };
  const logs = [
    // ほかの作付の、もっと新しい記録（上限も名前も違う）
    spray("x", "2026-04-01", ["p9"], [input("100", "他", { product: "他の名", ingredients: ["成分A", "成分B"], rows: [{ ...useRow, times_max: 9, total_max: [9, 9] }] })]),
    // 写しに、キャベツの行が先にある
    spray("s1", "2026-03-01", ["p1"], [input("100", "剤100", { product: "剤100", ingredients: ["成分A", "成分B"], rows: [cabbage, useRow] })]),
    // 新しい記録の写しには、成分B の条件がない
    spray("s2", "2026-03-05", ["p1"], [input("100", "剤100", { product: "剤100", ingredients: ["成分A", "成分B"], rows: [{ ...useRow, totals: ["3回以内", "2回以内"] }] })]),
    // 写しのない、もっと新しい記録（名前を手で入れ直した）は、上限を消さない
    spray("s3", "2026-03-09", ["p1"], [input("100", "剤100（手入力）", null)]),
  ];
  const table = usageTable(logs, "p1", "レタス");
  assert.deepEqual(table.products, [{ reg_no: "100", count: 3, name: "剤100", max: 3, ingredients: ["成分A", "成分B"] }]);
  assert.deepEqual(table.ingredients, [
    { name: "成分A", count: 2, max: 3, condition: "" },
    { name: "成分B", count: 2, max: 2, condition: "" },
  ]);
  // 写しに製品名がなければ、記録に入れた名前
  const unnamed = usageTable([spray("s4", "2026-03-01", ["p1"], [input("200", "記録の名前", { ingredients: ["成分C"], rows: [useRow] })])], "p1", "レタス");
  assert.equal(unnamed.products[0].name, "記録の名前");
});

test("量の単位をそろえる、読みやすく書く、面積あたりの使用量を読む", () => {
  assert.deepEqual(toBaseAmount(2, "kg"), { value: 2000, unit: "g" });
  assert.deepEqual(toBaseAmount("0.5", "L"), { value: 500, unit: "mL" });
  for (const amount of [null, undefined, "", "abc"]) {
    assert.equal(toBaseAmount(amount, "g"), null, String(amount));
  }
  assert.equal(toBaseAmount(3, "個"), null);
  assert.equal(formatAmount(1500, "mL"), "1.5 L");
  assert.equal(formatAmount(999, "mL"), "999 mL");
  assert.deepEqual(parseUsage("500ml/10a"), { min: 0.5, max: 0.5, unit: "mL" });
  assert.deepEqual(parseUsage("1.25~2.75kg/10a"), { min: 1.25, max: 2.75, unit: "g" });
  assert.deepEqual(parseUsage("0.25kg/a"), { min: 2.5, max: 2.5, unit: "g" });
  assert.equal(parseUsage("約6kg/10a"), null);
  assert.equal(parseUsage("6kg/10a当たり"), null);
  // g と mL のまとまりが混ざれば、合計しない。基準を出せなければ、量を比べない
  const mixed = [{ area: 10, row: { dilution_text: "6kg/10a" } }, { area: 10, row: { dilution_text: "500mL/10a" } }];
  assert.equal(usageRange(mixed), null);
  assert.deepEqual(usageWarnings({ amount: 10, unit: "g", groups: mixed }), []);
  assert.deepEqual(usageWarnings({ amount: "", unit: "g", groups: [{ area: 100, row: { dilution_text: "6kg/10a" } }] }), []);
});

test("作物名と使い方の選択: 区画の名前で探す。同じ日の記録は後に入れたほう。品目の選択は、いちばん新しい記録のもの", () => {
  const block = {
    rows: [
      { crop_name: "", group: "区画2", crop: "果樹類", target: "一年生雑草", method: "全面土壌散布" },
      { crop_name: "", group: "区画1", crop: "野菜類", target: "一年生雑草", method: "全面土壌散布" },
    ],
  };
  assert.deepEqual(standardChoice(block, { groupName: "区画1" }), { crop: "野菜類", use_key: "一年生雑草|全面土壌散布" });

  const rows = [
    { crop: "非結球レタス", target: "アブラムシ類", method: "散布" },
    { crop: "非結球レタス", target: "ヨトウムシ", method: "散布" },
    { crop: "レタス", target: "アブラムシ類", method: "散布" },
  ];
  const input = (regNo, crop, target) => ({ kind: "pesticide", reg_no: regNo, standard: { rows: [{ crop_name: "リーフレタス", crop, target, method: "散布" }] } });
  const where = { regNo: 100, cropName: "リーフレタス" };
  // 同じ日の記録は、後に入れた（created_at の新しい）ほう
  const sameDay = [
    { id: "a", date: "2026-10-01", created_at: "2026-10-01T08:00:00Z", inputs: [input(100, "レタス", "アブラムシ類")] },
    { id: "b", date: "2026-10-01", created_at: "2026-10-01T09:00:00Z", inputs: [input(100, "非結球レタス", "ヨトウムシ")] },
  ];
  assert.deepEqual(previousChoice(sameDay, where, rows), { crop: "非結球レタス", use_key: "ヨトウムシ|散布" });
  // ほかの農薬の記録から選ぶときも、いちばん新しい記録の作物名
  const others = [
    { id: "c", date: "2026-10-10", inputs: [input(300, "レタス", "アブラムシ類")] },
    { id: "d", date: "2026-10-01", inputs: [input(300, "非結球レタス", "アブラムシ類")] },
  ];
  assert.deepEqual(previousChoice(others, where, rows), { crop: "レタス", use_key: "アブラムシ類|散布" });
});

test("日が重なる帯を、重なりのまとまりごとに上下の段に分ける", () => {
  const lanes = stackLanes([
    { start: "2026-03-01", end: "2026-03-02" }, // 畝立て
    { start: "2026-03-02", end: "2026-03-02" }, // 同じ日のマルチ張り
    { start: "2026-03-05", end: "2026-03-05" }, // 重ならない定植
    { start: "2026-03-10", end: "2026-03-20" }, // 収穫
    { start: "2026-03-12", end: "2026-03-12" }, // 収穫中の防除
    { start: "2026-03-15", end: "2026-03-15" }, // 収穫中の防除（上の段が空いている）
  ]);
  assert.deepEqual(lanes, [
    { lane: 0, lanes: 2 },
    { lane: 1, lanes: 2 },
    { lane: 0, lanes: 1 },
    { lane: 0, lanes: 2 },
    { lane: 1, lanes: 2 },
    { lane: 1, lanes: 2 },
  ]);
  assert.deepEqual(stackLanes([]), []);
});

test("工程表の帯の置き方。上下に分けるのは、1 日の作業どうしが同じ日に重なるときだけ", () => {
  const brief = (bars) => bars.map((bar) => [bar.item, bar.start.slice(5), bar.end.slice(5), bar.lane, bar.lanes, bar.cutStart, bar.cutEnd]);
  // 1 日のマルチ張り（6/1）と、同じ日に始まる 5 日の定植（6/1〜6/5）: 6/1 はマルチ張り、定植は 6/2〜6/5 を普通の高さで
  assert.deepEqual(brief(layoutBars([{ start: "2027-06-01", end: "2027-06-01" }, { start: "2027-06-01", end: "2027-06-05" }])), [
    [0, "06-01", "06-01", 0, 1, false, false],
    [1, "06-02", "06-05", 0, 1, true, false],
  ]);
  // 同じ日に 1 日の作業が 2 つ（畝立てとマルチ張り）なら、その日の中だけ上下に分ける
  assert.deepEqual(brief(layoutBars([{ start: "2027-06-01", end: "2027-06-01" }, { start: "2027-06-01", end: "2027-06-01" }, { start: "2027-06-02", end: "2027-06-04" }])), [
    [0, "06-01", "06-01", 0, 2, false, false],
    [1, "06-01", "06-01", 1, 2, false, false],
    [2, "06-02", "06-04", 0, 1, false, false],
  ]);
  // 収穫（6/10〜6/20）の途中の 1 日の防除（6/15）: 収穫の帯は防除の日の前後に分かれる
  assert.deepEqual(brief(layoutBars([{ start: "2027-06-10", end: "2027-06-20" }, { start: "2027-06-15", end: "2027-06-15" }])), [
    [0, "06-10", "06-14", 0, 1, false, true],
    [0, "06-16", "06-20", 0, 1, true, false],
    [1, "06-15", "06-15", 0, 1, false, false],
  ]);
  // 何日かの作業どうしが重なるときは、行の全部を上下に分ける（どの帯も隠れないように）
  assert.deepEqual(brief(layoutBars([{ start: "2027-06-01", end: "2027-06-03" }, { start: "2027-06-03", end: "2027-06-05" }])), [
    [0, "06-01", "06-03", 0, 2, false, false],
    [1, "06-03", "06-05", 1, 2, false, false],
  ]);
  // 2 日の作業の両日に 1 日の作業があって、全部の日が埋まるときも、上下に分ける
  assert.equal(layoutBars([{ start: "2027-06-01", end: "2027-06-02" }, { start: "2027-06-01", end: "2027-06-01" }, { start: "2027-06-02", end: "2027-06-02" }]).every((bar) => bar.start === "2027-06-01" || bar.lanes >= 1), true);
  assert.equal(layoutBars([{ start: "2027-06-01", end: "2027-06-02" }, { start: "2027-06-01", end: "2027-06-01" }, { start: "2027-06-02", end: "2027-06-02" }]).length, 3);
  assert.deepEqual(layoutBars([]), []);
});

test("資材の文: 1 穴あたりの量で決めたものは、1 穴の量も書く", () => {
  assert.equal(inputText({ kind: "fertilizer", name: "化成肥料", amount: 2468, unit: "g", per_hole: 2 }), "化成肥料 2468 g（1 穴 2 g）");
  // 量が kg なら 1 穴は g、L なら mL
  assert.equal(inputText({ kind: "fertilizer", name: "化成肥料", amount: 2.468, unit: "kg", per_hole: 2 }), "化成肥料 2.468 kg（1 穴 2 g）");
  assert.equal(inputText({ kind: "fertilizer", name: "液肥", amount: 1.5, unit: "L", per_hole: 5 }), "液肥 1.5 L（1 穴 5 mL）");
  assert.equal(inputText({ kind: "fertilizer", name: "化成肥料", amount: 20, unit: "kg", per_hole: null }), "化成肥料 20 kg");
  assert.equal(inputText({ kind: "fertilizer", name: "化成肥料", amount: 20, unit: "kg" }), "化成肥料 20 kg");
  // DB の数は文字で届くことがある
  assert.equal(inputText({ kind: "pesticide", name: "試験粒剤", method: "植穴処理", amount: 2468, unit: "g", per_hole: "2.0" }), "試験粒剤 植穴処理 1 穴 2 g");
});

test("株の手入れの仕様の文に、株数の変動（符号つき）と理由を入れる", () => {
  assert.equal(specText("care", { items: ["抜き取り"], plant_change: -3, change_reason: "青枯病" }), "株数の変動 −3・変動の理由 青枯病");
  assert.equal(specText("care", { items: ["補植"], plant_change: 2 }), "株数の変動 +2");
  // DB の数は文字で届くことがある
  assert.equal(specText("care", { items: ["補植"], plant_change: "-1" }), "株数の変動 −1");
  assert.equal(specText("care", { plant_change: 0 }), "株数の変動 0");
  // 理由は文字の欄、変動は正負の整数の欄（画面の欄の種類と、保存するときの扱いが決まる）
  assert.deepEqual(
    SPEC_FIELDS.care.map(([key, , kind]) => [key, kind]),
    [["thin_gap_cm", undefined], ["plant_change", "signed"], ["change_reason", "text"]]
  );
});

test("仕様の文: 空・null・入れていないチェックは出さず、チェックは見出しだけを出す", () => {
  assert.equal(specText("plant", { plant_gap_cm: null, row_gap_cm: "", row_count: 3, staggered: false }), "条数 3");
  assert.equal(specText("plant", { row_count: 2, staggered: true }), "条数 2・千鳥");
  assert.equal(specText("care", { items: ["間引き"], thin_gap_cm: 30 }), "間引きで残した株間 30cm");
});

// 畝をなくす日 D（新しい区画へ引き継ぐ日）を 12/4 として見る
test("畝をなくせるか: D までの記録は認め、D より後の記録があればなくせない", () => {
  const plantings = [{ id: "p1", bed_id: "b1", seq: 1 }];
  const work = { id: "w1", planting_id: "p1", work_type: "ridge", seq: 1, plan_start: "2026-10-06", plan_end: "2026-10-06" };
  const log = (date, end_date = null, planting_id = "p1") => ({ id: `l${date}`, date, end_date, targets: [{ planting_id, work_id: null }] });
  const removal = (logs) => bedRemoval({ plantings, works: [work], logs, date: "2026-12-04" });
  // 計画に収穫がなく、収穫と残渣処理の記録が D まで（リーフレタスの例）
  assert.deepEqual(removal([log("2026-11-28", "2026-12-04"), log("2026-12-04")]), { last: null, future: [], cancel: [], later: { logs: [], works: [] } });
  // D より後まで続く記録、D より後の記録は、いちばん遅い終えた日を返す
  assert.equal(removal([log("2026-12-01", "2026-12-06"), log("2026-12-05")]).last, "2026-12-06");
  // ほかの作付の記録は見ない
  assert.equal(removal([log("2026-12-10", null, "p9")]).last, null);
  // 計画も記録もない作付
  assert.deepEqual(bedRemoval({ plantings, works: [], logs: [], date: "2026-12-04" }), { last: null, future: [], cancel: [], later: { logs: [], works: [] } });
});

test("畝をなくせるか: D より後に残る作付の工程作業の計画は取りやめにする。終えた作業、取りやめた作業、区画の作業、管理作業は取りやめない", () => {
  const plantings = [{ id: "p1", bed_id: "b1", seq: 1 }];
  const work = (id, type, start, end, extra = {}) => ({ id, planting_id: "p1", block_id: null, work_type: type, seq: 1, plan_start: start, plan_end: end, cancelled_on: null, ...extra });
  const works = [
    work("ridge", "ridge", "2026-10-06", "2026-10-06"),
    work("today", "care", "2026-12-04", "2026-12-04"), // D の作業は、古い畝の作業として残す
    work("harvest", "harvest", "2026-12-10", "2026-12-31"), // 収穫しないまま片付けた
    work("done", "spray", "2026-12-20", "2026-12-20"), // 計画は後だが、実績で D までに終えた
    work("gone", "spray", "2026-12-20", "2026-12-20", { cancelled_on: "2026-11-01" }),
    work("ship", "other", "2026-12-15", "2026-12-15"), // 畝を出たあとの出荷作業。取りやめずに残す
    work("shared", "harvest", "2026-12-10", "2026-12-31", { from_block: true }),
    { id: "other", planting_id: "p9", work_type: "harvest", seq: 1, plan_start: "2026-12-10", plan_end: "2026-12-31" },
  ];
  const logs = [{ id: "l1", date: "2026-12-02", end_date: null, finishes: true, targets: [{ planting_id: "p1", work_id: "done" }] }];
  const result = bedRemoval({ plantings, works, logs, date: "2026-12-04" });
  assert.deepEqual(result.cancel.map((item) => item.id), ["harvest"]);
  assert.deepEqual(result.later.works.map((item) => item.id), ["ship"]);
  // 返すのは元の作業（実績の日に置き換えた写しではない）
  assert.equal(result.cancel[0], works[2]);
  // 始めたが終えていない作業は、実績の日で見て、D より後まで続くなら取りやめにする
  const going = [work("harvest", "harvest", "2026-11-20", "2026-11-30")];
  const started = [{ id: "l2", date: "2026-11-20", end_date: "2026-12-06", finishes: false, targets: [{ planting_id: "p1", work_id: "harvest" }] }];
  assert.deepEqual(bedRemoval({ plantings, works: going, logs: [], date: "2026-12-04" }).cancel, []);
  assert.equal(bedRemoval({ plantings, works: going, logs: started, date: "2026-12-04" }).last, "2026-12-06");
});

test("畝をなくせるか: D より後に畝に入る作付（工程作業の最初の実績、なければ最初の計画が D より後）があればなくせない", () => {
  const plantings = [{ id: "p1", bed_id: "b1", seq: 1, crop_name: "大根" }, { id: "p2", bed_id: "b1", seq: 2, crop_name: "ニンジン" }];
  const work = (id, planting_id, start) => ({ id, planting_id, work_type: "ridge", seq: 1, plan_start: start, plan_end: start, cancelled_on: null });
  const run = (works, logs = []) => bedRemoval({ plantings, works, logs, date: "2026-12-04" }).future.map((item) => item.id);
  assert.deepEqual(run([work("a", "p1", "2026-10-01"), work("b", "p2", "2026-12-20")]), ["p2"]);
  // D に始まる作付は、もう始まっている
  assert.deepEqual(run([work("a", "p1", "2026-10-01"), work("b", "p2", "2026-12-04")]), []);
  // 計画は後でも、D までに記録があれば始まっている
  assert.deepEqual(run([work("b", "p2", "2026-12-20")], [{ id: "l", date: "2026-12-01", end_date: null, targets: [{ planting_id: "p2" }] }]), []);
  // D に記録があれば始まっている。D より後の記録だけなら、まだ始まっていない
  const at = (date) => [{ id: "l", date, end_date: null, targets: [{ planting_id: "p2" }] }];
  assert.deepEqual(run([work("b", "p2", "2026-12-20")], at("2026-12-04")), []);
  assert.deepEqual(run([work("b", "p2", "2026-12-20")], at("2026-12-20")), ["p2"]);
  // 作業が D の前と後にまたがる作付は、もう始まっている
  assert.deepEqual(run([work("a", "p2", "2026-12-01"), work("b", "p2", "2026-12-20")]), []);
  // 日付のある作業がない作付は、始まる日が分からないので止めない
  assert.deepEqual(run([]), []);
});

test("畝をなくせるか: 記録の対象のどれかがこの畝の作付なら見る。対象のない記録は見ない", () => {
  const plantings = [{ id: "p1", bed_id: "b1", seq: 1 }];
  const logs = [
    { id: "l1", date: "2026-12-10", end_date: null, targets: [{ planting_id: "p9" }, { planting_id: "p1" }] },
    { id: "l2", date: "2026-12-20", end_date: null },
  ];
  assert.equal(bedRemoval({ plantings, works: [], logs, date: "2026-12-04" }).last, "2026-12-10");
});

// 畝が入れ替わる日（古い畝をなくし、新しい畝ができる日）を 12/4 として、区画 A の畝 1・2 を、区画を引き直した区画 B の畝 3 に替える
const handover = () => {
  const rect = (x0, x1) => [[x0, 0], [x1, 0], [x1, 10], [x0, 10]];
  const D = "2026-12-04";
  return {
    D,
    blocks: [
      { id: "A", shape: rect(0, 10), start_date: null, end_date: D },
      { id: "B", shape: rect(0, 10), start_date: D, end_date: null },
      { id: "C", shape: rect(20, 30), start_date: D, end_date: null }, // 同じ日に始まるが、離れた区画
    ],
    beds: [
      { id: "b1", block_id: "A", seq: 1, shape: rect(1, 2), start_date: null, removed_on: D },
      { id: "b2", block_id: "A", seq: 2, shape: rect(5, 6), start_date: null, removed_on: D },
      { id: "b3", block_id: "B", seq: 1, shape: rect(1, 3), start_date: D, removed_on: null },
      { id: "b9", block_id: "C", seq: 1, shape: rect(21, 22), start_date: D, removed_on: null },
    ],
    plantings: [
      { id: "old", bed_id: "b1", seq: 1 },
      { id: "new", bed_id: "b3", seq: 1 },
      { id: "far", bed_id: "b9", seq: 1 },
    ],
  };
};
const ids = (items) => items.map((item) => item.id).sort();

test("入れ替わる日: 古い畝からも新しい畝からも、同じ日に入れ替わる畝と区画をまとめる。離れた区画は入れない", () => {
  const data = handover();
  for (const bed of ["b1", "b2", "b3"]) {
    const group = handoverGroup({ ...data, bed: data.beds.find((item) => item.id === bed) });
    assert.equal(group.date, data.D);
    assert.deepEqual([ids(group.oldBeds), ids(group.newBeds), ids(group.oldBlocks), ids(group.newBlocks)], [["b1", "b2"], ["b3"], ["A"], ["B"]], bed);
  }
  // 区画を引き直さず、なくした畝だけ（新しい畝はない）
  const alone = { ...data, blocks: [{ ...data.blocks[0], end_date: null }], beds: data.beds.slice(0, 2) };
  const group = handoverGroup({ ...alone, bed: alone.beds[0] });
  assert.deepEqual([ids(group.oldBeds), group.newBeds, group.oldBlocks, group.newBlocks], [["b1", "b2"], [], [], []]);
});

test("入れ替わる日を後ろへ: 新しい側に新しい日より前の記録があれば変えられない。新しい側の計画をずらした写しを返す", () => {
  const data = handover();
  const work = (id, planting_id, start, end, extra = {}) => ({ id, planting_id, block_id: null, work_type: "ridge", seq: 1, plan_start: start, plan_end: end, cancelled_on: null, ...extra });
  const works = [
    work("ridge", "new", "2026-12-05", "2026-12-05"),
    work("harvest", "new", "2026-12-20", "2026-12-31"),
    work("gone", "new", "2026-12-06", "2026-12-06", { cancelled_on: "2026-12-01" }),
    work("done", "new", "2026-12-04", "2026-12-04"),
    work("undated", "new", null, null),
    { ...work("till", null, "2026-12-04", "2026-12-04"), block_id: "B" }, // 新しい区画の作業
    { ...work("far", "far", "2026-12-05", "2026-12-05") },
    work("oldwork", "old", "2026-12-01", "2026-12-01"),
  ];
  const done = { id: "l1", date: "2026-12-04", end_date: null, targets: [{ planting_id: "new", work_id: "done", finishes: true }] };
  const change = (date, logs = []) => handoverChange({ ...data, works, logs, bed: data.beds[0], date });
  // 12/4 の記録（終えた作業）は、12/10 へ動かすとぶつかる
  assert.deepEqual(change("2026-12-10", [done]).problem, { kind: "new-log", date: "2026-12-04" });
  // 区画 B を対象にした記録もぶつかる。離れた区画の記録は見ない
  const blockLog = (block_id) => ({ id: `l${block_id}`, date: "2026-12-06", end_date: null, targets: [{ block_id, label: block_id }] });
  assert.deepEqual(change("2026-12-10", [blockLog("B")]).problem, { kind: "new-log", date: "2026-12-06" });
  assert.equal(change("2026-12-10", [blockLog("C")]).problem, null);
  // 新しい日と同じ日の記録は、新しい側のものとして認める
  assert.equal(change("2026-12-06", [{ ...blockLog("B") }]).problem, null);
  const result = change("2026-12-10");
  assert.equal(result.days, 6);
  assert.deepEqual(result.cancel, []);
  assert.deepEqual(
    result.shift.map((item) => [item.id, item.plan_start, item.plan_end]).sort(),
    [
      ["done", "2026-12-10", "2026-12-10"],
      ["harvest", "2026-12-26", "2027-01-06"],
      ["ridge", "2026-12-11", "2026-12-11"],
      ["till", "2026-12-10", "2026-12-10"],
    ]
  );
  // 同じ日なら何もしない
  assert.deepEqual(change(data.D), { group: result.group, days: 0, problem: null, cancel: [], later: { logs: [], works: [] }, shift: [] });
});

test("入れ替わる日を前へ: 古い側の記録と後の作付があれば変えられない。古い計画の作業は取りやめにする", () => {
  const data = handover();
  const works = [
    { id: "harvest", planting_id: "old", block_id: null, work_type: "harvest", seq: 1, plan_start: "2026-11-20", plan_end: "2026-12-03", cancelled_on: null },
    { id: "ridge", planting_id: "new", block_id: null, work_type: "ridge", seq: 1, plan_start: "2026-12-05", plan_end: "2026-12-05", cancelled_on: null },
  ];
  const change = (date, logs = [], more = []) => handoverChange({ ...data, works: [...works, ...more], logs, bed: data.beds[2], date });
  const result = change("2026-12-01");
  assert.equal(result.problem, null);
  assert.equal(result.days, -3);
  assert.deepEqual(ids(result.cancel), ["harvest"]);
  assert.deepEqual(result.shift.map((item) => item.plan_start), ["2026-12-02"]);
  // 古い作付に 12/2 の記録があれば、12/1 へは動かせない。12/2 へは動かせる
  const log = { id: "l1", date: "2026-12-02", end_date: null, targets: [{ planting_id: "old", work_id: null }] };
  assert.deepEqual(change("2026-12-01", [log]).problem, { kind: "old-log", date: "2026-12-02" });
  assert.equal(change("2026-12-02", [log]).problem, null);
  // 古い畝（畝 2）に、新しい日より後に始まる作付がある
  const late = { id: "late", planting_id: "late", block_id: null, work_type: "sow", seq: 1, plan_start: "2026-12-02", plan_end: "2026-12-02", cancelled_on: null };
  const withLate = { ...data, plantings: [...data.plantings, { id: "late", bed_id: "b2", seq: 1 }], works: [...works, late], logs: [], bed: data.beds[0], date: "2026-12-01" };
  assert.deepEqual(handoverChange(withLate).problem, { kind: "future", plantings: [withLate.plantings[3]] });
});

test("入れ替わる日: 古い畝ができる日より前、新しい畝をなくす日より後へは動かせない", () => {
  const data = handover();
  data.beds[1].start_date = "2026-10-01";
  data.blocks[1].end_date = "2027-03-01";
  const change = (date) => handoverChange({ ...data, works: [], logs: [], bed: data.beds[0], date }).problem;
  assert.deepEqual(change("2026-10-01"), { kind: "order", side: "old", limit: "2026-10-01" });
  assert.equal(change("2026-10-02"), null);
  assert.deepEqual(change("2027-03-01"), { kind: "order", side: "new", limit: "2027-03-01" });
  assert.equal(change("2027-02-28"), null);
});

test("入れ替わる日: 足した畝から、また足せる畝をたどる。古い区画は古い畝のある区画、新しい区画は新しい畝のある区画か古い区画と重なる区画", () => {
  const rect = (x0, x1, y0 = 0, y1 = 10) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const D = "2026-12-04";
  const blocks = [
    { id: "A", shape: rect(0, 10), start_date: null, end_date: D },
    { id: "A2", shape: rect(0, 10, 20, 30), start_date: null, end_date: D },
    { id: "E", shape: rect(50, 60), start_date: null, end_date: D }, // 同じ日に終えるが、入れ替わる畝がない
    { id: "B", shape: rect(0, 10, 5, 25), start_date: D, end_date: null },
    { id: "B2", shape: rect(0, 10, -5, 3), start_date: D, end_date: null }, // 畝はまだないが、A と重なる
    { id: "F", shape: rect(70, 80), start_date: D, end_date: null }, // 同じ日に始まるが、離れている
  ];
  // 並びの先にある畝は、あとの畝を足してから足せる（o3 は o2 と同じ区画、n2 は n1 と同じ区画）
  const beds = [
    { id: "o3", block_id: "A2", shape: rect(8, 9, 26, 29), start_date: null, removed_on: D },
    { id: "n2", block_id: "B", shape: rect(5, 6, 11, 14), start_date: D, removed_on: null },
    { id: "b1", block_id: "A", shape: rect(1, 2, 6, 9), start_date: null, removed_on: D },
    { id: "n1", block_id: "B", shape: rect(1, 2, 8, 22), start_date: D, removed_on: null },
    { id: "o2", block_id: "A2", shape: rect(1, 2, 21, 24), start_date: null, removed_on: D },
    { id: "e1", block_id: "E", shape: rect(51, 52), start_date: null, removed_on: D },
  ];
  const group = handoverGroup({ blocks, beds, bed: beds[2] });
  assert.deepEqual([ids(group.oldBeds), ids(group.newBeds), ids(group.oldBlocks), ids(group.newBlocks)], [["b1", "o2", "o3"], ["n1", "n2"], ["A", "A2"], ["B", "B2"]]);
  // 古い区画が続くとき（区画を引き直していない）も、新しい畝のある新しい区画は入れる
  const B3 = { id: "B3", shape: rect(0, 10, 0, 7), start_date: D, end_date: null };
  const n3 = { id: "n3", block_id: "B3", shape: rect(1, 2, 2, 7), start_date: D, removed_on: null };
  const kept = handoverGroup({ blocks: [{ ...blocks[0], end_date: null }, blocks[3], B3], beds: [...beds.slice(2, 4), n3], bed: beds[2] });
  assert.deepEqual([ids(kept.newBeds), ids(kept.oldBlocks), ids(kept.newBlocks)], [["n1", "n3"], [], ["B", "B3"]]);
});

test("入れ替わる日: 動かせない区切りと記録は、いちばん近い日を返す。記録の対象のどれかが新しい側なら見る", () => {
  const data = handover();
  const beds = [...data.beds, { id: "b4", block_id: "A", seq: 4, shape: [[7, 0], [8, 0], [8, 10], [7, 10]], start_date: "2026-11-01", removed_on: data.D }];
  data.beds[1].start_date = "2026-11-20";
  data.blocks[1].end_date = "2027-01-10";
  const later = { id: "b5", block_id: "B", seq: 5, shape: [[1, 0], [2, 0], [2, 10], [1, 10]], start_date: data.D, removed_on: "2027-02-01" };
  const change = (date, logs = []) => handoverChange({ ...data, beds: [...beds, later], works: [], logs, bed: data.beds[0], date }).problem;
  assert.deepEqual(change("2026-10-01"), { kind: "order", side: "old", limit: "2026-11-20" });
  assert.deepEqual(change("2027-03-01"), { kind: "order", side: "new", limit: "2027-01-10" });
  const log = (date, targets) => ({ id: `l${date}`, date, end_date: null, targets });
  const logs = [
    log("2026-12-08", [{ planting_id: "old" }, { planting_id: "new" }]),
    log("2026-12-06", [{ planting_id: "far" }, { planting_id: "new" }]),
    log("2026-12-05", [{ planting_id: "old" }]),
    { id: "empty", date: "2026-12-05", end_date: null },
  ];
  assert.deepEqual(change("2026-12-10", logs), { kind: "new-log", date: "2026-12-06" });
});

test("入れ替わる日: ずらすのは新しい畝の作付と新しい区画の作業だけ。古い区画の作業はずらさない", () => {
  const data = handover();
  const work = (id, planting_id, block_id) => ({ id, planting_id, block_id, work_type: "rotary", seq: 1, plan_start: "2026-12-05", plan_end: "2026-12-05", cancelled_on: null });
  const works = [work("new", "new", null), work("B", null, "B"), work("A", null, "A"), work("C", null, "C")];
  const result = handoverChange({ ...data, works, logs: [], bed: data.beds[0], date: "2026-12-06" });
  assert.deepEqual(ids(result.shift), ["B", "new"]);
});

// 畝 b1 の次の作付 p2（ニンジン。定植 5/10）に、育苗の播種（4/1）と育苗中の防除（4/15）の記録を付ける
const nursery = [
  { id: "n1", date: "2026-04-01", work_type: "nursery_sow", targets: [{ planting_id: "p2" }] },
  { id: "n2", date: "2026-04-15", work_type: "spray", targets: [{ planting_id: "p2" }] },
];

test("作付が畝に入った日は、工程作業の実績と計画で決める。管理作業（育苗の播種、防除など）、区画から写した記録、取りやめた計画は数えない", () => {
  const p2 = plantings.find((item) => item.id === "p2");
  assert.equal(plantingStart(p2, works, nursery), "2026-05-10");
  const onBed1 = plantings.filter((item) => item.bed_id === "b1");
  // 4/20 の畝1 は、育苗中のニンジンではなく、収穫中のレタス
  assert.equal(plantingOnDate(onBed1, works, "2026-04-20", nursery).id, "p1");
  assert.equal(plantingOnDate(onBed1, works, "2026-05-10", nursery).id, "p2");
  // 育苗の播種の計画も数えない
  const planned = [...works, { id: "wn", planting_id: "p2", work_type: "nursery_sow", seq: 0, plan_start: "2026-04-01", plan_end: "2026-04-01" }];
  assert.equal(plantingOnDate(onBed1, planned, "2026-04-20").id, "p1");
  // 工程作業の実績は数える（定植を 5/3 に早めた）
  assert.equal(plantingStart(p2, works, [...nursery, { id: "n3", date: "2026-05-03", work_type: "plant", targets: [{ planting_id: "p2" }] }]), "2026-05-03");
  // 管理作業の実績は、育苗をするかによらず数えない（計画より早く畝で防除しても、計画の日から畝に入る）
  assert.equal(plantingStart(p2, works, [nursery[1]]), "2026-05-10");
  // 実績を渡さなければ、計画だけで見る
  assert.equal(plantingStart(p2, works), "2026-05-10");
  // 区画の記録を作付に写した対象（from_block）は数えない
  assert.equal(plantingStart(p2, works, [{ id: "n4", date: "2026-04-02", work_type: "rotary", targets: [{ planting_id: "p2", from_block: true }] }]), "2026-05-10");
  // 取りやめた工程作業の計画は数えない。工程作業の計画がほかになければ、畝に入る日は決まらない
  const cancelled = works.map((work) => (work.planting_id === "p2" ? { ...work, cancelled_on: "2026-04-01" } : work));
  assert.equal(plantingStart(p2, cancelled, []), null);
  // 管理作業だけを入れた作付（工程作業がまだない）は、まだ畝に入っていない。作業も記録もない作付は、入った扱いのまま
  const only = [onBed1[0], { id: "pn", bed_id: "b1", seq: 3, crop_name: "葉ねぎ" }];
  assert.equal(plantingOnDate(only, works, "2026-06-01", [{ id: "n5", date: "2026-04-01", work_type: "nursery_sow", targets: [{ planting_id: "pn" }] }]).id, "p1");
  assert.equal(plantingOnDate(only, works, "2026-06-01").id, "pn");
});

test("対象: 作業の種類を選べば、次に畝に入る作付も出す。畝を出た作付は管理作業のときだけ。種類を選ぶ前は、どちらも出さない", () => {
  const data = { blocks: [block], beds, plantings, works, crops, logs: nursery };
  const shape = (choices) => choices.crops.map((group) => [group.key, group.items.map((item) => `${item.bed_id}:${item.planting_id}`)]);
  const now = [
    ["レタス|0", ["b2:p3"]],
    ["レタス|1", ["b1:p1", "b3:p4"]],
  ];
  // 4/5: 畝1 の次はニンジン
  assert.deepEqual(shape(targetChoices(data, "2026-04-05")), now);
  const april = targetChoices(data, "2026-04-05", "nursery_sow");
  assert.deepEqual(shape(april), [...now, ["next|ニンジン|0", ["b1:p2"]]]);
  const next = april.crops.at(-1);
  assert.equal(next.when, "next");
  assert.equal(next.items[0].when, "next");
  assert.equal(next.items[0].label, "区画A 畝1 ニンジン");
  // 面積は、ニンジンが畝に入る日（5/10。畝3 はもうない）の畝＋通路の面積
  near(next.items[0].area_m2, bedAreas(block, beds.slice(0, 2)).get("b1"));
  // 工程作業（計画より早い定植など）でも、管理作業（育苗中の防除など）でも出す。畝の並びが逆でも、畝の番号の順
  assert.deepEqual(shape(targetChoices(data, "2026-04-05", "plant")), shape(april));
  assert.deepEqual(shape(targetChoices(data, "2026-04-05", "spray")), shape(april));
  assert.deepEqual(shape(targetChoices({ ...data, beds: [...beds].reverse() }, "2026-04-05", "spray")), shape(april));
  // 5/20: 畝1 はニンジン。レタスは 5/10 に畝を出た。畝3 は 5/1 になくしたので、そのレタスは畝を出た作付
  assert.deepEqual(shape(targetChoices(data, "2026-05-20", "other")), [
    ["ニンジン|0", ["b1:p2"]],
    ["レタス|0", ["b2:p3"]],
    ["past|レタス|1", ["b1:p1", "b3:p4"]],
  ]);
  // 工程作業では、畝を出た作付は出さない（収穫を終えたあとの作業は管理作業）
  assert.deepEqual(shape(targetChoices(data, "2026-05-20", "harvest")), [
    ["ニンジン|0", ["b1:p2"]],
    ["レタス|0", ["b2:p3"]],
  ]);
  // 畝を出てから AFTER_BED_DAYS 日まで。畝3 は 5/1 から、畝1 のレタスは 5/10 から数える
  const day = (from, days) => new Date(Date.parse(`${from}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  assert.deepEqual(shape(targetChoices(data, day("2026-05-01", AFTER_BED_DAYS), "other")).at(-1), ["past|レタス|1", ["b1:p1", "b3:p4"]]);
  assert.deepEqual(shape(targetChoices(data, day("2026-05-01", AFTER_BED_DAYS + 1), "other")).at(-1), ["past|レタス|1", ["b1:p1"]]);
  assert.deepEqual(shape(targetChoices(data, day("2026-05-10", AFTER_BED_DAYS + 1), "other")).at(-1), ["レタス|0", ["b2:p3"]]);
});

test("対象: これからできる畝の作付は、次に畝に入る作付として出す。なくした畝には次の作付を出さない", () => {
  const later = { id: "b4", block_id: "k1", seq: 4, shape: rect(1, 4.9, 9, 5.6), start_date: "2026-06-01", removed_on: null };
  const data = {
    blocks: [block],
    beds: [...beds, later],
    plantings: [...plantings, { id: "p5", bed_id: "b4", seq: 1, crop_name: "葉ねぎ", crop_id: null, mulch: false }, { id: "p6", bed_id: "b3", seq: 2, crop_name: "カブ", crop_id: null, mulch: false }],
    works: [
      ...works,
      { id: "w8", planting_id: "p5", work_type: "plant", seq: 1, plan_start: "2026-06-05", plan_end: "2026-06-05" },
      { id: "w9", planting_id: "p6", work_type: "plant", seq: 1, plan_start: "2026-06-05", plan_end: "2026-06-05" },
    ],
    crops,
  };
  const keys = (choices) => choices.crops.map((group) => `${group.key}:${group.items.map((item) => item.planting_id).join()}`);
  assert.deepEqual(keys(targetChoices(data, "2026-05-20")), ["ニンジン|0:p2", "レタス|0:p3"]);
  assert.deepEqual(keys(targetChoices(data, "2026-05-20", "nursery_sow")), ["ニンジン|0:p2", "レタス|0:p3", "next|葉ねぎ|0:p5", "past|レタス|1:p1,p4"]);
  assert.deepEqual(keys(targetChoices(data, "2026-05-20", "plant")), ["ニンジン|0:p2", "レタス|0:p3", "next|葉ねぎ|0:p5"]);
});

test("畝をなくせるか、入れ替わる日を変えられるか: 管理作業（育苗の播種、防除など）の記録と計画は、畝とぶつからず、取りやめずに残すものとして返す", () => {
  const onBed1 = plantings.filter((item) => item.bed_id === "b1");
  // 4/10 に畝1 をなくす。ニンジンは育苗の記録があっても、まだ畝に入っていない作付（後に畝に入る作付）
  const removal = bedRemoval({ plantings: onBed1, works, logs: nursery, date: "2026-04-10" });
  assert.equal(removal.last, null);
  assert.deepEqual(removal.future.map((item) => item.id), ["p2"]);
  // 畝に入ったあとの防除も、なくす日より後でぶつからない。後に残る管理作業の実績として返す
  const sprayed = [...nursery, { id: "n6", date: "2026-05-12", work_type: "spray", targets: [{ planting_id: "p2" }] }];
  const may = bedRemoval({ plantings: onBed1, works, logs: sprayed, date: "2026-05-11" });
  assert.equal(may.last, null);
  assert.deepEqual(may.later.logs.map((log) => log.id), ["n6"]);
  // 工程作業の実績は、なくす日より後ならぶつかる
  assert.equal(bedRemoval({ plantings: onBed1, works, logs: [...nursery, { id: "n7", date: "2026-05-12", work_type: "harvest", targets: [{ planting_id: "p2" }] }], date: "2026-05-11" }).last, "2026-05-12");
  // 収穫のあとの管理作業（育苗の播種を例に）の記録と計画は、なくす日より後でもぶつからず、取りやめにもしない。残るものとして返す
  const after = [{ id: "n8", date: "2026-05-05", work_type: "nursery_sow", targets: [{ planting_id: "p1" }] }];
  const offWork = { id: "wo", planting_id: "p1", block_id: null, work_type: "nursery_sow", seq: 9, plan_start: "2026-05-06", plan_end: "2026-05-06", cancelled_on: null };
  const ended = bedRemoval({ plantings: [onBed1[0]], works: [...works, offWork], logs: after, date: "2026-05-01" });
  assert.equal(ended.last, null);
  assert.deepEqual(ended.cancel, []);
  assert.deepEqual(ended.later.logs.map((log) => log.id), ["n8"]);
  assert.deepEqual(ended.later.works.map((work) => work.id), ["wo"]);
  // 入れ替わる日を後ろへ: 新しい畝の作付の管理作業の記録は、新しい日より前でもぶつからない。工程作業の記録はぶつかる
  const data = handover();
  // 新しい畝の作付は、12/5 の畝立てから畝に入る
  const ridge = { id: "r1", planting_id: "new", block_id: null, work_type: "ridge", seq: 1, plan_start: "2026-12-05", plan_end: "2026-12-05", cancelled_on: null };
  const change = (logs) => handoverChange({ ...data, works: [ridge], logs, bed: data.beds[0], date: "2026-12-10" }).problem;
  assert.equal(change([{ id: "h1", date: "2026-11-20", work_type: "nursery_sow", targets: [{ planting_id: "new" }] }]), null);
  assert.equal(change([{ id: "h2", date: "2026-11-25", work_type: "spray", targets: [{ planting_id: "new" }] }]), null);
  assert.equal(change([{ id: "h2", date: "2026-12-06", work_type: "spray", targets: [{ planting_id: "new" }] }]), null);
  assert.deepEqual(change([{ id: "h3", date: "2026-12-05", work_type: "plant", targets: [{ planting_id: "new" }] }]), { kind: "new-log", date: "2026-12-05" });
});

test("作付が畝に入った日: 記録の順に左右されない。対象のどれかがその作付なら見る", () => {
  const p2 = plantings.find((item) => item.id === "p2");
  const entry = (id, date, work_type, ids) => ({ id, date, work_type, targets: ids.map((planting_id) => ({ planting_id })) });
  // 遅い記録が先に並んでいても、いちばん早い日
  assert.equal(plantingStart(p2, works, [entry("a", "2026-05-08", "plant", ["p2"]), entry("b", "2026-05-03", "plant", ["p2"])]), "2026-05-03");
  // 対象が 2 つ（ほかの作付が先）でも見る
  assert.equal(plantingStart(p2, works, [entry("c", "2026-05-04", "plant", ["p3", "p2"])]), "2026-05-04");
  // 管理作業の記録は、対象が 2 つでも数えない
  assert.equal(plantingStart(p2, works, [entry("d", "2026-04-15", "spray", ["p1", "p2"])]), "2026-05-10");
  // 管理作業だけの作付は、対象が 2 つの記録でも、日付のある作付として、まだ畝に入っていない
  const only = [plantings[0], { id: "pn", bed_id: "b1", seq: 3, crop_name: "葉ねぎ" }];
  assert.equal(plantingOnDate(only, works, "2026-06-01", [entry("f", "2026-04-01", "nursery_sow", ["p3", "pn"])]).id, "p1");
});

test("対象: ほかの区画、終えた区画、これから始まる区画の畝。並びが逆でも、作付の順で次と前を決める。なくす日から、なくした畝として見る", () => {
  const r = (x0) => rect(x0, 0, x0 + 10, 6);
  const bed = (id, block_id, x0) => ({ id, block_id, seq: 1, shape: rect(x0 + 1, 1, x0 + 9, 1.7), start_date: null, removed_on: null });
  const plant = (id, planting_id, date) => ({ id, planting_id, work_type: "plant", seq: 1, plan_start: date, plan_end: date });
  const data = {
    blocks: [
      { id: "k1", name: "A", shape: r(0), start_date: null, end_date: null },
      { id: "k2", name: "B", shape: r(20), start_date: null, end_date: "2026-04-01" },
      { id: "k3", name: "C", shape: r(40), start_date: "2026-06-01", end_date: null },
    ],
    beds: [bed("b1", "k1", 0), bed("c1", "k2", 20), bed("d1", "k3", 40)],
    // 並びは逆に入れる
    plantings: [
      { id: "x3", bed_id: "b1", seq: 3, crop_name: "カブ" },
      { id: "x2", bed_id: "b1", seq: 2, crop_name: "ニンジン" },
      { id: "x1", bed_id: "b1", seq: 1, crop_name: "レタス" },
      { id: "y3", bed_id: "c1", seq: 3, crop_name: "ダイコン" },
      { id: "y2", bed_id: "c1", seq: 2, crop_name: "ネギ" },
      { id: "y1", bed_id: "c1", seq: 1, crop_name: "コマツナ" },
      { id: "z1", bed_id: "d1", seq: 1, crop_name: "葉ねぎ" },
    ],
    works: [
      plant("v1", "x1", "2026-03-01"),
      plant("v2", "x2", "2026-05-10"),
      plant("v3", "x3", "2026-07-01"),
      plant("u1", "y1", "2026-01-01"),
      plant("u2", "y2", "2026-02-01"),
      plant("u3", "y3", "2026-05-01"),
      plant("t1", "z1", "2026-06-05"),
    ],
  };
  const shape = (date, type) =>
    Object.fromEntries(targetChoices(data, date, type).crops.map((group) => [group.key, group.items.map((item) => `${item.label}:${item.planting_id}`)]));
  // 3/15: 区画 B はまだある。畝 c1 はネギ、次はダイコン、前はコマツナ（2/1 に出た）
  assert.deepEqual(shape("2026-03-15", "other"), {
    "レタス|0": ["A 畝1 レタス:x1"],
    "ネギ|0": ["B 畝1 ネギ:y2"],
    "next|ニンジン|0": ["A 畝1 ニンジン:x2"],
    "next|ダイコン|0": ["B 畝1 ダイコン:y3"],
    "next|葉ねぎ|0": ["C 畝1 葉ねぎ:z1"],
    "past|コマツナ|0": ["B 畝1 コマツナ:y1"],
  });
  // 4/1（区画 B を終える日）: 区画 B の畝は、なくした畝。最後に入ったネギが畝を出た作付で、次に入る作付はない
  assert.deepEqual(shape("2026-04-01", "other"), {
    "レタス|0": ["A 畝1 レタス:x1"],
    "next|ニンジン|0": ["A 畝1 ニンジン:x2"],
    "next|葉ねぎ|0": ["C 畝1 葉ねぎ:z1"],
    "past|ネギ|0": ["B 畝1 ネギ:y2"],
  });
  // 工程作業なら、畝を出た作付は出さない（次に畝に入る作付は出す）
  assert.deepEqual(shape("2026-04-01", "plant"), { "レタス|0": ["A 畝1 レタス:x1"], "next|ニンジン|0": ["A 畝1 ニンジン:x2"], "next|葉ねぎ|0": ["C 畝1 葉ねぎ:z1"] });
  assert.deepEqual(shape("2026-03-15", ""), { "レタス|0": ["A 畝1 レタス:x1"], "ネギ|0": ["B 畝1 ネギ:y2"] });
});

test("対象の面積: 次の作付は畝に入る日、畝を出た作付は畝に入った日の畝で分ける。日付のない作付は、品目なしでも出し、前の作付は出さない", () => {
  const bed = (id, seq, y, start_date, removed_on) => ({ id, block_id: "k1", seq, shape: rect(1, y, 9, y + 0.7), start_date, removed_on });
  // 畝 1 は 5/1 になくし、畝 3 は 4/10 にできる。畝 2 の作付は 4/15 と 5/10 に入る
  const b1 = bed("b1", 1, 1, null, "2026-05-01");
  const b2 = bed("b2", 2, 2.3, null, null);
  const b3 = bed("b3", 3, 3.6, "2026-04-10", null);
  const plant = (id, planting_id, date) => ({ id, planting_id, work_type: "plant", seq: 1, plan_start: date, plan_end: date });
  const data = {
    blocks: [block],
    beds: [b1, b2, b3],
    plantings: [
      { id: "s1", bed_id: "b2", seq: 1, crop_name: "レタス" },
      { id: "s2", bed_id: "b2", seq: 2, crop_name: "ニンジン" },
    ],
    works: [plant("v1", "s1", "2026-04-15"), plant("v2", "s2", "2026-05-10")],
  };
  const area = (live) => bedAreas(block, live).get("b2");
  // 4/5: 畝 2 にはまだ何も入っていない。いまの作付（次に来るレタス）は次の作付に出さない。次のニンジンは、5/10 の畝（畝 2・3）で分ける
  const april = targetChoices(data, "2026-04-05", "nursery_sow").crops;
  assert.deepEqual(april.map((group) => [group.key, group.items.map((item) => item.planting_id)]), [["レタス|0", ["s1"]], ["next|ニンジン|0", ["s2"]]]);
  near(april[1].items[0].area_m2, area([b2, b3]));
  // 5/20: ニンジンが入った。レタスは 5/10 に出た作付で、4/15 の畝（畝 1・2・3）で分ける
  const may = targetChoices(data, "2026-05-20", "other").crops;
  assert.deepEqual(may.map((group) => [group.key, group.items.map((item) => item.planting_id)]), [["ニンジン|0", ["s2"]], ["past|レタス|0", ["s1"]]]);
  near(may[1].items[0].area_m2, area([b1, b2, b3]));
  // 日付のない作付（品目なし）は、入った扱いで畝にいる作付。畝に入った日が分からないので、その前の作付は畝を出た作付に出さない
  const blank = { ...data, plantings: [...data.plantings, { id: "s3", bed_id: "b2", seq: 3, crop_name: "" }] };
  const items = targetChoices(blank, "2026-05-20", "other").crops.map((group) => [group.key, group.name, group.items.map((item) => item.label)]);
  assert.deepEqual(items, [["（品目なし）|0", "（品目なし）", ["区画A 畝2"]]]);
});

test("畝をなくせるか、入れ替わる日: 区画から写した記録、区画の管理作業、畝に入る日の管理作業、ほかの作付と一緒の防除", () => {
  const onBed1 = plantings.filter((item) => item.bed_id === "b1");
  // 区画のロータリーの記録を、まだ入っていないニンジンに写した対象（5/6）は、ニンジンが入る日（5/10）より前でも、畝の作業としてぶつかる
  const shared = [{ id: "s1", date: "2026-05-06", work_type: "rotary", targets: [{ planting_id: "p2", from_block: true }] }];
  assert.equal(bedRemoval({ plantings: [onBed1[1]], works, logs: shared, date: "2026-05-04" }).last, "2026-05-06");
  // レタスと育苗中のニンジンに一緒にした防除（4/15）: レタスは畝に入った作付、ニンジンはまだ入っていない（後に畝に入る作付）
  const nurseryWork = { id: "wn", planting_id: "p2", work_type: "nursery_sow", seq: 0, plan_start: "2026-04-01", plan_end: "2026-04-01", cancelled_on: null };
  const both = [{ id: "s2", date: "2026-04-15", work_type: "spray", targets: [{ planting_id: "p1" }, { planting_id: "p2" }] }];
  assert.deepEqual(bedRemoval({ plantings: onBed1, works: [...works, nurseryWork], logs: both, date: "2026-04-20" }).future.map((item) => item.id), ["p2"]);

  const data = handover();
  const ridge = { id: "r1", planting_id: "new", block_id: null, work_type: "ridge", seq: 1, plan_start: "2026-12-05", plan_end: "2026-12-05", cancelled_on: null };
  const change = (logs) => handoverChange({ ...data, works: [ridge], logs, bed: data.beds[0], date: "2026-12-10" }).problem;
  // 新しい区画を対象にした記録は、管理作業でもぶつかる（区画には、作付が畝に入る日がない）
  assert.deepEqual(change([{ id: "h4", date: "2026-12-06", work_type: "spray", targets: [{ block_id: "B", label: "B" }] }]), { kind: "new-log", date: "2026-12-06" });
  // 作付を対象にした管理作業は、畝に入る日（12/5）のものでもぶつからない
  assert.equal(change([{ id: "h5", date: "2026-12-05", work_type: "spray", targets: [{ planting_id: "new" }] }]), null);
});

// 区画・畝・作付を消すときに、記録から対象を外す。ほかに対象がなければ記録ごと消す（app.js の畝の削除と、工程の計画の作付の削除）
test("logsWithout: 消す区画・畝・作付を対象から外し、ほかに対象のない記録は消す記録に分ける", () => {
  const target = (planting_id, bed_id, block_id = "b1") => ({ planting_id, bed_id, block_id });
  const logs = [
    { id: "only", targets: [target("p1", "bed1")] },
    { id: "both", targets: [target("p1", "bed1"), target("p2", "bed2")] },
    { id: "other", targets: [target("p2", "bed2")] },
    { id: "block", targets: [target(null, null)] },
    { id: "none", targets: [] },
  ];
  const byPlanting = logsWithout(logs, { plantingIds: ["p1"] });
  assert.deepEqual(byPlanting.emptied.map((log) => log.id), ["only"]);
  assert.deepEqual(byPlanting.changed.map((log) => [log.id, log.targets.map((item) => item.planting_id)]), [["both", ["p2"]]]);
  assert.equal(byPlanting.count, 2);
  assert.equal(logs[1].targets.length, 2, "元の記録は書き換えない");

  // 畝で外すと、その畝の対象が外れる。区画で外すと、区画だけの対象と、その区画の畝の対象が外れる
  assert.deepEqual(logsWithout(logs, { bedIds: ["bed2"] }).emptied.map((log) => log.id), ["other"]);
  const byBlock = logsWithout(logs, { blockIds: ["b1"] });
  assert.deepEqual(byBlock.emptied.map((log) => log.id), ["only", "both", "other", "block"]);
  assert.equal(byBlock.changed.length, 0);
  assert.deepEqual(logsWithout(logs, {}), { changed: [], emptied: [], count: 0 });
  assert.deepEqual(logsWithout(null, { plantingIds: ["p1"] }), { changed: [], emptied: [], count: 0 });
});

// 実績の一覧の対象。作付 1 つの記録は、畝と（その畝に作付が 2 つ以上あれば）何作目かまで出す。同じ品目の作付を見分けるため
test("recordTargetText: 作付 1 つの記録は記録した時点の名前、その畝に作付が 2 つ以上なら「作付 n」を添える。2 つ以上の対象は品目ごとの本数", () => {
  const plantings = [
    { id: "p1", bed_id: "b1", seq: 1 },
    { id: "p2", bed_id: "b1", seq: 2 },
    { id: "p3", bed_id: "b2", seq: 1 },
  ];
  const target = (planting_id, label, crop_name = "試験菜") => ({ planting_id, bed_id: planting_id ? "b" : null, block_id: "k", label, crop_name });
  assert.equal(recordTargetText([target("p2", "A 畝1 試験菜")], plantings), "A 畝1 試験菜（作付 2）");
  assert.equal(recordTargetText([target("p1", "A 畝1 試験菜")], plantings), "A 畝1 試験菜（作付 1）");
  assert.equal(recordTargetText([target("p3", "A 畝2 試験菜")], plantings), "A 畝2 試験菜", "作付が 1 つの畝は添えない");
  assert.equal(recordTargetText([target("p2", "A 畝1 試験菜")], []), "A 畝1 試験菜", "作付が分からなければ添えない");
  assert.equal(recordTargetText([target("gone", "A 畝1 試験菜")], plantings), "A 畝1 試験菜", "消えた作付も、記録した時点の名前");
  assert.equal(recordTargetText([target("p1", "A 畝1 試験菜"), target("p3", "A 畝2 試験菜")], plantings), "試験菜 2 本");
  assert.equal(recordTargetText([target(null, "A", "")], plantings), "A", "区画の記録は区画の名前");
  assert.equal(recordTargetText([target("p1", "", "試験菜")], plantings), "試験菜", "名前のない対象は品目名");
  assert.equal(recordTargetText([], plantings), "");
});

// 畝 b1 の次の作付 p2（ニンジン。定植の計画 5/10）に、6/20 の収穫の実績が 2 件ある（定植は記録していない）
const harvest = (id, date, planting_id = "p2", work_type = "harvest") => ({ id, date, end_date: null, work_type, targets: [{ planting_id }] });

test("計画では畝にいる日でも、最初の実績の日の前なら、畝にいない作付として返す", () => {
  const logs = [harvest("h1", "2026-06-20"), harvest("h2", "2026-06-20")];
  const late = (date, list = logs) => lateStarts({ plantings, works, logs: list }, date).map((item) => [item.planting.id, item.start]);
  assert.deepEqual(late("2026-06-01"), [["p2", "2026-06-20"]]);
  // 計画の日より前と、最初の実績の日からは返さない
  assert.deepEqual(late("2026-05-09"), []);
  assert.deepEqual(late("2026-05-10", []), []);
  assert.deepEqual(late("2026-06-20"), []);
  // 計画の日ちょうどで、実績がまだなら返す
  assert.deepEqual(late("2026-05-10"), [["p2", "2026-06-20"]]);
});

test("実績の日を直すと、対象の作付が畝に入る日が変わる。前へ動かして前の作付の畝の実績と重なれば、その日を返す", () => {
  const shifts = (logs, before, after) => startShifts({ plantings, works, logs }, before, after).map((item) => [item.planting.id, item.from, item.to, item.conflict]);
  const h1 = harvest("h1", "2026-06-20");
  const moved = harvest("h1", "2026-06-10");
  // 2 件のうち 1 件を 6/10 に早めると、畝に入る日も 6/10 になる
  assert.deepEqual(shifts([harvest("h2", "2026-06-20")], h1, moved), [["p2", "2026-06-20", "2026-06-10", null]]);
  // 前の作付 p1 に 6/12 の収穫があれば重なる。6/10 ちょうど（入れ替わる日）は重ならない。何日かかかった実績は終えた日で見る
  assert.deepEqual(shifts([harvest("p1h", "2026-06-12", "p1")], h1, moved), [["p2", "2026-06-20", "2026-06-10", "2026-06-12"]]);
  assert.deepEqual(shifts([harvest("p1h", "2026-06-10", "p1")], h1, moved), [["p2", "2026-06-20", "2026-06-10", null]]);
  assert.deepEqual(shifts([{ ...harvest("p1h", "2026-06-05", "p1"), end_date: "2026-06-15" }, harvest("p1x", "2026-06-11", "p1")], h1, moved), [["p2", "2026-06-20", "2026-06-10", "2026-06-15"]]);
  // 管理作業の実績は重ならない。別の畝の作付の実績も見ない
  assert.deepEqual(shifts([harvest("p1n", "2026-06-12", "p1", "nursery_sow"), harvest("p3h", "2026-06-12", "p3")], h1, moved), [["p2", "2026-06-20", "2026-06-10", null]]);
  // 対象が何本かある実績も、前の作付を対象にしていれば重なる。対象のない実績は見ない
  assert.deepEqual(shifts([{ ...harvest("p1h", "2026-06-12", "p1"), targets: [{ planting_id: "p3" }, { planting_id: "p1" }] }, { id: "empty", date: "2026-06-13", work_type: "harvest" }], h1, moved), [["p2", "2026-06-20", "2026-06-10", "2026-06-12"]]);
  // 区画から写した前の作付の対象も、畝をなくすときと同じに見る（bedRemoval。入力の窓は写しを渡さない）
  assert.deepEqual(shifts([{ ...harvest("p1h", "2026-06-12"), targets: [{ planting_id: "p1", from_block: true }] }], h1, moved), [["p2", "2026-06-20", "2026-06-10", "2026-06-12"]]);
  // 後ろへ動かすときは、前の作付の実績を見ない（直す前からの重なり）
  assert.deepEqual(shifts([harvest("p1h", "2026-06-22", "p1")], h1, harvest("h1", "2026-06-25")), [["p2", "2026-06-20", "2026-06-25", null]]);
  assert.deepEqual(shifts([harvest("p1h", "2026-06-28", "p1")], h1, harvest("h1", "2026-06-25")), [["p2", "2026-06-20", "2026-06-25", null]]);
  // 対象のなかった実績に対象を足すと、足す前の畝に入る日（計画の 5/10）と比べる。直したあとも対象がなければ、何も返さない
  assert.deepEqual(shifts([], { id: "h1", date: "2026-06-20", work_type: "harvest" }, moved), [["p2", "2026-05-10", "2026-06-10", null]]);
  assert.deepEqual(shifts([], h1, { id: "h1", date: "2026-06-10", work_type: "harvest" }), []);
  // 畝に入る日が変わらない作付は返さない
  assert.deepEqual(shifts([harvest("h2", "2026-06-01")], h1, moved), []);
  // 直す前の対象になかった作付（直すときに足した作付）は、その実績を足す前の畝に入る日（ここでは計画の 3/10）と比べる
  assert.deepEqual(shifts([], h1, { ...moved, targets: [{ planting_id: "p3" }] }), [["p3", "2026-03-10", "2026-06-10", null]]);
  // 管理作業の実績は、畝に入る日を変えない
  assert.deepEqual(shifts([], { ...h1, work_type: "spray" }, { ...moved, work_type: "spray" }), []);
  // 区画から写した対象は見ない
  assert.deepEqual(shifts([], { ...h1, targets: [{ planting_id: "p2", from_block: true }] }, { ...moved, targets: [{ planting_id: "p2", from_block: true }] }), []);
});

test("新しく入れる実績（直す前がない）でも、対象の作付が畝に入る日の変わり方を返す。前へ動くとき、前の作付に残る工程作業の計画と管理作業も返す", () => {
  const run = (logs, after, list = works) => startShifts({ plantings, works: list, logs }, null, after);
  // 次の作付 p2（定植の計画 5/10）に、4/25 の定植の実績を入れる。前の作付 p1 の収穫の計画（4/20〜4/30）は 4/25 より後まで残る
  const [shift] = run([], harvest("n1", "2026-04-25", "p2", "plant"));
  assert.deepEqual([shift.planting.id, shift.from, shift.to, shift.conflict], ["p2", "2026-05-10", "2026-04-25", null]);
  assert.deepEqual(shift.plans.map((work) => work.id), ["w3"]);
  assert.deepEqual(shift.later, { logs: [], works: [] });
  // 前の作付の工程作業の実績が 4/25 より後まで続けば重なる。管理作業の実績と計画は、残るものとして返す
  const spray = harvest("s1", "2026-04-28", "p1", "spray");
  const ship = { id: "w9", planting_id: "p1", block_id: null, work_type: "other", seq: 9, plan_start: "2026-05-02", plan_end: "2026-05-02", cancelled_on: null };
  const [busy] = run([harvest("p1h", "2026-04-27", "p1"), spray], harvest("n1", "2026-04-25", "p2", "plant"), [...works, ship]);
  assert.equal(busy.conflict, "2026-04-27");
  assert.deepEqual(busy.later.logs.map((log) => log.id), ["s1"]);
  assert.deepEqual(busy.later.works.map((work) => work.id), ["w9"]);
  // 後ろへ動くときは、前の作付を見ない
  const [later] = run([spray], harvest("n1", "2026-05-20", "p2", "plant"));
  assert.deepEqual([later.from, later.to, later.conflict, later.plans, later.later], ["2026-05-10", "2026-05-20", null, [], { logs: [], works: [] }]);
  // いまの作付に、最初の実績より前の日の工程作業の実績を入れても、前へ動く（前の作付がなければ重ならない）
  const [first] = run([harvest("p1h", "2026-04-20", "p1")], harvest("p1r", "2026-02-25", "p1", "ridge"));
  assert.deepEqual([first.planting.id, first.from, first.to, first.conflict], ["p1", "2026-04-20", "2026-02-25", null]);
  // 前の作付 p1（畝立ての計画 3/1）より先の日に入れると、前の作付より先に畝に入るので ahead に返す（入れられない）。3/1 ちょうどは返さない
  const [ahead] = run([], harvest("n4", "2026-02-01", "p2", "plant"));
  assert.deepEqual([ahead.to, ahead.conflict, ahead.ahead.map((planting) => planting.id)], ["2026-02-01", null, ["p1"]]);
  assert.deepEqual(run([], harvest("n4", "2026-03-01", "p2", "plant"))[0].ahead, []);
  assert.deepEqual(shift.ahead, []);
  assert.deepEqual(later.ahead, []);
  // 管理作業の実績では動かない
  assert.deepEqual(run([], harvest("n2", "2026-04-25", "p2", "spray")), []);
  // 入れ替わる日ちょうどの管理作業の実績と、区画から写した対象の管理作業の実績は、残るものに数えない
  const edge = [harvest("s0", "2026-04-25", "p1", "spray"), { ...harvest("s2", "2026-04-28", "p1", "spray"), targets: [{ planting_id: "p1", from_block: true }] }];
  assert.deepEqual(run(edge, harvest("n1", "2026-04-25", "p2", "plant"))[0].later.logs, []);
  // 作付のない対象（区画）は飛ばし、作付の対象だけを見る
  const mixed = { ...harvest("n3", "2026-04-25", "p2", "plant"), targets: [{ planting_id: null, block_id: "k1" }, { planting_id: "p2" }] };
  assert.deepEqual(run([], mixed).map((item) => item.planting.id), ["p2"]);
});

test("畝を出た作付に残る管理作業の文: 実績と計画の件数。どちらもなければ空", () => {
  assert.equal(laterText({ logs: [{}], works: [{}, {}] }), "管理作業（実績 1 件、計画 2 件）");
  assert.equal(laterText({ logs: [], works: [{}] }), "管理作業（計画 1 件）");
  assert.equal(laterText({ logs: [{}, {}], works: [] }), "管理作業（実績 2 件）");
  assert.equal(laterText({ logs: [], works: [] }), "");
});

test("「完了」を押した作業の作業中の実績: 押した作業とちょうど同じ計画につながるものだけを終わらせる", () => {
  const record = (id, workIds, finishes = false) => ({ id, date: "2026-12-09", end_date: "2026-12-10", finishes, targets: workIds.map((work_id) => ({ work_id })) });
  const find = (logs, workIds) => {
    const { log, partial } = goingLog(logs, workIds, workActuals(logs));
    return [log?.id || null, partial];
  };
  assert.deepEqual(find([record("a", ["w1", "w2"])], ["w2", "w1"]), ["a", false]);
  // いくつもあれば最初のもの
  assert.deepEqual(find([record("a", ["w1"]), record("b", ["w1"])], ["w1"]), ["a", false]);
  // 終えた記録、計画につながらない記録、対象のない記録、ほかの作業の記録は当たらない
  assert.deepEqual(find([record("a", ["w1"], true)], ["w1"]), [null, false]);
  assert.deepEqual(find([record("a", [null]), { id: "b", date: "2026-12-09", finishes: false }, record("c", ["w9"])], ["w1"]), [null, false]);
  // 押した作業の一部だけなら、まとめては終わらせられない。ちょうど同じ記録があとにあれば、そちら
  assert.deepEqual(find([record("a", ["w1"])], ["w1", "w2"]), [null, true]);
  assert.deepEqual(find([record("a", ["w1"]), record("b", ["w1", "w2"])], ["w1", "w2"]), ["b", false]);
  // 押していない作業にもつながる記録は、終わらせない。その作業がもう終わっていれば数えない
  assert.deepEqual(find([record("a", ["w1", "w2"])], ["w1"]), [null, false]);
  assert.deepEqual(find([record("a", ["w1", "w2"]), record("b", ["w2"], true)], ["w1"]), ["a", false]);
});
