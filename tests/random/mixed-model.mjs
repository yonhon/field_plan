// 工程の計画と作業の実績を混ぜた粗い見本（tests/random/mixed-goal.mjs が使う）。作付は planting-model.mjs の見本をそのまま使い、
// 記録は、作付 1 つを対象にした除草・防除・収穫として、対象の作付の ID で持つ（作付の位置は、足したり消したりすると変わるため）。
// 画面をまたぐ決まり（2026-12-10 に試して確かめた）:
// - 工程の計画で作付を消すと、その作付だけを対象にした記録は消える（確かめの窓が、外す件数と消える件数を出す）
// - 並べ直しても、品目を選び直しても、記録はそのまま（記録の日は動かない）
// - 計画につないだ記録のある作付も、作業を作り直せる。実績のある作業は残して動かさないので、記録のつながりも残る（2026-12-10 から）
// - 作付が畝に入った日（次の作付に切り替わる日）は、工程作業（ここでは収穫）の記録があれば最初のその記録の日、なければ計画の
//   最初の作業の日（logs.js の plantingStart。版 5。docs/decisions.md の「作付」）。除草・防除（管理作業）の記録は数えない。
//   窓の対象の一覧には、その日に畝にある作付が出る。ほかの作付は「畝にいない作付」に出る。次に畝に入る作付はどの作業でも出て、
//   出てから 60 日までの前の作付は管理作業のときだけ出る
// - 前の作付の、新しい切り替わりの日より後の除草・防除の記録は、前の作付の記録として残る（保存の前に確かめの窓が出る）
// テストのファイルではない（直接は流さない）。使い方は docs/development.md の「操作を乱数で選んで流す」
import { ID } from "../e2e/browser.mjs";
import { seed } from "../e2e/strip-tools.mjs";
import { CROPS, addDays, describe as describePlantings, expect as expectPlantings, plantingLayout, toward as plantingToward } from "./planting-model.mjs";
import { recordSeed } from "./record-model.mjs";
import { fail } from "./tools.mjs";

export const BEDS = [ID.bed1, ID.bed2];
export const PRODUCT = "試験乳剤";
// 作付の時期。実績は先の日には入れないので、今日（2026-12）より前に収まる 2026 年の 3 月と 8 月にする
const WINDOWS = ["2026-03-01", "2026-08-01"];
// 記録の日は、対象の作付の定植日から数えた日。収穫の計画は定植日の 50 日後から 14 日間（CROPS の grow_days と harvest_days）
export const OFFSETS = { weed: [10, 20], spray: [12, 24], harvest: [52, 58] };
const NAMES = { weed: "除草", spray: "防除", harvest: "収穫" };

// 畝 2 本、作付なし。実際に使うプランを決め（実績を入れるため）、品目は planting-model.mjs の 2 つ、農薬は record-model.mjs の 1 剤
export const mixedSeed = () => {
  const data = { ...seed(2), crops: CROPS, famic: recordSeed().famic };
  data.fields = data.fields.map((field) => ({ ...field, active_plan_id: ID.p1 }));
  return data;
};

// 目的。作付は畝ごとに 0〜2 つ（時期の順）。記録は作付ごとに 0〜2 件で、{ type, at: [畝の位置, 何作目], offset, link, finishes }。
// 同じ作付の同じ日の同じ作業は 1 件。収穫は 6 割を計画につなぎ、そのうち半分を「この日で終わり」にする（作付ごとに 1 件まで）
export function newTarget({ next, pick }) {
  const plantings = Object.fromEntries(
    BEDS.map((bed) => [bed, Array.from({ length: Math.floor(next() * 3) }, (_, i) => ({ crop: pick(CROPS).name, plant: addDays(WINDOWS[i], Math.floor(next() * 28)) }))])
  );
  const records = [];
  BEDS.forEach((bed, k) =>
    plantings[bed].forEach((_, j) => {
      const mine = [];
      for (let n = Math.floor(next() * 3); n > 0; n -= 1) {
        const type = pick(Object.keys(OFFSETS));
        const offset = pick(OFFSETS[type]);
        const link = type === "harvest" && next() < 0.6;
        if (!mine.some((item) => item.type === type && item.offset === offset)) {
          mine.push({ type, at: [k, j], offset, link, finishes: false });
        }
      }
      // 計画を終わらせるのは、その作付の計画につなぐ収穫のうち、いちばん遅いものだけ（日の順に入れても、後の収穫をつなげる）
      const last = mine.filter((item) => item.link).sort((a, b) => b.offset - a.offset)[0];
      if (last && next() < 0.5) {
        last.finishes = true;
      }
      records.push(...mine);
    })
  );
  return { plantings, records };
}

