// 工程の日程の計算。日付は "YYYY-MM-DD" の文字列で扱う。
import { rectSize } from "./geometry.js";

// DB の field.work_types と同じ初期値（DB を使わないモードで使う）
// scope は、その作業をふつうどこに付けるか。block は耕起対象区画（畝立ての前まで）、bed は畝（畝立てから後）
export const DEFAULT_WORK_TYPES = [
  { code: "subsoil", label: "心土破砕", sort: 10, default_days: 1, min_gap_days: 0, scope: "block" },
  { code: "rotary", label: "ロータリー", sort: 20, default_days: 1, min_gap_days: 0, scope: "block" },
  { code: "solar_prep", label: "太陽熱消毒の用意", sort: 30, default_days: 2, min_gap_days: 0, scope: "block" },
  { code: "solar", label: "太陽熱消毒", sort: 40, default_days: 28, min_gap_days: 0, scope: "block" },
  { code: "green_sow", label: "緑肥の播種", sort: 50, default_days: 1, min_gap_days: 50, scope: "block" },
  { code: "mow", label: "緑肥の伐採（モア）", sort: 60, default_days: 1, min_gap_days: 0, scope: "block" },
  { code: "amend", label: "堆肥・石灰・基肥", sort: 70, default_days: 1, min_gap_days: 0, scope: "block" },
  { code: "incorporate", label: "すき込み（ロータリー）", sort: 80, default_days: 1, min_gap_days: 21, scope: "block" },
  { code: "ridge", label: "畝立て", sort: 90, default_days: 2, min_gap_days: 0, scope: "bed" },
  { code: "mulch", label: "マルチ張り", sort: 100, default_days: 2, min_gap_days: 0, scope: "bed" },
  { code: "plant", label: "定植・播種", sort: 110, default_days: 3, min_gap_days: 0, scope: "bed" },
  { code: "harvest", label: "収穫", sort: 120, default_days: 30, min_gap_days: 0, scope: "bed" },
  { code: "residue", label: "残渣処理", sort: 130, default_days: 1, min_gap_days: 0, scope: "bed" },
  // ほかに当てはまる種類がない工程作業。畝立ての前にも、残渣処理の後にも置ける（順番の確かめと並べ直しは、作付の中の並びで見る）
  { code: "bed_other", label: "工程作業（他）", sort: 140, default_days: 1, min_gap_days: 0, scope: "bed" },
  // ここから下は管理作業（plannable が false）。計画も実績も、入力の窓で入れる（「作業の計画」の表には出さない）
  { code: "nursery_sow", label: "育苗の播種", sort: 195, default_days: 1, min_gap_days: 0, scope: "bed", plannable: false },
  { code: "spray", label: "防除", sort: 200, default_days: 1, min_gap_days: 0, scope: "bed", plannable: false },
  { code: "topdress", label: "追肥", sort: 210, default_days: 1, min_gap_days: 0, scope: "bed", plannable: false },
  { code: "weed", label: "除草", sort: 220, default_days: 1, min_gap_days: 0, scope: "bed", plannable: false },
  { code: "water", label: "灌水", sort: 230, default_days: 1, min_gap_days: 0, scope: "bed", plannable: false },
  { code: "care", label: "株の手入れ", sort: 240, default_days: 1, min_gap_days: 0, scope: "bed", plannable: false },
  { code: "other", label: "管理作業（他）", sort: 250, default_days: 1, min_gap_days: 0, scope: "bed", plannable: false },
].sort((a, b) => a.sort - b.sort);

// 工程作業か（「作業の計画」の表で計画を入れ、順番の確認と並べ直しの対象）。
// DB の plannable が false のものは管理作業（育苗の播種、防除、追肥など。繰り返し、ほかの作業と重なってよい）
export const isPlannable = (type) => type.plannable !== false;

// 管理作業の種類。DB の作業の種類を読めないところ（計画の作業の行だけを見るところ）でも決められるよう、名前で持つ。
// 管理作業は、作付が畝にいる期間を決めない作業。期間は工程作業の実績と計画だけで決める（docs/decisions.md の「作付」）
export const MANAGEMENT_TYPES = ["nursery_sow", "spray", "topdress", "weed", "water", "care", "other"];
export const isManagement = (code) => MANAGEMENT_TYPES.includes(code);

