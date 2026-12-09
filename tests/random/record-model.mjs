// 作業の実績（記録）の粗い見本（tests/random/record-goal.mjs が使う）。記録を、作業の種類・日・対象（作付の位置の並びか、区画）で持ち、
// 目的の記録の組を作り、目的へ近づく操作を決め、結果を見込む。防除は、試しの農薬 1 剤を使う記録として、作付ごとの使用回数を数える。
// 使用回数は、アプリの計算（logs.js の pesticideCounts）を写さず、「その作付か区画を対象にした防除の記録の件数」として数える
// （区画の記録は、その日に区画にある畝の作付の記録として数える。試しでは、どの日も両方の畝に作付がある）。
// 収穫は、作付ごとの収穫の計画につなげられる。linked はつないだ作付の位置、finishes は「この日で終わり」（計画の作業を完了にする）。
// つなげるのは、まだ完了していない計画だけ（ほかの記録が「この日で終わり」で完了させた計画にはつながない。log-view.js の candidateWorks）。
// テストのファイルではない（直接は流さない）。使い方は docs/development.md の「操作を乱数で選んで流す」
import { ID } from "../e2e/browser.mjs";
import { fail } from "./tools.mjs";

const AT = "2026-01-01T00:00:00Z";
const AREA = [[0, 0], [40, 0], [40, 20], [0, 20]];
const bed = (seq) => ({ id: ID[`bed${seq}`], plan_id: ID.p1, block_id: ID.b1, seq, shape: [[seq * 3, 2], [seq * 3 + 1, 2], [seq * 3 + 1, 18], [seq * 3, 18]], start_date: null, removed_on: null });

export const PLANTINGS = [ID.pl1, ID.pl2];
export const PRODUCT = "試験乳剤";
// 作付 i の作業の ID（収穫の計画は harvestWork(i)）
export const harvestWork = (i, type = "harvest") => ID[`w${i + 1}${type}`];
// 区画 1 つに畝 2 本。どちらにも試験菜を植え、工程の計画は 10 月の畝立てから 12/1 の残渣処理まで（11 月は両方の畝に作付がある。
// 収穫の計画は 11/1〜11/30）。農薬は試験乳剤 1 剤（使い方 1 つ。選ぶと使い方も決まる）
export const recordSeed = () => ({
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
  crops: [{ id: ID.c1, name: "試験菜", mulch: false, bed_width_cm: 100, aisle_width_cm: 60 }],
  famic: {
    products: [{ reg_no: 90001, ord: 1, name: PRODUCT, name_search: PRODUCT, kind: "殺虫剤", use_type: "殺虫剤", formulation: "乳剤", ingredient: "試験成分", count_ingredient: "試験成分" }],
    uses: [{ id: 1, reg_no: 90001, crop: "試験菜", target: "アブラムシ類", method: "散布", dilution_text: "1000倍", dilution_min: 1000, dilution_max: 1000, liquid_text: "100～300L/10a", timing_text: "収穫7日前まで", times_text: "3回以内" }],
    rac: [{ ingredient: "試験成分", committee: "IRAC", code: "4A" }],
  },
});

export const TYPES = ["weed", "spray", "harvest"];
export const DATES = ["2026-11-02", "2026-11-09", "2026-11-16"];
// 対象の組。作付の位置（0 は畝 1 の作付）か、区画（"block"）。収穫は区画では選ばない（畝ごとに計画につなぐため）
export const TARGET_SETS = [[0], [1], [0, 1], "block"];
export const targetSets = (type) => (type === "harvest" ? TARGET_SETS.filter((on) => on !== "block") : TARGET_SETS);
const NAMES = { weed: "除草", spray: "防除", harvest: "収穫" };
const onText = (on) => (on === "block" ? "block" : on.join(","));
const linkText = (record) => (record.linked.length ? `→計画${record.linked.join(",")}${record.finishes ? "完了" : ""}` : "");

const key = (record) => `${record.date}|${record.type}|${onText(record.on)}${linkText(record)}`;
const order = (a, b) => key(a).localeCompare(key(b));

// 収穫の記録の、計画とのつながり。つなぐなら対象の作付すべて、終わりにするかは乱数で
export const linkFor = (type, on, { next }) => {
  if (type !== "harvest" || next() < 0.4) {
    return { linked: [], finishes: false };
  }
  return { linked: on, finishes: next() < 0.5 };
};

// 目的。種類と日の組は重ねない（同じ日の同じ作業は 1 件）。0〜4 件
export function newTarget(random) {
  const { next, pick } = random;
  const result = [];
  const count = Math.floor(next() * 5);
  for (let i = 0; i < count * 3 && result.length < count; i += 1) {
    const type = pick(TYPES);
    const on = pick(targetSets(type));
    const record = { type, date: pick(DATES), on, ...linkFor(type, on, random) };
    // 同じ作付の計画を完了させる記録は 1 件まで（2 件あると、どちらを先に入れても、後の記録はつなげない）
    if (record.finishes && result.some((item) => item.finishes && item.linked.some((i) => record.linked.includes(i)))) {
      record.finishes = false;
    }
    if (!result.some((item) => item.type === record.type && item.date === record.date)) {
      result.push(record);
    }
  }
  return result.sort(order);
}