// DB の記録を読む。on は対象の作付の ID（作付 1 つ）、linked は計画の作業につないだか、finishes は計画につないだときだけ見る
export function recordsOf(data) {
  return (data.workLogs || [])
    .map((log) => {
      const targets = log.targets || [];
      const linked = targets.some((target) => target.work_id);
      return {
        id: log.id,
        type: log.work_type,
        date: log.date,
        on: targets.map((target) => target.planting_id).filter(Boolean).sort().join(","),
        linked,
        finishes: linked ? Boolean(log.finishes) : false,
        pesticide: (log.inputs || []).some((input) => input.kind === "pesticide" && input.name === PRODUCT),
      };
    })
    .sort((a, b) => key(a).localeCompare(key(b)));
}

export const layout = (data) => ({ plantings: plantingLayout(data, BEDS), records: recordsOf(data) });

const key = (record) => `${record.date}|${record.type}|${record.on}|${record.linked ? "計画" : ""}${record.finishes ? "完了" : ""}`;
// 作付の ID の頭 4 文字で、記録を短く書く
export function describe(model) {
  const where = new Map(BEDS.flatMap((bed, k) => model.plantings[bed].map((item, j) => [item.id, `${k + 1}-${j + 1}`])));
  const records = model.records.map((item) => `${item.date.slice(5)}${NAMES[item.type] ?? item.type}[${where.get(item.on) ?? "なし"}]${item.linked ? `→計画${item.finishes ? "（完了）" : ""}` : ""}`);
  return `${describePlantings(model.plantings)}｜${records.join(" ") || "記録なし"}`;
}

// 目的の記録を、今の作付に当てはめる（目的の作付に届いているときだけ呼ぶ）。返すのは見本と同じ形
const resolved = (model, target) =>
  target.records.map((want) => {
    const planting = model.plantings[BEDS[want.at[0]]][want.at[1]];
    return { type: want.type, date: addDays(planting.plant, want.offset), on: planting.id, linked: want.link, finishes: want.finishes, pesticide: want.type === "spray" };
  });

// 作付が畝に入った日。収穫の記録があれば最初のその記録の日、なければ計画の最初の作業の日（定植日から数えた日のうち、いちばん早いもの）
const AFTER_BED_DAYS = 60;
const MANAGEMENT = ["weed", "spray"];
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
function startOf(model, item) {
  const recorded = model.records.filter((record) => record.on === item.id && !MANAGEMENT.includes(record.type)).map((record) => record.date).sort()[0];
  return recorded || addDays(item.plant, Math.min(0, ...(item.offsets || [0])));
}
// その作付に、date の type の記録を窓で付けられるか。"now"（一覧に出る）、"outside"（「畝にいない作付」に出る）、false（出ない）
export function selectable(model, plantingId, date, type) {
  const bed = BEDS.find((id) => model.plantings[id].some((item) => item.id === plantingId));
  if (!bed) {
    return false;
  }
  const list = model.plantings[bed];
  const started = list.filter((item) => startOf(model, item) <= date);
  const current = started.at(-1) || list[0];
  if (current.id === plantingId) {
    return "now";
  }
  const next = list.find((item) => item !== current && !started.includes(item));
  const past = started[started.indexOf(current) - 1];
  const left = MANAGEMENT.includes(type) && past && daysBetween(startOf(model, current), date) <= AFTER_BED_DAYS;
  return next?.id === plantingId || (left && past.id === plantingId) ? "outside" : false;
}