// 株の手入れと管理作業（他）の中身（複数選べる）。中身の「その他」は、何をしたかを文字で入れる
export const WORK_ITEMS = {
  // 抜き取りは病気などの株を選んで抜くこと（密度を整える間引きとは分ける）。
  // 補植は欠株に苗を植えること、補播は発芽しなかった箇所に種をまき足すこと。中耕は土寄せと同じ日に行うことが多い
  care: ["間引き", "抜き取り", "補植", "補播", "摘葉", "摘心", "芽かき", "誘引", "摘果", "摘花", "中耕", "土寄せ", "鉢上げ"],
  other: ["発芽確認", "資材の設置", "資材の撤去", "その他"],
};

// 工程表の表示期間。全体、今日を中心に 3 か月（前後 45 日）、1 か月（前後 15 日）
export const GANTT_RANGES = { all: "全体", "3m": "3 か月", "1m": "1 か月" };

// 表示期間 kind で、画面の幅に収める期間 { from, to }。全体なら、作業のある範囲 [first, last] そのもの
export function ganttWindow(kind, first, last, today) {
  if (kind === "3m" || kind === "1m") {
    const half = kind === "3m" ? 45 : 15;
    return { from: addDays(today, -half), to: addDays(today, half) };
  }
  return { from: first, to: last };
}

// 1 日の幅（px）。days 日が width px にちょうど収まる幅。狭すぎるとき（min 未満）は min にして横に送り、
// 広すぎるとき（max より広い）は max にする
export function dayWidth(width, days, min = 5, max = 60) {
  return Math.min(max, Math.max(min, width / Math.max(days, 1)));
}

// 作業の名前に中身を添える。例: 株の手入れ（摘葉・誘引）、その他（支柱の撤去）
export function workName(label, spec = {}) {
  const items = (spec?.items || []).map((item) => (item === "その他" && spec.other ? spec.other : item)).filter(Boolean);
  return items.length ? `${label}（${items.join("・")}）` : label;
}

// 工程のひな形。区画は畝立ての前まで（「両方」は学校で習った順序）、畝は畝立てから収穫と残渣処理まで
export const TEMPLATES = {
  block: {
    green: { label: "緑肥のみ", codes: ["subsoil", "rotary", "green_sow", "mow", "amend", "incorporate"] },
    both: {
      label: "緑肥と太陽熱消毒の両方",
      codes: ["subsoil", "rotary", "solar_prep", "solar", "rotary", "green_sow", "mow", "amend", "incorporate"],
    },
    plain: { label: "緑肥、太陽熱消毒なし", codes: ["subsoil", "rotary", "amend", "rotary"] },
  },
  bed: {
    mulch: { label: "マルチあり", codes: ["ridge", "mulch", "plant", "harvest", "residue"] },
    bare: { label: "マルチなし（裸地）", codes: ["ridge", "plant", "harvest", "residue"] },
  },
};

// 作業の種類ごとの色（工程表、区画と畝の図、今週やること）
export const WORK_COLORS = {
  subsoil: "#8d6e63",
  rotary: "#a1887f",
  solar_prep: "#ffb74d",
  solar: "#f57c00",
  green_sow: "#81c784",
  mow: "#4c9a2a",
  amend: "#9575cd",
  incorporate: "#795548",
  ridge: "#4db6ac",
  mulch: "#455a64",
  plant: "#0b6b72",
  harvest: "#d81b60",
  residue: "#6d4c41",
  bed_other: "#5c6bc0",
  nursery_sow: "#7cb342",
  water: "#3b82c4",
  weed: "#558b2f",
  spray: "#b3261e",
  topdress: "#8e24aa",
  care: "#c0862a",
  other: "#90a4ae",
};

const HARVEST = "harvest";

// 作付の期間（最初の作業の開始日から、最後の作業の終了日まで）。日付がなければ null
export function worksRange(works) {
  const dated = works.filter((work) => work.plan_start && work.plan_end);
  if (!dated.length) {
    return null;
  }
  return {
    start: dated.map((work) => work.plan_start).sort()[0],
    end: dated.map((work) => work.plan_end).sort().at(-1),
  };
}