const onLabel = (on) => (on === "block" ? "区" : on.map((i) => i + 1).join(""));
export const describe = (records) =>
  records.length
    ? records.map((item) => `${item.date.slice(5)}${NAMES[item.type]}[${onLabel(item.on)}]${item.linked.length ? `→計画${item.finishes ? "（完了）" : ""}` : ""}`).join(" ")
    : "なし";

// DB の記録を読む。on は対象の作付の位置か "block"（区画だけを対象にした記録）、linked は計画の作業につないだ作付の位置、
// pesticide は試しの農薬を使っているか。finishes は、計画につないだときだけ見る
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
    .sort(order);
}

const covers = (on, index) => on === "block" || on.includes(index);
// 作付ごとの使用回数（その作付か区画を対象にした防除の記録の件数）。except の記録は数えない（直している記録）
export const sprayCount = (records, index, except = null) => records.filter((item) => item.type === "spray" && item.id !== except && covers(item.on, index)).length;
// 作付の収穫の計画につながった記録の件数と、完了か（つながった記録のどれかが「この日で終わり」）
export const harvestState = (records, index) => {
  const linked = records.filter((item) => item.linked.includes(index));
  return { links: linked.length, done: linked.some((item) => item.finishes) };
};

// 目的へ近づく操作。目的の記録ごとに、同じ種類と日の記録があれば対象を直し、なければ、目的にない同じ種類の記録の日を直すか、足す。
// 目的にない記録が残れば消す。目的の記録の組なら null。
// 対象を畝と区画のあいだで替えるときと、計画とのつながりが違うときは、窓で選び直さずに、消して入れ直す
export function toward(records, target) {
  const wanted = (item) => target.some((want) => want.type === item.type && want.date === item.date);
  const sameLink = (a, b) => a.linked.join() === b.linked.join() && a.finishes === b.finishes;
  const editable = (have, want) => have.on !== "block" && want.on !== "block" && have.linked.length === 0 && want.linked.length === 0;
  const add = (want) => ({ type: "log-add", kind: want.type, date: want.date, on: want.on, linked: want.linked, finishes: want.finishes });
  const used = new Set();
  // 計画を完了させる記録は、最後に入れる（先に完了させると、同じ計画につなぐほかの記録を、あとから入れられない）
  for (const want of [...target].sort((a, b) => Number(a.finishes) - Number(b.finishes))) {
    const same = records.find((item) => !used.has(item.id) && item.type === want.type && item.date === want.date);
    if (same) {
      used.add(same.id);
      if (onText(same.on) === onText(want.on) && sameLink(same, want)) {
        continue;
      }
      return editable(same, want) ? { type: "log-edit", log: same.id, on: want.on } : { type: "log-delete", log: same.id };
    }
    // 完了した計画につなぎたいときは、先に完了させている記録を消す（目的にあれば、あとで入れ直す）
    const blocking = records.find((item) => item.finishes && item.linked.some((i) => want.linked.includes(i)));
    if (blocking && want.linked.length) {
      return { type: "log-delete", log: blocking.id };
    }
    const movable = records.find((item) => !used.has(item.id) && item.type === want.type && !wanted(item) && (onText(item.on) === onText(want.on) ? sameLink(item, want) : editable(item, want)));
    if (movable) {
      return onText(movable.on) === onText(want.on) ? { type: "log-edit", log: movable.id, date: want.date } : { type: "log-edit", log: movable.id, date: want.date, on: want.on };
    }
    return add(want);
  }
  const extra = records.find((item) => !used.has(item.id));
  return extra ? { type: "log-delete", log: extra.id } : null;
}

export const reached = (records, target) => toward(records, target) === null;

// 操作の結果の見込み。元に戻す・やり直す・読み直すは null（元に戻すの見本と、DB の写しで見る）
export function expect(records, action) {
  if (action.type === "log-add") {
    const linked = (action.linked ?? []).filter((i) => !harvestState(records, i).done);
    return [...records, { id: null, type: action.kind, date: action.date, on: action.on, linked, finishes: linked.length ? Boolean(action.finishes) : false, pesticide: action.kind === "spray" }].sort(order);
  }
  if (action.type === "log-delete") {
    return records.filter((item) => item.id !== action.log);
  }
  if (action.type === "log-edit") {
    // 対象から外した作付は、計画とのつながりも外れる。足した作付は、つながない（窓は、つなぐ候補を印なしで出す）
    const edit = (item) => {
      const on = action.on ?? item.on;
      const linked = on === "block" ? [] : item.linked.filter((i) => on.includes(i));
      return { ...item, date: action.date ?? item.date, on, linked, finishes: linked.length ? item.finishes : false };
    };
    return records.map((item) => (item.id === action.log ? edit(item) : item)).sort(order);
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