// 記録の日を直せるか（アプリの log-view.js の draftShifts と、logs.js の startShifts）。直しても対象の作付はそのまま残り、直した日も、
// 収穫なら作付が畝に入る日に数える。窓でその作付を選べる日（直した記録を含めて数える）で、前へ動かしたときは、同じ畝の前の作付の
// 収穫の記録と重ならない（前の作付の収穫の記録が、新しい切り替わりの日より後にない）こと。前の作付の除草・防除の記録は重なってよい
// （前の作付の記録として残る。版 5）。前の作付が畝に入る日より前にもできない
export function editable(model, record, date) {
  const others = model.records.filter((item) => item.id !== record.id);
  const moved = { ...model, records: [...others, { ...record, date }] };
  if (!selectable(moved, record.on, date, record.type)) {
    return false;
  }
  const list = model.plantings[BEDS.find((id) => model.plantings[id].some((item) => item.id === record.on))];
  const planting = list.find((item) => item.id === record.on);
  const to = startOf(moved, planting);
  if (to >= startOf(model, planting)) {
    return true;
  }
  const before = list.slice(0, list.indexOf(planting));
  // 前の作付より先に畝に入ることになる日にもできない（logs.js の startShifts の ahead）
  if (before.some((item) => startOf(model, item) > to)) {
    return false;
  }
  const earlier = new Set(before.map((item) => item.id));
  return !others.some((item) => earlier.has(item.on) && !MANAGEMENT.includes(item.type) && item.date > to);
}

// 新しい記録を、その作付に付けて保存できるか。窓に出て（selectable）、収穫で次の作付を前へ動かすなら、前の作付の収穫の記録と
// 重ならないこと（editable と同じ見方。重なると、アプリは「この日には入れられません」と断る）
export const addable = (model, plantingId, date, type) =>
  Boolean(selectable(model, plantingId, date, type)) && editable(model, { id: "new", type, on: plantingId, date }, date);

// 作付ごとの使用回数（その作付を対象にした防除の記録の件数）と、収穫の計画につながった記録
export const sprayCount = (records, plantingId, except = null) => records.filter((item) => item.type === "spray" && item.id !== except && item.on === plantingId).length;
export const harvestState = (records, plantingId) => {
  const linked = records.filter((item) => item.on === plantingId && item.linked);
  return { links: linked.length, done: linked.some((item) => item.finishes) };
};

// 目的へ近づく操作。先に作付をそろえ（planting-model.mjs の toward）、そのあと記録をそろえる
export function toward(model, target) {
  const action = plantingToward(model.plantings, target.plantings);
  if (action) {
    return action;
  }
  return recordToward(model, resolved(model, target));
}

// 記録をそろえる（record-model.mjs の toward と同じ考え。対象は作付 1 つ）。人と同じく日の順に入れる（最初の記録が作付の
// 切り替わりになる）。計画を終わらせる記録は、目的を作るときに、その作付のいちばん遅い収穫にしてある。
// 終わった計画につなぎたい記録があれば、終わらせた記録を先に消す（終わった計画にはつなげない）。
// 入れたい記録の日に、その作付を窓で選べないとき（後の日の記録で、切り替わりが後ろにずれている）は、その記録を先に消す
function recordToward(model, wants) {
  const { records } = model;
  const same = (a, b) => a.type === b.type && a.on === b.on && a.date === b.date;
  const sameLink = (a, b) => a.linked === b.linked && a.finishes === b.finishes;
  const used = new Set();
  for (const want of [...wants].sort((a, b) => a.date.localeCompare(b.date) || Number(a.finishes) - Number(b.finishes))) {
    const have = records.find((item) => !used.has(item.id) && same(item, want));
    if (have) {
      used.add(have.id);
      if (!sameLink(have, want)) {
        return { type: "log-delete", log: have.id };
      }
      continue;
    }
    const blocking = records.find((item) => item.on === want.on && item.finishes);
    if (want.linked && blocking) {
      return { type: "log-delete", log: blocking.id };
    }
    const movable = records.find((item) => !used.has(item.id) && item.type === want.type && item.on === want.on && sameLink(item, want) && !wants.some((other) => same(item, other)));
    if (movable && editable(model, movable, want.date)) {
      return { type: "log-edit", log: movable.id, date: want.date };
    }
    if (!addable(model, want.on, want.date, want.type)) {
      const later = records.filter((item) => item.on === want.on && item.date > want.date).sort((a, b) => a.date.localeCompare(b.date))[0];
      if (later) {
        return { type: "log-delete", log: later.id };
      }
    }
    return { type: "log-add", kind: want.type, date: want.date, on: [want.on], link: want.linked, finishes: want.finishes };
  }
  const extra = records.find((item) => !used.has(item.id));
  return extra ? { type: "log-delete", log: extra.id } : null;
}