// 作付が畝にある期間。取りやめていない工程作業だけで見た worksRange。管理作業（育苗の播種など）と、取りやめた計画は入れない
export const bedRange = (works) => worksRange(works.filter((work) => !isManagement(work.work_type) && !work.cancelled_on));

// 収穫完了予定日。収穫の作業の終了日。入っていなければ null
export function harvestEnd(works) {
  const ends = works.filter((work) => work.work_type === HARVEST && work.plan_end).map((work) => work.plan_end);
  return ends.length ? ends.sort().at(-1) : null;
}

// 区画や畝が、その日にあるか。start は始まる日（null なら最初から）、end はなくなる日（null ならずっと）
export function existsOn(start, end, date) {
  return (!start || start <= date) && (!end || date < end);
}

// 期間そのものに意味がある作業（太陽熱消毒など）は、目安より短いと警告する。収穫は、短くても無理ではないので見ない
const LONG_WORK_DAYS = 7;

const toUtc = (iso) => {
  const [year, month, day] = iso.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
};

export function addDays(iso, days) {
  return new Date(toUtc(iso) + days * 864e5).toISOString().slice(0, 10);
}

// b が a の何日後か
export function diffDays(a, b) {
  return Math.round((toUtc(b) - toUtc(a)) / 864e5);
}

