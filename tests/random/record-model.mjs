// 作業の実績（記録）の粗い見本（tests/random/record-goal.mjs が使う）。記録を、作業の種類・日・対象の作付で持ち、
// 目的の記録の組を作り、目的へ近づく操作を決め、結果を見込む。防除は、試しの農薬 1 剤を使う記録として、作付ごとの使用回数を数える。
// 使用回数は、アプリの計算（logs.js の pesticideCounts）を写さず、「その作付を対象にした防除の記録の件数」として数える。
// テストのファイルではない（直接は流さない）。使い方は docs/development.md の「操作を乱数で選んで流す」
import { ID } from "../e2e/browser.mjs";
import { fail } from "./tools.mjs";

const AT = "2026-01-01T00:00:00Z";
const AREA = [[0, 0], [40, 0], [40, 20], [0, 20]];
const bed = (seq) => ({ id: ID[`bed${seq}`], plan_id: ID.p1, block_id: ID.b1, seq, shape: [[seq * 3, 2], [seq * 3 + 1, 2], [seq * 3 + 1, 18], [seq * 3, 18]], start_date: null, removed_on: null });

export const PLANTINGS = [ID.pl1, ID.pl2];
export const PRODUCT = "試験乳剤";
// 区画 1 つに畝 2 本。どちらにも試験菜を植え、作業の計画はない（どの日でも、どちらの畝も選べる）。
// 農薬は試験乳剤 1 剤（使い方 1 つ。選ぶと使い方も決まる）
export const recordSeed = () => ({
  fields: [{ id: ID.f1, name: "試験の圃場", outline: AREA, note: "", active_plan_id: ID.p1, created_at: AT }],
  plans: [{ id: ID.p1, field_id: ID.f1, name: "プラン1" }],
  zones: [{ id: ID.z1, plan_id: ID.p1, kind: "tillable", name: "", shape: AREA, created_at: AT }],
  blocks: [{ id: ID.b1, plan_id: ID.p1, zone_id: ID.z1, name: "A", shape: [[1, 1], [39, 1], [39, 19], [1, 19]], start_date: null, end_date: null, created_at: AT }],
  beds: [bed(1), bed(2)],
  plantings: PLANTINGS.map((id, i) => ({ id, plan_id: ID.p1, bed_id: ID[`bed${i + 1}`], seq: 1, crop_id: ID.c1, crop_name: "試験菜" })),
  works: [],
  crops: [{ id: ID.c1, name: "試験菜", mulch: false, bed_width_cm: 100, aisle_width_cm: 60 }],
  famic: {
    products: [{ reg_no: 90001, ord: 1, name: PRODUCT, name_search: PRODUCT, kind: "殺虫剤", use_type: "殺虫剤", formulation: "乳剤", ingredient: "試験成分", count_ingredient: "試験成分" }],
    uses: [{ id: 1, reg_no: 90001, crop: "試験菜", target: "アブラムシ類", method: "散布", dilution_text: "1000倍", dilution_min: 1000, dilution_max: 1000, liquid_text: "100～300L/10a", timing_text: "収穫7日前まで", times_text: "3回以内" }],
    rac: [{ ingredient: "試験成分", committee: "IRAC", code: "4A" }],
  },
});

export const TYPES = ["weed", "spray"];
export const DATES = ["2026-11-02", "2026-11-09", "2026-11-16"];
// 対象の組。作付の位置（0 は畝 1 の作付）
export const TARGET_SETS = [[0], [1], [0, 1]];
const NAMES = { weed: "除草", spray: "防除" };

const key = (record) => `${record.date}|${record.type}|${record.on.join(",")}`;
const order = (a, b) => key(a).localeCompare(key(b));

// 目的。種類と日の組は重ねない（同じ日の同じ作業は 1 件）。0〜4 件
export function newTarget({ next, pick }) {
  const result = [];
  const count = Math.floor(next() * 5);
  for (let i = 0; i < count * 3 && result.length < count; i += 1) {
    const record = { type: pick(TYPES), date: pick(DATES), on: pick(TARGET_SETS) };
    if (!result.some((item) => item.type === record.type && item.date === record.date)) {
      result.push(record);
    }
  }
  return result.sort(order);
}

export const describe = (records) => (records.length ? records.map((item) => `${item.date.slice(5)}${NAMES[item.type]}[${item.on.map((i) => i + 1).join("")}]`).join(" ") : "なし");

// DB の記録を読む。on は対象の作付の位置、pesticide は試しの農薬を使っているか
export function recordLayout(data) {
  return (data.workLogs || [])
    .map((log) => ({
      id: log.id,
      type: log.work_type,
      date: log.date,
      on: PLANTINGS.map((id, i) => ((log.targets || []).some((target) => target.planting_id === id) ? i : -1)).filter((i) => i >= 0),
      pesticide: (log.inputs || []).some((input) => input.kind === "pesticide" && input.name === PRODUCT),
    }))
    .sort(order);
}

// 作付ごとの使用回数（その作付を対象にした防除の記録の件数）。except の記録は数えない（直している記録）
export const sprayCount = (records, index, except = null) => records.filter((item) => item.type === "spray" && item.id !== except && item.on.includes(index)).length;

// 目的へ近づく操作。目的の記録ごとに、同じ種類と日の記録があれば対象を直し、なければ、目的にない同じ種類の記録の日を直すか、足す。
// 目的にない記録が残れば消す。目的の記録の組なら null
export function toward(records, target) {
  const wanted = (item) => target.some((want) => want.type === item.type && want.date === item.date);
  const used = new Set();
  for (const want of target) {
    const same = records.find((item) => !used.has(item.id) && item.type === want.type && item.date === want.date);
    if (same) {
      used.add(same.id);
      if (same.on.join() !== want.on.join()) {
        return { type: "log-edit", log: same.id, on: want.on };
      }
      continue;
    }
    const movable = records.find((item) => !used.has(item.id) && item.type === want.type && !wanted(item));
    if (movable) {
      return { type: "log-edit", log: movable.id, date: want.date, on: want.on };
    }
    return { type: "log-add", kind: want.type, date: want.date, on: want.on };
  }
  const extra = records.find((item) => !used.has(item.id));
  return extra ? { type: "log-delete", log: extra.id } : null;
}

export const reached = (records, target) => toward(records, target) === null;

// 操作の結果の見込み。元に戻す・やり直す・読み直すは null（元に戻すの見本と、DB の写しで見る）
export function expect(records, action) {
  if (action.type === "log-add") {
    return [...records, { id: null, type: action.kind, date: action.date, on: action.on, pesticide: action.kind === "spray" }].sort(order);
  }
  if (action.type === "log-delete") {
    return records.filter((item) => item.id !== action.log);
  }
  if (action.type === "log-edit") {
    return records.map((item) => (item.id === action.log ? { ...item, date: action.date ?? item.date, on: action.on ?? item.on } : item)).sort(order);
  }
  return null;
}

export function compare(expected, actual, label) {
  const show = (list) => list.map((item) => `${key(item)}${item.pesticide ? "（農薬あり）" : ""}`).join("  ");
  const same =
    expected.length === actual.length &&
    expected.every((want, i) => key(want) === key(actual[i]) && want.pesticide === actual[i].pesticide) &&
    expected.every((want) => !want.id || actual.some((have) => have.id === want.id && key(have) === key(want)));
  if (!same) {
    fail(`${label}の結果が見込みと違う\n  見込み: ${show(expected)}\n  DB:     ${show(actual)}`);
  }
}