export const reached = (model, target) => toward(model, target) === null;

// 操作の結果の見込み。元に戻す・やり直す・読み直すは null（元に戻すの見本と、DB の写しで見る）
export function expect(model, action) {
  // アプリが断る作付の追加（mixed-compare.mjs の候補）は、何も変えない
  if (action.refused) {
    return { plantings: model.plantings, records: model.records };
  }
  if (action.type.startsWith("process-")) {
    const plantings = expectPlantings(model.plantings, action);
    if (!plantings) {
      return null;
    }
    // 計画の実績（収穫の記録）がつながった作付。収穫の作業に実績があるので、アプリは日付を動かさない
    const linked = model.records.some((item) => item.on === action.planting && item.linked);
    const item = linked && Object.values(plantings).flat().find((planting) => planting.id === action.planting);
    if (item && action.type === "process-arrange") {
      // 並べ直しても、実績のある収穫の作業は元の日のまま（process-editor.js の arrange、schedule.js の keepActualDates）。
      // 定植日から数えた日は、定植日を動かした分だけ変わる
      const was = Object.values(model.plantings).flat().find((planting) => planting.id === action.planting);
      const shift = daysBetween(action.date, was.plant);
      item.offsets = item.offsets ? item.offsets.map((offset, i) => (item.types[i] === "harvest" ? was.offsets[i] + shift : offset)) : null;
    }
    if (item && action.type === "process-rebuild") {
      // 作り直しても、実績のある収穫の作業は残り、並びは日付の順（実績のある作業は実績の日。schedule.js の rebuildWorks）。
      // 実績の日しだいで収穫が前に来ることがあるので、並びは見ず、作業の種類がそろうかだけを見る
      item.anyOrder = true;
    }
    // 消した作付だけを対象にした記録は消える。ほかの工程の計画の操作では、記録は変わらない
    const records = action.type === "process-delete" ? model.records.filter((item) => item.on !== action.planting) : model.records;
    return { plantings, records };
  }
  if (action.type === "log-add") {
    const on = action.on.join(",");
    // つなげるのは、まだ終わっていない計画だけ
    const linked = Boolean(action.link) && !harvestState(model.records, on).done;
    const record = { id: null, type: action.kind, date: action.date, on, linked, finishes: linked && Boolean(action.finishes), pesticide: action.kind === "spray" };
    return { plantings: model.plantings, records: [...model.records, record].sort((a, b) => key(a).localeCompare(key(b))) };
  }
  if (action.type === "log-delete") {
    return { plantings: model.plantings, records: model.records.filter((item) => item.id !== action.log) };
  }
  if (action.type === "log-edit") {
    const records = model.records.map((item) => (item.id === action.log ? { ...item, date: action.date ?? item.date } : item)).sort((a, b) => key(a).localeCompare(key(b)));
    return { plantings: model.plantings, records };
  }
  return null;
}

export function compareRecords(expected, actual, label) {
  const show = (list) => list.map((item) => `${key(item)}${item.pesticide ? "（農薬あり）" : ""}`).join("  ");
  const same =
    expected.length === actual.length &&
    expected.every((want, i) => key(want) === key(actual[i]) && want.pesticide === actual[i].pesticide) &&
    expected.every((want) => !want.id || actual.some((have) => have.id === want.id && key(have) === key(want)));
  if (!same) {
    fail(`${label}の結果が見込みと違う（記録）\n  見込み: ${show(expected)}\n  DB:     ${show(actual)}`);
  }
}
