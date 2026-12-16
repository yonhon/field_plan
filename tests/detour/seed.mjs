// detour-test で流す field_plan の試し（tests/detour/）の、始めのデータと作業の記録の読み方。
// 区画 1 つに畝 2 本。どちらにも試験菜を植え、工程の計画は 10 月の畝立てから 12/1 の残渣処理まで（11 月は両方の畝に作付がある。
// 収穫の計画は 11/1〜11/30）。品目は試験菜（マルチなし）と別の菜（マルチあり。工程の計画のひな形が違う）。農薬は試験乳剤 1 剤
// （使い方 1 つ。選ぶと使い方も決まる）。
// 2026-12 まで、操作を乱数で選ぶテスト（detour-test に置き換えた）の実績の版にあったもの（recordSeed、recordLayout）を写し、
// 別の菜を足した（品目の値は、そのテストの工程の計画の版と同じ）。
import { ID } from "../e2e/browser.mjs";

const AT = "2026-01-01T00:00:00Z";
const AREA = [[0, 0], [40, 0], [40, 20], [0, 20]];
const bed = (seq) => ({ id: ID[`bed${seq}`], plan_id: ID.p1, block_id: ID.b1, seq, shape: [[seq * 3, 2], [seq * 3 + 1, 2], [seq * 3 + 1, 18], [seq * 3, 18]], start_date: null, removed_on: null });

export const PLANTINGS = [ID.pl1, ID.pl2];
export const PRODUCT = "試験乳剤";
// 作付 i の作業の ID（収穫の計画は harvestWork(i)）
export const harvestWork = (i, type = "harvest") => ID[`w${i + 1}${type}`];

export const seed = () => ({
  fields: [{ id: ID.f1, name: "試験の圃場", outline: AREA, note: "", active_plan_id: ID.p1, created_at: AT }],
  plans: [{ id: ID.p1, field_id: ID.f1, name: "プラン1" }],
  zones: [{ id: ID.z1, plan_id: ID.p1, kind: "tillable", name: "", shape: AREA, created_at: AT }],
  blocks: [{ id: ID.b1, plan_id: ID.p1, zone_id: ID.z1, name: "A", shape: [[1, 1], [39, 1], [39, 19], [1, 19]], start_date: null, end_date: null, created_at: AT }],
  beds: [bed(1), bed(2)],
  plantings: PLANTINGS.map((id, i) => ({ id, plan_id: ID.p1, bed_id: ID[`bed${i + 1}`], seq: 1, crop_id: ID.c1, crop_name: "試験菜" })),
  works: PLANTINGS.flatMap((planting, i) =>
    [
      ["ridge", "2026-10-01", "2026-10-01"],
      ["plant", "2026-10-05", "2026-10-05"],
      ["harvest", "2026-11-01", "2026-11-30"],
      ["residue", "2026-12-01", "2026-12-01"],
    ].map(([type, start, end], k) => ({ id: harvestWork(i, type), plan_id: ID.p1, block_id: null, planting_id: planting, work_type: type, seq: k + 1, plan_start: start, plan_end: end, note: "" }))
  ),
  crops: [
    { id: ID.c1, name: "試験菜", mulch: false, bed_width_cm: 100, aisle_width_cm: 60, grow_days: 50, harvest_days: 14 },
    { id: ID.c2, name: "別の菜", mulch: true, bed_width_cm: 100, aisle_width_cm: 60, grow_days: 50, harvest_days: 14 },
  ],
  famic: {
    products: [{ reg_no: 90001, ord: 1, name: PRODUCT, name_search: PRODUCT, kind: "殺虫剤", use_type: "殺虫剤", formulation: "乳剤", ingredient: "試験成分", count_ingredient: "試験成分" }],
    uses: [{ id: 1, reg_no: 90001, crop: "試験菜", target: "アブラムシ類", method: "散布", dilution_text: "1000倍", dilution_min: 1000, dilution_max: 1000, liquid_text: "100～300L/10a", timing_text: "収穫7日前まで", times_text: "3回以内" }],
    rac: [{ ingredient: "試験成分", committee: "IRAC", code: "4A" }],
  },
});

const onText = (on) => (on === "block" ? "block" : on.join(","));
const linkText = (record) => (record.linked.length ? `→計画${record.linked.join(",")}${record.finishes ? "完了" : ""}` : "");
const key = (record) => `${record.date}|${record.type}|${onText(record.on)}${linkText(record)}`;

// 保存したデータの作業の記録を読む。on は対象の作付の位置か "block"（区画だけを対象にした記録）、linked は計画の作業につないだ
// 作付の位置、pesticide は試しの農薬を使っているか。finishes は、計画につないだときだけ見る
export function recordLayout(data) {
  return (data.workLogs || [])
    .map((log) => {
      const targets = log.targets || [];
      const on = PLANTINGS.map((id, i) => (targets.some((target) => target.planting_id === id) ? i : -1)).filter((i) => i >= 0);
      const linked = PLANTINGS.map((id, i) => (targets.some((target) => target.planting_id === id && target.work_id === harvestWork(i)) ? i : -1)).filter((i) => i >= 0);
      return {
        id: log.id,
        type: log.work_type,
        date: log.date,
        on: !on.length && targets.some((target) => target.block_id && !target.planting_id) ? "block" : on,
        linked,
        finishes: linked.length ? Boolean(log.finishes) : false,
        pesticide: (log.inputs || []).some((input) => input.kind === "pesticide" && input.name === PRODUCT),
      };
    })
    .sort((a, b) => key(a).localeCompare(key(b)));
}