export function localToday(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// 台帳の日数の欄（作業の種類の日数と間隔、品目の栽培日数と収穫の日数）の上限。
// これを超える日数で日付を足すと、JavaScript の日付の範囲を超えて例外になる（#18）。DB の check 制約（sql/field.sql）と同じ値
export const MAX_DAYS = 3650;

// 作業の計画の日付の決まり（工程の計画と、作付の詳細の「計画を直す」の窓で同じ。#17）。
// 開始日だけのときは、終了日を開始日と同じ日にする（1 日の作業）。両方空は、日付のない作業
export function settleDates(start, end) {
  return { plan_start: start || null, plan_end: end || start || null };
}

// 保存できない日付なら、その理由。終了日だけの作業と、終了日が開始日より前の作業は保存しない（DB の check 制約も同じ）
export function dateError(start, end) {
  if (!start && end) {
    return "開始日を入れてください。";
  }
  if (start && end && end < start) {
    return "終了日は、開始日より後の日にしてください。";
  }
  return null;
}

// 作業の日数。開始日と終了日の両方を数える
export function workDays(work) {
  return work.plan_start && work.plan_end ? diffDays(work.plan_start, work.plan_end) + 1 : null;
}

function typeMap(types) {
  return new Map(types.map((type) => [type.code, type]));
}

function durationOf(work, types) {
  const days = workDays(work);
  return days && days > 0 ? days : types.get(work.work_type)?.default_days || 1;
}

function gapAfter(work, types) {
  return types.get(work.work_type)?.min_gap_days || 0;
}

// 次の作業が nextStart に始められるように、すべての作業を逆算して並べる。
// 最後の作業のあとにあける日数（すき込みのあとの 21 日など）も見込む
export function scheduleBefore(works, workTypes, nextStart) {
  const types = typeMap(workTypes);
  const result = works.map((work) => ({ ...work }));
  let next = nextStart;
  for (let i = result.length - 1; i >= 0; i -= 1) {
    const work = result[i];
    const days = durationOf(work, types); // 日付を書き換える前に、いまの日数を取っておく
    work.plan_end = addDays(next, -1 - gapAfter(work, types));
    work.plan_start = addDays(work.plan_end, 1 - days);
    next = work.plan_start;
  }
  return result;
}

// index 番目の作業を start に始め、それより前は逆算、後ろは順に並べる（定植・播種の日を決めて並べるときに使う）
export function scheduleAnchored(works, workTypes, index, start) {
  return [...scheduleBefore(works.slice(0, index), workTypes, start), ...scheduleForward(works.slice(index), workTypes, start)];
}

// 作業を始める日から順に、すき間なく並べる
export function scheduleForward(works, workTypes, startDate) {
  const types = typeMap(workTypes);
  const result = works.map((work) => ({ ...work }));
  let start = startDate;
  for (const work of result) {
    const days = durationOf(work, types);
    work.plan_start = start;
    work.plan_end = addDays(start, days - 1);
    start = addDays(work.plan_end, 1 + gapAfter(work, types));
  }
  return result;
}

// 品目に合わせた、作業の種類の目安。
// 品目に「定植・播種から収穫開始まで」の日数があれば、定植・播種のあとにあける日数をそこから決め、
// 「収穫の日数」があれば、収穫の標準の日数に使う。works は、その作付の作業（定植・播種の日数を見る）
export function typesForCrop(workTypes, crop, works = []) {
  if (!crop) {
    return workTypes;
  }
  const planted = works.find((work) => work.work_type === "plant");
  const base = workTypes.find((type) => type.code === "plant");
  const plantDays = (planted && workDays(planted) > 0 ? workDays(planted) : base?.default_days) || 1;
  return workTypes.map((type) => {
    if (type.code === "plant" && crop.grow_days != null) {
      return { ...type, min_gap_days: Math.max(crop.grow_days - plantDays, 0) };
    }
    if (type.code === HARVEST && crop.harvest_days != null) {
      return { ...type, default_days: crop.harvest_days };
    }
    return type;
  });
}

const monthDay = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
// 作業の期間の文字。1 日なら、その日だけ
export const dayRange = (work) => (work.plan_start === work.plan_end ? monthDay(work.plan_start) : `${monthDay(work.plan_start)}〜${monthDay(work.plan_end)}`);

// 1 つの区画、または 1 つの作付の作業の並びから、無理を探す。index は works の中の位置
// かかる日数が 1 日の作業は「0〜1 日」とみなし、前後の作業と同じ日に重ねてよい（畝立てとマルチ張りを同じ日に行うなど）。
// gap は、前の作業の終了日と次の作業の開始日のあいだの日数（同じ日なら -1）。前の作業のあとに空ける日数があるときは重ねない
export function sharesDay(before, after, gap, needed = 0) {
  return gap === -1 && needed === 0 && (workDays(before) === 1 || workDays(after) === 1);
}

// 区画の準備の作業。区画に入れた作業のうち、畝立ての前の作業（scope が bed でない種類）で、日付のあるもの。
// 区画に入れた収穫などの畝の作業と、管理作業は入れない。
// 準備は区画で 1 回とは限らず、作付と作付の合間に入れてよい（太陽熱消毒の前に、もう一作入れるなど）。
// 記録を作付に割り当てるときも、準備は次に入る作付のものとして扱う（logs.js の blockPlantings）
export function prepWorks(works, blockId, workTypes) {
  const types = typeMap(workTypes);
  return works.filter(
    (work) =>
      work.block_id === blockId &&
      !work.planting_id &&
      !isManagement(work.work_type) &&
      types.get(work.work_type)?.scope !== "bed" &&
      work.plan_start &&
      work.plan_end
  );
}

// 作付の作業 own と重なる、準備の作業。1 日の作業が同じ日に接するのは、重ならないとみなす（sharesDay と同じ）。
// 見るのは工程作業だけ（育苗の播種などの管理作業は、準備と重なってよい）
export function prepOverlaps(preps, works, workTypes) {
  const types = typeMap(workTypes);
  const own = works.filter((work) => !isManagement(work.work_type));
  // worksRange は日付のある作業だけで見るので、いちばん早い・遅い作業は、日付のある作業から見つかる
  const span = worksRange(own);
  if (!span) {
    return [];
  }
  const first = own.find((work) => work.plan_start === span.start);
  const last = own.find((work) => work.plan_end === span.end);
  return preps.filter((prep) => {
    if (prep.plan_end < span.start || prep.plan_start > span.end) {
      return false;
    }
    if (prep.plan_end === span.start && sharesDay(prep, first, -1, gapAfter(prep, types))) {
      return false;
    }
    return !(prep.plan_start === span.end && sharesDay(last, prep, -1, gapAfter(last, types)));
  });
}

// 準備の作業と重ならないように、作付の作業を並べる。arrange(start) は、start から並べた作付の作業を返す。
// 重なる準備があれば、最初の作業がその次の日（あける日数も足す）に来るように並べ直し、重ならなくなるまで繰り返す。
// 並べるのは工程作業だけ。並べ直すたびに、重なった準備より後へ進むので、終わる
export function arrangeAfterPreps(preps, workTypes, arrange, start) {
  const types = typeMap(workTypes);
  let works = arrange(start);
  for (let hit = prepOverlaps(preps, works, workTypes); hit.length; hit = prepOverlaps(preps, works, workTypes)) {
    works = arrange(addDays(hit[0].plan_end, 1 + gapAfter(hit[0], types)));
  }
  return works;
}

// 新しい作付の作業を並べ始める日の初期値。表示日と、畝ができる日の遅いほう
// 作付の作業を、新しい品目のひな形に合わせて作り直した並び（入力の窓の工程の計画で、品目を選び直したとき。2026-12-10）。
// existing は今の作業、template は新しい品目のひな形に日付まで入れた作業（新しい ID）、actualOf(work) はその作業の実績（なければ偽）。
// 実績のある作業（完了したものも）は、残して動かさない。ひな形の作業ごとに、同じ種類の今の作業を早い順に当てる:
// 実績のある作業があれば、それを残してひな形の作業は足さない。実績がなければ、最初の 1 つの ID とメモを引き継いで、ひな形の日付にする。
// どれにも当たらなかった今の作業は、実績があれば残し、なければ消す（同じ種類の作業は、実績がなければ 1 つにまとまる）。
// 実績のある作業を消さないので、作り直しで実績とのつながりは外れない。並びは日付の順（実績のある作業は実績の日）
export function rebuildWorks(existing, template, actualOf) {
  const byDate = (a, b) => (a.plan_start || "9999").localeCompare(b.plan_start || "9999");
  const pool = [...existing].sort(byDate);
  const used = new Set();
  const result = [];
  for (const work of template) {
    const same = pool.filter((item) => item.work_type === work.work_type && !used.has(item.id));
    const done = same.find((item) => actualOf(item));
    if (done) {
      used.add(done.id);
      result.push(done);
    } else if (same.length) {
      used.add(same[0].id);
      result.push({ ...same[0], plan_start: work.plan_start, plan_end: work.plan_end });
    } else {
      result.push(work);
    }
  }
  result.push(...pool.filter((item) => !used.has(item.id) && actualOf(item)));
  // sort は安定なので、同じ日の作業は、ひな形の順（残した実績の作業は、そのあと）のまま
  const dateOf = (item) => actualOf(item)?.start || item.plan_start || "9999";
  return result.sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
}

// 並べ直した作業（入力の窓の工程の計画の「並べ直す」）のうち、実績のある作業は、並べ直す前の日付に戻す（2026-12-10）。
// rebuildWorks と同じく、行った作業の日付は動かさない。動かすと、計画だけが実績から離れ、定植より前に収穫を終えたような作付になる。
// before は並べ直す前の作業、after は並べ直した作業（同じ ID）、actualOf(work) はその作業の実績（なければ偽）。並びは after のまま
export function keepActualDates(before, after, actualOf) {
  const old = new Map(before.map((work) => [work.id, work]));
  return after.map((work) => {
    const was = old.get(work.id);
    return was && actualOf(was) ? { ...work, plan_start: was.plan_start, plan_end: was.plan_end } : work;
  });
}

export const plantingStartDefault = (viewDate, bed) => (bed?.start_date && bed.start_date > viewDate ? bed.start_date : viewDate);

// 開始日だけの作業は、保存すると 1 日の作業になる（settleDates）ので、日程の無理もそのつもりで見る
const settled = (work) => (work.plan_start && !work.plan_end ? { ...work, plan_end: work.plan_start } : work);

export function sequenceProblems(works, workTypes) {
  const types = typeMap(workTypes);
  const label = (work) => types.get(work.work_type)?.label || work.work_type;
  const problems = [];
  let previous = null;
  works.map(settled).forEach((work, index) => {
    const invalid = dateError(work.plan_start, work.plan_end);
    if (invalid) {
      problems.push({ index, message: invalid });
      return;
    }
    if (!work.plan_start) {
      problems.push({ index, message: "日付が入っていません。" });
      return;
    }
    const days = workDays(work);
    const type = types.get(work.work_type);
    if (type && type.code !== HARVEST && type.default_days >= LONG_WORK_DAYS && days < type.default_days) {
      problems.push({ index, message: `${type.label}は ${type.default_days} 日が目安です（いま ${days} 日）。` });
    }
    if (previous) {
      const gap = diffDays(previous.plan_end, work.plan_start) - 1;
      const needed = gapAfter(previous, types);
      if (sharesDay(previous, work, gap, needed)) {
        // 同じ日に重ねてよい（かかる日数が 1 日の作業）
      } else if (gap < 0) {
        problems.push({ index, message: `前の作業（${label(previous)}）と重なっているか、順番が逆です。` });
      } else if (gap < needed) {
        problems.push({ index, message: `${label(previous)}のあとは ${needed} 日あけるのが目安です（いま ${gap} 日）。` });
      }
    }
    previous = work;
  });
  return problems;
}

// プラン全体から、日程の無理を探す。
// 並びの無理に加えて、区画の作業と畝の作業のつながり、作付どうしの重なり、区画や畝がある期間とのずれを見る。
// 戻り値は { block_id または planting_id, work_id（特定の作業でなければ null）, message }
export function planProblems({ blocks, beds, plantings, works: allWorks, workTypes, crops = [] }) {
  // 管理作業は、順番の確認の対象にしない（繰り返し、ほかの作業と重なってよい）
  const works = allWorks.filter((work) => !isManagement(work.work_type)).map(settled);
  const types = typeMap(workTypes);
  const label = (work) => types.get(work.work_type)?.label || work.work_type;
  const bySeq = (a, b) => a.seq - b.seq;
  const problems = [];
  const add = (owner, work, message) => problems.push({ block_id: null, planting_id: null, ...owner, work_id: work?.id || null, message });
  // 並びの中の指摘を入れる。日付のない作業（開始日も終了日もない）は、1 つずつ挙げずに件数だけにする
  const addSequence = (owner, list, localTypes = workTypes) => {
    const found = sequenceProblems(list, localTypes);
    const dated = found.filter((problem) => list[problem.index].plan_start || list[problem.index].plan_end);
    dated.forEach((problem) => add(owner, list[problem.index], problem.message));
    if (found.length > dated.length) {
      add(owner, null, `日付の入っていない作業が ${found.length - dated.length} 件あります。`);
    }
  };

  for (const block of blocks) {
    const owner = { block_id: block.id };
    const blockWorks = works.filter((work) => work.block_id === block.id).sort(bySeq);
    addSequence(owner, blockWorks);
    const range = worksRange(blockWorks);
    if (range && block.start_date && range.start < block.start_date) {
      add(owner, null, `区画が始まる日（${monthDay(block.start_date)}）より前に作業があります。`);
    }
    if (range && block.end_date && range.end >= block.end_date) {
      add(owner, null, `区画がなくなる日（${monthDay(block.end_date)}）以降に作業があります。`);
    }
    // 区画の準備の作業（畝立ての前の作業）。作付は、これと重ならないように、作付と作付の合間に入れる。
    // 区画に入れた畝の作業（収穫など。区画にある作付の作業として扱う）は、準備ではないので入れない
    const preps = prepWorks(blockWorks, block.id, workTypes);
    // 区画に入れた収穫の作業。その日に畝にある作付（その日より前に始まった、いちばんあとの作付）の収穫として見る
    const blockHarvests = blockWorks.filter((work) => work.work_type === HARVEST && work.plan_start && work.plan_end);

    for (const bed of beds.filter((item) => item.block_id === block.id)) {
      let previous = null; // 前の作付 { end: 収穫完了予定日 }
      const bedPlantings = plantings.filter((item) => item.bed_id === bed.id).sort(bySeq);
      // 作付が畝に入る日（工程作業で見る）
      const starts = bedPlantings.map((item) => bedRange(works.filter((work) => work.planting_id === item.id))?.start || null);
      for (const [index, planting] of bedPlantings.entries()) {
        const mine = { planting_id: planting.id };
        const own = works.filter((work) => work.planting_id === planting.id).sort(bySeq);
        // この作付の収穫として見る、区画の収穫の作業。この作付が始まったあと、次の作付が始まる前に始まるもの
        const nextStart = starts.slice(index + 1).find(Boolean) || null;
        const shared = blockHarvests.filter(
          (work) => (!starts[index] || starts[index] <= work.plan_start) && (!nextStart || work.plan_start < nextStart)
        );
        // 品目を登録してある作付は、その品目の日数で見る
        const crop = crops.find((item) => item.id === planting.crop_id);
        addSequence(mine, own, typesForCrop(workTypes, crop, own));
        if (crop && crop.bed_width_cm > 0) {
          const width = Math.round(rectSize(bed.shape).width * 100);
          if (Math.abs(width - crop.bed_width_cm) >= 1) {
            add(mine, null, `畝幅が、品目の設定（${crop.bed_width_cm} cm）と違います（いま ${width} cm）。`);
          }
        }
        // 前の作付、畝ができる日・なくす日、区画の準備と比べるのは、作付が畝にある期間（own は工程作業だけ。管理作業は、ほかの作付の期間と重なってよい）
        const span = worksRange(own);
        if (span) {
          const first = own.find((work) => work.plan_start === span.start);
          const overlaps = prepOverlaps(preps, own, workTypes);
          if (overlaps.length) {
            add(mine, first, `区画の作業（${overlaps.map((prep) => `${label(prep)} ${dayRange(prep)}`).join("、")}）と重なっています。`);
          }
          // この作付のための準備（前の作付の最後の日から後に始めた準備）のうち、いちばん遅く終わるもの。そのあとにあける日数を見る。
          // 重なっているときは、重なりの指摘だけにする
          const prior = preps
            .filter((prep) => prep.plan_end <= span.start && (!previous?.last || prep.plan_start >= previous.last))
            .sort((a, b) => a.plan_end.localeCompare(b.plan_end))
            .at(-1);
          if (prior && !overlaps.length) {
            const gap = diffDays(prior.plan_end, span.start) - 1;
            const needed = gapAfter(prior, types);
            if (gap >= 0 && gap < needed) {
              add(mine, first, `区画の${label(prior)}のあとは ${needed} 日あけるのが目安です（いま ${gap} 日）。`);
            }
          }
          // 前の作付の最後の日と同じ日に始めてよいのは、どちらかが 1 日の作業のとき
          const sameDay = (date, work) => span.start === date && (workDays(first) === 1 || (work && workDays(work) === 1));
          if (previous && !previous.end) {
            add(mine, first, "前の作付の収穫完了予定日が決まっていません。");
          } else if (previous && span.start <= previous.end && !sameDay(previous.end, previous.harvest)) {
            add(mine, first, `前の作付の収穫完了予定日（${monthDay(previous.end)}）より前に始まっています。`);
          } else if (previous && previous.last && span.start <= previous.last && !sameDay(previous.last, previous.lastWork)) {
            // 収穫のあとの残渣処理などが、まだ終わっていない
            add(mine, first, `前の作付の作業が終わる日（${monthDay(previous.last)}）より前に始まっています。`);
          }
          if (bed.start_date && span.start < bed.start_date) {
            add(mine, null, `畝ができる日（${monthDay(bed.start_date)}）より前に作業があります。`);
          }
          // なくす日は、新しい区画へ引き継ぐ日。その日の作業（残渣処理など）は、古い畝の作業として認める
          if (bed.removed_on && span.end > bed.removed_on) {
            add(mine, null, `畝をなくす日（${monthDay(bed.removed_on)}）より後に作業があります。`);
          }
        }
        const dated = [...own, ...shared].filter((work) => work.plan_start && work.plan_end);
        previous = {
          end: harvestEnd([...own, ...shared]),
          harvest: dated.filter((work) => work.work_type === HARVEST).sort((a, b) => a.plan_end.localeCompare(b.plan_end)).at(-1) || null,
          // 区画の収穫の終わりは end に入るので、ここには作付自身の作業の終わりだけでよい（end より遅いときだけ、下の指摘に使う）
          last: span?.end || null,
          lastWork: [...dated].sort((a, b) => a.plan_end.localeCompare(b.plan_end)).at(-1) || null,
        };
      }
    }
  }
  return problems;
}

// today から days 日のあいだにかかる作業。なければ、次に来る作業を 1 日ぶん返す
export function dueWorks(works, today, days = 7) {
  const until = addDays(today, days - 1);
  const dated = works.filter((work) => work.plan_start && work.plan_end).sort((a, b) => a.plan_start.localeCompare(b.plan_start));
  const due = dated.filter((work) => work.plan_start <= until && work.plan_end >= today);
  if (due.length) {
    return { due, upcoming: [] };
  }
  const next = dated.find((work) => work.plan_start > until);
  return { due: [], upcoming: next ? dated.filter((work) => work.plan_start === next.plan_start) : [] };
}
