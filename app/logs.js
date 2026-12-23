// 作業の記録の計算。画面（log-view.js）とテストから使う。
// 記録はプランではなく圃場に付け、実際に使うプランの区画・畝・作付・作業へは ID でつなぐ。
import { bedAngle, centroid, crossRange, polygonArea, polygonsOverlap, rectSize } from "./geometry.js";
import { addDays, bedRange, diffDays, existsOn, isManagement } from "./schedule.js";

const bySeq = (a, b) => a.seq - b.seq;

// 工程作業の実績か。作付が畝にいる期間は、工程作業の実績と計画だけで決める（管理作業は期間を変えない。docs/decisions.md の「作付」）。
// 作業の種類のない記録（試しのデータ）は工程作業として扱う
const isProcessLog = (log) => !isManagement(log.work_type);

// 畝を出た作付を、出荷調整などの対象に出す日数。畝を出た日（次の作付が畝に入った日、または畝・区画をなくした日）から数える
export const AFTER_BED_DAYS = 60;

// 畝＋通路の面積（㎡）。畝の長さ ×（畝幅＋両隣との隙間の半分ずつ）。
// 端の畝は、区画の端までの隙間を全部持つ。こうすると、区画の中の畝の面積を足すと区画の面積とほぼ同じになる。
// beds は同じ区画の、同じ日にある畝。返り値は 畝の ID → 面積
export function bedAreas(block, beds) {
  const areas = new Map();
  if (!beds.length) {
    return areas;
  }
  const angle = bedAngle(beds[0].shape);
  const items = beds
    .map((bed) => {
      const range = crossRange(bed.shape, centroid(bed.shape), angle);
      return { bed, min: range.min, max: range.max, length: rectSize(bed.shape).length };
    })
    .sort((a, b) => a.min - b.min);
  const edge = crossRange(block.shape, centroid(block.shape), angle);
  items.forEach((item, i) => {
    const before = i ? (item.min - items[i - 1].max) / 2 : item.min - edge.min;
    const after = i < items.length - 1 ? (items[i + 1].min - item.max) / 2 : edge.max - item.max;
    areas.set(item.bed.id, item.length * (item.max - item.min + Math.max(before, 0) + Math.max(after, 0)));
  });
  return areas;
}

// 作付が畝に入った日。その作付の工程作業の実績があれば、その最初の日。なければ、取りやめていない工程作業の計画の最初の日
// （schedule.js の bedRange）。管理作業（育苗の播種、防除など）の計画と実績は数えない。区画の作業・記録を作付に付けた写し
// （from_block）も数えない。どちらもなければ null（docs/decisions.md の「作付」）
export function plantingStart(planting, works, logs = []) {
  const recorded = logs
    .filter((log) => isProcessLog(log) && (log.targets || []).some((target) => target.planting_id === planting.id && !target.from_block))
    .map((log) => log.date)
    .sort()[0];
  return recorded || bedRange(works.filter((work) => work.planting_id === planting.id && !work.from_block))?.start || null;
}

// 計画の上ではもう畝にいる日なのに、最初の工程作業の実績の日がまだ来ていないので、畝にいない扱いの作付（作付が畝に入る日は、
// 工程作業の実績があれば最初の実績の日。docs/decisions.md の「作付」）。入力の窓で、一覧に前の作付が出ているわけを添えるのに使う。返り値は [{ planting, start }]
export function lateStarts({ plantings, works, logs }, date) {
  return plantings
    .map((planting) => ({
      planting,
      start: plantingStart(planting, works, logs),
      planned: bedRange(works.filter((work) => work.planting_id === planting.id && !work.from_block))?.start,
    }))
    .filter((item) => item.planned && item.planned <= date && item.start > date)
    .map(({ planting, start }) => ({ planting, start }));
}

// 実績を入れる・直すとき、その実績の対象の作付が畝に入る日の変わり方（docs/decisions.md の「作付」）。logs は直している実績を除いた実績、
// before は直す前の実績（新しく入れるときは null）、after は入れる・直したあとの実績。after で対象にしている作付のうち、
// 畝に入る日が変わるものを返す: [{ planting, from, to, conflict, ahead, plans, later }]。from は before を入れた形（新しく入れるときと、
// before の対象になかった作付は、その実績を足す前）の畝に入る日、to は after を入れた形の畝に入る日。
// 前へ動くとき（from がないときも）は、同じ畝の前の作付を、畝を to でなくすときと同じに見る（bedRemoval）。
// conflict は、前の作付の、to より後まで続く工程作業の実績のいちばん遅い終えた日（あれば、前の作付がまだ畝にいる日と重なるので、
// 入れられない・直せない）。ahead は、to より後に畝に入る前の作付（あれば、前の作付より先に畝に入ることになるので、入れられない・
// 直せない。工程の計画で作付を足すときの settlePrevious と同じ）。plans は、前の作付の to より後に残る工程作業の計画（実績の窓では取りやめずに書き添える）。
// later は、前の作付の to より後の管理作業の実績と計画（了承を得て、前の作付の作業として残す）。
// 後ろへ動くときは見ない（直す前からの重なりで、直してできたものでない）。
// 管理作業の実績と、区画から写した対象（from_block）は、plantingStart が数えないので、畝に入る日は変わらない
export function startShifts({ plantings, works, logs }, before, after) {
  const result = [];
  for (const id of new Set((after.targets || []).map((target) => target.planting_id))) {
    const planting = plantings.find((item) => item.id === id);
    if (!planting) {
      continue;
    }
    const from = plantingStart(planting, works, before ? [...logs, before] : logs);
    const to = plantingStart(planting, works, [...logs, after]);
    if (from === to) {
      continue;
    }
    const earlier = plantings.filter((item) => item.bed_id === planting.bed_id && item.seq < planting.seq);
    const removal = !from || to < from ? bedRemoval({ plantings: earlier, works, logs, date: to }) : null;
    result.push({
      planting,
      from,
      to,
      conflict: removal?.last || null,
      ahead: removal?.future || [],
      plans: removal?.cancel || [],
      later: removal?.later || { logs: [], works: [] },
    });
  }
  return result;
}

// 管理作業の実績と計画の件数の文（例:「管理作業（実績 1 件、計画 2 件）」）。later は bedRemoval の later。なければ空
export function laterText(later) {
  const parts = [later.logs.length ? `実績 ${later.logs.length} 件` : "", later.works.length ? `計画 ${later.works.length} 件` : ""].filter(Boolean);
  return parts.length ? `管理作業（${parts.join("、")}）` : "";
}

// 作付に、日付のある作業か記録が 1 つでもあるか（管理作業も含めて）
const hasDates = (planting, works, logs) =>
  works.some((work) => work.planting_id === planting.id && work.plan_start) ||
  logs.some((log) => (log.targets || []).some((target) => target.planting_id === planting.id));

// ---- 区画の作業と、区画を対象にした記録 ----
// 作付の画面には、その区画の作業と、区画を対象にした記録も出す。作付ごとの計算（農薬の使用回数、収穫前日数の指摘、
// 収穫の計画、収穫量の実績など）でも、それを、その日に区画にある畝の作付の作業・記録として扱う（2026-11-24）。
// 作付自身の作業・記録と合わせて、どれも有効にする（どちらかを優先しない）。

// その日に、区画の作業・記録を分ける畝の作付を求める関数を作る。その日になくした畝があればその畝（なくす日は片付けの日で、
// その日の作業・記録は古い畝のもの。同じ日にできた畝より先に見る。2026-12-07）、なければその日にある畝、
// それもなければあとでできる畝（畝立ての前の準備）。その畝ごとに、
// その日に畝にある作付（plantingOnDate。その日までに始まった、いちばんあとの作付。まだどれも始まっていなければ次に入る作付）。
// 作付は、次の作付が始まるまで畝にある（作付自身の最後の作業や記録のあとに、区画で収穫する作付もある。2026-11-24）。作付のない畝は入れない。
// 返す関数は (区画の ID, 日付) → [{ planting, bed, weight（畝＋通路の面積） }]。作付が始まる日は、作付自身の作業と記録から求める
export function blockPlantings({ blocks, beds, plantings, works, logs = [] }) {
  const cache = new Map();
  return (blockId, date) => {
    const key = `${blockId}:${date}`;
    if (cache.has(key)) {
      return cache.get(key);
    }
    const block = blocks.find((item) => item.id === blockId);
    let chosen = [];
    if (block && date) {
      const all = beds.filter((bed) => bed.block_id === blockId);
      const ended = all.filter((bed) => bed.removed_on === date);
      let live = ended.length ? ended : all.filter((bed) => existsOn(bed.start_date, bed.removed_on, date));
      if (!live.length) {
        live = all.filter((bed) => bed.start_date && bed.start_date > date);
      }
      for (const bed of live) {
        const planting = plantingOnDate(
          plantings.filter((item) => item.bed_id === bed.id),
          works,
          date,
          logs
        );
        if (planting) {
          chosen.push({ planting, bed });
        }
      }
      const areas = bedAreas(block, chosen.map((item) => item.bed));
      chosen = chosen.map((item) => ({ ...item, weight: areas.get(item.bed.id) || 0 }));
    }
    cache.set(key, chosen);
    return chosen;
  };
}

// 区画の作業と、区画を対象にした記録を、その日に区画にある畝の作付にも付けた写しを返す。
// works: 区画の作業（作付の欄が空）を、始まる日に区画にある作付ごとに写して足す（写しは from_block が true）。
// logs: 区画を対象にした記録に、その日に区画にある作付の対象を足す（足した対象は from_block が true。面積は、区画の面積を畝＋通路の面積の比で分けた値）。
// 同じ記録が、その作付をもう対象にしていれば足さない。区画そのものの対象は残す。
// 足した写しは、作付ごとの計算にだけ使う（区画の面積の合計や、記録の一覧には使わない。数が二重になる）
export function withBlockShares(data) {
  const { works = [], logs = [] } = data;
  const plantingsOn = blockPlantings({ ...data, works, logs });
  // 日付のない区画の作業は、どの作付にも写さない（blockPlantings が空を返す）
  const blockWorks = works
    .filter((work) => work.block_id && !work.planting_id)
    .flatMap((work) => plantingsOn(work.block_id, work.plan_start).map(({ planting }) => ({ ...work, block_id: null, planting_id: planting.id, from_block: true })));
  const sharedLogs = logs.map((log) => {
    const targets = log.targets || [];
    const direct = new Set(targets.map((target) => target.planting_id));
    const added = targets.filter(isBlockTarget).flatMap((target) => {
      // 面積は、区画にある作付すべての比で分ける（記録がもう対象にしている作付の分は、その対象が持つ）
      const all = plantingsOn(target.block_id, log.date);
      const total = all.reduce((sum, item) => sum + item.weight, 0);
      return all
        .filter((item) => !direct.has(item.planting.id))
        .map(({ planting, bed, weight }) => ({
          block_id: target.block_id,
          bed_id: bed.id,
          planting_id: planting.id,
          crop_name: planting.crop_name || "",
          label: `${target.label} 畝${bed.seq} ${planting.crop_name || ""}`.trim(),
          area_m2: target.area_m2 !== null && target.area_m2 !== undefined && total > 0 ? (Number(target.area_m2) * weight) / total : null,
          spray_l: null,
          harvest_kg: null,
          from_block: true,
        }));
    });
    return added.length ? { ...log, targets: [...targets, ...added] } : log;
  });
  return { works: [...works, ...blockWorks], logs: sharedLogs };
}

// 畝を最初からなかったことにして消したあと、記録の畝の対象の面積（畝＋通路）を、記録の日に区画にある畝で求め直す。
// beds は消したあとの畝。消した畝の隣の畝は、その分だけ広くなる（記録の面積の合計が、区画の畝の面積とそろう）。
// 区画の対象（畝のない対象）と、beds にない畝の対象は、そのまま。面積は画面の保存と同じく小数 2 桁
export function reareaTargets(log, blocks, beds) {
  const byBlock = new Map();
  const areaOf = (bed) => {
    if (!byBlock.has(bed.block_id)) {
      const block = blocks.find((item) => item.id === bed.block_id);
      const live = beds.filter((item) => item.block_id === bed.block_id && existsOn(item.start_date, item.removed_on, log.date));
      byBlock.set(bed.block_id, block ? bedAreas(block, live) : new Map());
    }
    return byBlock.get(bed.block_id).get(bed.id);
  };
  const targets = (log.targets || []).map((target) => {
    const bed = target.bed_id && beds.find((item) => item.id === target.bed_id);
    const area = bed ? areaOf(bed) : undefined;
    return area === undefined ? target : { ...target, area_m2: Math.round(area * 100) / 100 };
  });
  return { ...log, targets };
}

// 区画と畝の形を変える前（before）と後（after）で、求め直した記録の畝の面積が変わる記録。before・after は { blocks, beds }。
// 返り値は、変わる対象の面積だけを後の値にした記録の並び（変わらない対象は、記録してある面積のまま。前からずれていた分は直さない）
export function areaChanges(logs, before, after) {
  const result = [];
  for (const log of logs) {
    const was = reareaTargets(log, before.blocks, before.beds).targets;
    const now = reareaTargets(log, after.blocks, after.beds).targets;
    const changed = now.some((target, i) => target.area_m2 !== was[i].area_m2);
    if (changed) {
      result.push({ ...log, targets: log.targets.map((target, i) => (now[i].area_m2 === was[i].area_m2 ? target : { ...target, area_m2: now[i].area_m2 })) });
    }
  }
  return result;
}

// その日に畝にある作付。その日までに始まった作付のうち、いちばん新しいもの。まだどれも始まっていなければ、次に来る作付。
// 計画に収穫が入っていない作付（計画を作りかけの作付）も、次の作付が始まるまでは、その畝の作付として扱う
export function plantingOnDate(plantings, works, date, logs = []) {
  const sorted = [...plantings].sort(bySeq);
  return sorted.filter((planting) => hasStarted(planting, works, logs, date)).at(-1) || sorted[0] || null;
}

// 作付が、その日までに畝に入ったか。畝に入る日が決まらない作付のうち、日付のある作業も記録もないもの（作りかけの作付）は、
// 入った扱い。管理作業だけがある作付（育苗だけを入れた作付など）は、まだ入っていない扱い
function hasStarted(planting, works, logs, date) {
  const start = plantingStart(planting, works, logs);
  return start ? start <= date : !hasDates(planting, works, logs);
}

// 作付の畝＋通路の面積（㎡）。作付が始まる日（date）に区画にある畝で分ける（bedAreas）。
// その日に畝がまだない（またはもうない）ときは、畝ができる日（start_date）にある畝で分ける。それでも決まらなければ、その畝だけで求める。
// beds は同じ区画のすべての畝。今日の畝で分けると、これから作る畝やなくした畝の作付が、区画の端までの隙間を全部持って大きく出た（2026-11-24）
export function plantingBedArea(block, beds, bed, date) {
  const on = (day) => beds.filter((item) => existsOn(item.start_date, item.removed_on, day));
  let live = on(date);
  if (!live.some((item) => item.id === bed.id) && bed.start_date) {
    live = on(bed.start_date);
  }
  if (!live.some((item) => item.id === bed.id)) {
    live = [bed];
  }
  return bedAreas(block, live).get(bed.id) ?? null;
}

const cropMulch = (planting, crops) => planting.mulch ?? crops.find((crop) => crop.id === planting.crop_id)?.mulch ?? false;

// 記録の対象にできるもの。その日にある畝の作付（when: "now"）を、品目ごとにまとめる（同じ品目でも、マルチの有無で分ける）。
// 区画の作業のために、その日にある区画も返す。
// workType を選んでいれば、その日に畝にいない作付も出す。畝ごとに、次に畝に入る作付（when: "next"。育苗の播種や、育苗中の防除、
// 計画より早い畝立てや定植など。工程作業の実績を入れると、その作付が畝に入る日が前へ動く）と、管理作業なら、その日の前に畝を出た作付
// （when: "past"。出てから AFTER_BED_DAYS 日まで。収穫のあとの出荷調整など。畝を出たあとの作業は管理作業）。
// その日にない畝（これからできる畝、なくした畝）の作付も入る。
// 品目のまとまりは now、next、past の順で、when ごとに分ける。面積は、その作付が畝に入る日の畝＋通路の面積（plantingBedArea）
export function targetChoices({ blocks, beds, plantings, works, crops = [], logs = [] }, date, workType) {
  const outside = Boolean(workType);
  const management = outside && isManagement(workType);
  const liveBlocks = blocks.filter((block) => existsOn(block.start_date, block.end_date, date));
  const groups = new Map();
  const add = (when, block, bed, planting, area) => {
    const cropName = planting.crop_name || "（品目なし）";
    const mulch = cropMulch(planting, crops);
    const key = `${when === "now" ? "" : `${when}|`}${cropName}|${mulch ? 1 : 0}`;
    if (!groups.has(key)) {
      groups.set(key, { key, when, name: cropName, mulch, items: [] });
    }
    groups.get(key).items.push({
      planting_id: planting.id,
      bed_id: bed.id,
      block_id: block.id,
      label: `${block.name} 畝${bed.seq} ${planting.crop_name}`.trim(),
      crop_name: planting.crop_name,
      area_m2: area,
      when,
    });
  };
  for (const block of blocks) {
    const all = beds.filter((bed) => bed.block_id === block.id).sort(bySeq);
    const live = liveBlocks.includes(block) ? all.filter((bed) => existsOn(bed.start_date, bed.removed_on, date)) : [];
    const areas = bedAreas(block, live);
    for (const bed of all) {
      const own = plantings.filter((item) => item.bed_id === bed.id).sort(bySeq);
      const current = live.includes(bed) ? plantingOnDate(own, works, date, logs) : null;
      if (current) {
        add("now", block, bed, current, areas.get(bed.id));
      }
      if (!outside) {
        continue;
      }
      const started = own.filter((planting) => hasStarted(planting, works, logs, date));
      const startOf = (planting) => plantingStart(planting, works, logs);
      const removed = bed.removed_on || block.end_date;
      const gone = Boolean(removed) && removed <= date;
      // 次に畝に入る作付: まだ畝に入っていない最初の作付（日付のある作業か記録のあるもの）。まだどれも入っていない畝では、
      // いまの作付（plantingOnDate が返す、次に来る作付）は除く。なくした畝にはない
      const next = gone ? null : own.find((planting) => planting !== current && !started.includes(planting) && hasDates(planting, works, logs));
      if (next) {
        add("next", block, bed, next, plantingBedArea(block, all, bed, startOf(next) || date));
      }
      // 畝を出た作付: 畝があれば、いまの作付の前の作付（出た日は、いまの作付が畝に入った日）。
      // 畝か区画をもうなくしていれば、最後に畝に入った作付（出た日は、なくした日）
      const [past, left] = gone ? [started.at(-1), removed] : [started[started.indexOf(current) - 1], current && startOf(current)];
      if (management && past && left && diffDays(left, date) <= AFTER_BED_DAYS) {
        add("past", block, bed, past, plantingBedArea(block, all, bed, startOf(past) || left));
      }
    }
  }
  const order = { now: 0, next: 1, past: 2 };
  return {
    crops: [...groups.values()].sort((a, b) => order[a.when] - order[b.when] || a.name.localeCompare(b.name, "ja") || a.mulch - b.mulch),
    blocks: liveBlocks.map((block) => ({
      block_id: block.id,
      label: block.name,
      crop_name: "",
      area_m2: polygonArea(block.shape),
    })),
  };
}

// 記録の終えた日。何日かかかった作業は end_date、1 日の作業（end_date が空）は date
export const logEnd = (log) => (log.end_date && log.end_date > log.date ? log.end_date : log.date);

// 計画の作業の実績。記録から、開始（いちばん早い日）と終了（finishes の付いた記録の、いちばん遅い終えた日）を求める。
// 返り値は 作業の ID → { start, end, last }。end が null なら、まだ終わっていない。last は記録のいちばん遅い終えた日
// （作業中の記録が何日まで進んだか）
export function workActuals(logs) {
  const actuals = new Map();
  for (const log of logs) {
    const end = logEnd(log);
    for (const target of log.targets || []) {
      if (!target.work_id) {
        continue;
      }
      const actual = actuals.get(target.work_id) || { start: log.date, end: null, last: end };
      if (log.date < actual.start) {
        actual.start = log.date;
      }
      if (end > actual.last) {
        actual.last = end;
      }
      if (log.finishes && (!actual.end || end > actual.end)) {
        actual.end = end;
      }
      actuals.set(target.work_id, actual);
    }
  }
  return actuals;
}

// 「完了」を押した計画の作業（workIds）の、作業中の実績。あれば、新しい実績を作らずに、それを終わらせる（同じ作業の実績が重ならないように）。
// 返り値は { log, partial }。log は、つながる計画のうちまだ終わっていないものが、押した作業とちょうど同じ実績（いくつもあれば最初のもの）。
// partial は、押した作業の一部だけの作業中の実績があるか（まとめては終わらせられない）。actuals は、同じ logs の workActuals の結果。
// 押していない作業にもつながる実績は数えない（終わらせると、押していない作業まで完了になる）
export function goingLog(logs, workIds, actuals) {
  const picked = new Set(workIds);
  let partial = false;
  for (const log of logs) {
    // 終えた記録の計画は、もう終わっているので残らない
    const open = new Set((log.targets || []).map((target) => target.work_id).filter((id) => id && !actuals.get(id).end));
    if (!open.size || [...open].some((id) => !picked.has(id))) {
      continue;
    }
    if (open.size === picked.size) {
      return { log, partial: false };
    }
    partial = true;
  }
  return { log: null, partial };
}

// 記録につなぐ計画の作業。その作付（または区画）の作業のうち、同じ種類で、取りやめておらず、
// まだ終わっていない最初の作業。actuals は workActuals の結果（直している記録そのものは除いて求める）
export function matchWork(works, owner, workType, actuals) {
  return (
    works
      .filter(
        (work) =>
          work.work_type === workType &&
          !work.cancelled_on &&
          (owner.planting_id ? work.planting_id === owner.planting_id : work.block_id === owner.block_id)
      )
      .sort(bySeq)
      .find((work) => !actuals.get(work.id)?.end) || null
  );
}

// 計画の作業の状態。cancelled（取りやめ）、done（完了）、late（予定日を過ぎて未完了）、started（始めたが未完了）、planned（これから）
export function workStatus(work, actuals, today) {
  if (work.cancelled_on) {
    return "cancelled";
  }
  const actual = actuals.get(work.id);
  if (actual?.end) {
    return "done";
  }
  if (work.plan_end && work.plan_end < today) {
    return "late";
  }
  return actual ? "started" : "planned";
}

// 予定日を過ぎても終わっていない作業。予定日の早い順
export function lateWorks(works, actuals, today) {
  return works
    .filter((work) => workStatus(work, actuals, today) === "late")
    .sort((a, b) => a.plan_end.localeCompare(b.plan_end) || a.seq - b.seq);
}

// 工程表で作業を動かした（ドラッグ、貼り付け）あとの、1 つの区画か作付の作業の並び。並べた順の作業を返す（seq は呼ぶ側が振る）。
// 日程の無理（schedule.js の planProblems）と同じ日付で並べる: 実績のある作業は実績の日（withActualDates）、ほかは計画の日。
// 同じ日は、今の順番のまま。日付のない作業（計画の日も実績もない。工程表に帯がなく、動かせない）は並べ替えず、
// 今の並びですぐ前にあった作業の直後に残す（最後に回すと、工程の途中の作業が後ろへ行ってしまう）。
// moved（いま動かした作業の ID）は、すぐ前の作業として数えない（貼り付けた作業の順番は、元の作付のものなので）
export function orderByDate(works, actuals, moved = new Set()) {
  const start = new Map(withActualDates(works, actuals).map((work) => [work.id, work.plan_start || null]));
  const current = [...works].sort(bySeq);
  const leading = [];
  const followers = new Map();
  let anchor = null;
  for (const work of current) {
    if (start.get(work.id)) {
      if (!moved.has(work.id)) {
        anchor = work.id;
      }
    } else if (anchor) {
      followers.set(anchor, [...(followers.get(anchor) || []), work]);
    } else {
      leading.push(work);
    }
  }
  const dated = current.filter((work) => start.get(work.id)).sort((a, b) => start.get(a.id).localeCompare(start.get(b.id)));
  return [...leading, ...dated.flatMap((work) => [work, ...(followers.get(work.id) || [])])];
}

// 計画と実績の日のずれ。終了日どうしで比べる。終わっていなければ空
export function dayGap(work, actual) {
  if (!actual?.end || !work.plan_end) {
    return "";
  }
  const days = diffDays(work.plan_end, actual.end);
  return days === 0 ? "予定どおり" : days > 0 ? `${days} 日遅れ` : `${-days} 日早い`;
}

// 計画の日付を、実績のある作業は実績の日に置き換える（日程の無理を、実績の日で見るため）。
// 始めただけの作業は、開始日だけを置き換える
export function withActualDates(works, actuals) {
  return works.map((work) => {
    const actual = actuals.get(work.id);
    if (!actual || work.cancelled_on) {
      return work;
    }
    // 終わっていない作業は、計画の終了日か、記録が進んだ日の遅いほうまで続くとみなす
    const going = actual.last && actual.last > actual.start ? actual.last : actual.start;
    const end = actual.end || (work.plan_end && work.plan_end > going ? work.plan_end : going);
    return { ...work, plan_start: actual.start, plan_end: end };
  });
}

// 実績に合わせて後ろを並べ直す。works は 1 つの区画または作付の作業（順番どおり）。
// 終わった作業のうち最後のものについて、実績の終了日と計画の終了日の差の日数だけ、そのあとの終わっていない作業をずらす。
// 作業どうしの間隔は保つ（計画で手で空けた間隔や、品目の設定値のない作付の収穫までの間隔を崩さないため）。
// 返り値は { days, works }（days はずらす日数、works はずらした作業）。終わった作業がなければ null
export function shiftAfterActual(works, actuals) {
  // 管理作業（防除など）は、遅れに合わせてずらさない
  const sorted = works.filter((work) => !isManagement(work.work_type)).sort(bySeq);
  let anchor = -1;
  sorted.forEach((work, i) => {
    if (actuals.get(work.id)?.end && work.plan_end) {
      anchor = i;
    }
  });
  if (anchor < 0) {
    return null;
  }
  const last = sorted[anchor];
  const days = diffDays(last.plan_end, actuals.get(last.id).end);
  const rest = sorted.slice(anchor + 1).filter((work) => !work.cancelled_on && !actuals.get(work.id)?.end && work.plan_start && work.plan_end);
  return {
    days,
    works: days ? rest.map((work) => ({ ...work, plan_start: addDays(work.plan_start, days), plan_end: addDays(work.plan_end, days) })) : [],
  };
}

// 区画・畝・作付を消すときに、それを対象にした作業の記録から、その対象を外した記録。
// DB の外部キーに任せると、畝と作付の ID だけが空になった対象が残り、区画の記録に見えてしまう。
// gone = { blockIds, bedIds, plantingIds }（省いたものは空。new Set(undefined) は空の集まり）。畝を消すときは、その畝の作付も
// plantingIds に入れる。changed は対象を外した記録、emptied はほかに対象がなくなる記録（記録ごと消す）、count はその合計
export function logsWithout(logs, { blockIds, bedIds, plantingIds }) {
  const blocks = new Set(blockIds);
  const beds = new Set(bedIds);
  const plantings = new Set(plantingIds);
  const gone = (target) => blocks.has(target.block_id) || beds.has(target.bed_id) || plantings.has(target.planting_id);
  const changed = [];
  const emptied = [];
  for (const log of logs || []) {
    if (!log.targets?.some(gone)) {
      continue;
    }
    const targets = log.targets.filter((target) => !gone(target));
    if (targets.length) {
      changed.push({ ...log, targets });
    } else {
      emptied.push(log);
    }
  }
  return { changed, emptied, count: changed.length + emptied.length };
}

// 畝を date でなくせるか。plantings はその畝の作付、logs は区画の記録を作付に付けた写し（withBlockShares の logs）。
// date は畝がなくなる最初の日で、新しい区画へ引き継ぐ日。その日の作業（残渣処理など）は、古い畝の作業として認める。
// 作付が畝にいる期間は工程作業だけで決めるので、止めるかは工程作業の実績と計画で見る（docs/decisions.md の「作付」）。
// 返り値は { last, future, cancel, later }。
// last: date より後まで続く工程作業の実績の、いちばん遅い終えた日（なければ null）。あればなくせない（行った作業とぶつかる）。
// future: date より後に畝に入る作付（plantingStart が date より後）。あればなくせない（その作付ごとなくなる）。
// cancel: なくすときに取りやめにする、作付自身の工程作業の計画。終えておらず、date より後まで続くもの（実績のある作業は実績の日で見る）。
// later: date より後の管理作業の実績（logs）と、終えていない計画（works）。止めず、取りやめずに残す（畝を出た作付の作業。出荷作業など）。
// 区画の作業はほかの畝にも掛かるので、取りやめにしない（作付に付けた写しは見ない）。区画から写した記録は、工程作業なら last に数え、
// later には入れない（区画の記録として残る）
export function bedRemoval({ plantings, works, logs, date }) {
  const ids = new Set(plantings.map((planting) => planting.id));
  const mine = logs.filter((log) => (log.targets || []).some((target) => ids.has(target.planting_id)));
  const last = mine.filter(isProcessLog).map(logEnd).filter((end) => end > date).sort().at(-1) || null;
  const future = plantings.filter((planting) => (plantingStart(planting, works, logs) || "") > date);
  const own = works.filter((work) => ids.has(work.planting_id) && !work.from_block && !work.cancelled_on);
  const actuals = workActuals(logs);
  const open = withActualDates(own, actuals)
    .filter((work) => work.plan_end && work.plan_end > date && !actuals.get(work.id)?.end)
    .map((work) => own.find((item) => item.id === work.id));
  const later = mine.filter(
    (log) => !isProcessLog(log) && logEnd(log) > date && log.targets.some((target) => ids.has(target.planting_id) && !target.from_block)
  );
  return {
    last,
    future,
    cancel: open.filter((work) => !isManagement(work.work_type)),
    later: { logs: later, works: open.filter((work) => isManagement(work.work_type)) },
  };
}

// 畝が入れ替わる日に、まとめて入れ替わる畝と区画。bed は、入れ替わる日をなくす日（removed_on）か、できる日（start_date）に
// 持つ畝（どちらもあれば、なくす日）。古い畝は、その日になくす畝のうち、古い畝と同じ区画か、新しい畝と重なるもの。
// 新しい畝は、その日にできる畝のうち、新しい畝と同じ区画か、古い畝と重なるもの。古い区画は、その日に終える区画のうち
// 古い畝のあるもの。新しい区画は、その日に始まる区画のうち、新しい畝のあるものか、古い区画と重なるもの
export function handoverGroup({ blocks, beds, bed }) {
  const date = bed.removed_on || bed.start_date;
  const olds = new Set(bed.removed_on ? [bed] : []);
  const news = new Set(bed.removed_on ? [] : [bed]);
  const joins = (item, same, other) =>
    [...same].some((member) => member.block_id === item.block_id) || [...other].some((member) => polygonsOverlap(member.shape, item.shape));
  // 足した畝から、また足せる畝が出るので、増えなくなるまで繰り返す
  for (let size = 0; size !== olds.size + news.size; ) {
    size = olds.size + news.size;
    for (const item of beds) {
      if (item.removed_on === date && joins(item, olds, news)) {
        olds.add(item);
      }
      if (item.start_date === date && joins(item, news, olds)) {
        news.add(item);
      }
    }
  }
  const oldBlocks = blocks.filter((block) => block.end_date === date && [...olds].some((item) => item.block_id === block.id));
  const newBlocks = blocks.filter(
    (block) =>
      block.start_date === date &&
      ([...news].some((item) => item.block_id === block.id) || oldBlocks.some((old) => polygonsOverlap(old.shape, block.shape)))
  );
  return { date, oldBeds: [...olds], newBeds: [...news], oldBlocks, newBlocks };
}

// 畝が入れ替わる日を to に変えられるか。logs は区画の記録を作付に付けた写し（withBlockShares の logs）。
// 返り値は { group, days, problem, cancel, shift }。group は handoverGroup、days は動かす日数（後ろが正）。
// problem は変えられない理由（なければ null）:
//   { kind: "order", side, limit } 古い畝・区画ができる日より前（side は "old"）か、新しい畝・区画をなくす日より後
//                                  （side は "new"）になる。limit はその日
//   { kind: "new-log", date } 後ろへ動かすとき、新しい側に to より前の記録がある（date はいちばん早い日）
//   { kind: "old-log", date } 前へ動かすとき、古い側に to より後まで続く記録がある（date はいちばん遅い日。bedRemoval の last）
//   { kind: "future", plantings } 前へ動かすとき、古い畝に to より後に始まる作付がある（bedRemoval の future）
// cancel は、前へ動かすときに取りやめにする古い作付の工程作業の計画（bedRemoval の cancel）。later は、前へ動かすときに、
// 新しい日より後に残す古い作付の管理作業の実績と計画（bedRemoval の later。確かめの窓で示す）。
// shift は、新しい側の計画の作業（新しい畝の作付と新しい区画の作業。取りやめ・終えたもの・日付のないものを除く）を days 日ずらしたもの
export function handoverChange({ blocks, beds, plantings, works, logs, bed, date }) {
  const group = handoverGroup({ blocks, beds, bed });
  const from = group.date;
  const days = diffDays(from, date);
  const result = { group, days, problem: null, cancel: [], later: { logs: [], works: [] }, shift: [] };
  if (!days) {
    return result;
  }
  // 日のない畝・区画（初めからある、なくさない）は、日付と比べると偽になるので入らない
  const early = [...group.oldBeds, ...group.oldBlocks].map((item) => item.start_date).filter((start) => start >= date).sort().at(-1);
  const late = [...group.newBeds, ...group.newBlocks].map((item) => item.removed_on || item.end_date).filter((end) => end <= date).sort()[0];
  if (early) {
    return { ...result, problem: { kind: "order", side: "old", limit: early } };
  }
  if (late) {
    return { ...result, problem: { kind: "order", side: "new", limit: late } };
  }
  const newBedIds = new Set(group.newBeds.map((item) => item.id));
  const newIds = new Set(plantings.filter((planting) => newBedIds.has(planting.bed_id)).map((planting) => planting.id));
  const newBlockIds = new Set(group.newBlocks.map((block) => block.id));
  if (days > 0) {
    // 新しい畝の作付を対象にした記録は、工程作業の実績だけを見る（管理作業は畝に入る日を変えないので、新しい畝ができる前でもよい）。
    // 新しい区画を対象にした記録は、作付が畝に入る日がないので、どの作業でも見る
    const first = logs
      .filter(
        (log) =>
          log.date < date &&
          (log.targets || []).some(
            (target) => (newIds.has(target.planting_id) && isProcessLog(log)) || (isBlockTarget(target) && newBlockIds.has(target.block_id))
          )
      )
      .map((log) => log.date)
      .sort()[0];
    if (first) {
      return { ...result, problem: { kind: "new-log", date: first } };
    }
  } else {
    const oldBedIds = new Set(group.oldBeds.map((item) => item.id));
    const removal = bedRemoval({ plantings: plantings.filter((planting) => oldBedIds.has(planting.bed_id)), works, logs, date });
    if (removal.last) {
      return { ...result, problem: { kind: "old-log", date: removal.last } };
    }
    if (removal.future.length) {
      return { ...result, problem: { kind: "future", plantings: removal.future } };
    }
    result.cancel = removal.cancel;
    result.later = removal.later;
  }
  const actuals = workActuals(logs);
  result.shift = works
    .filter((work) => !work.from_block && !work.cancelled_on && work.plan_start && !actuals.get(work.id)?.end)
    .filter((work) => newIds.has(work.planting_id) || (!work.planting_id && newBlockIds.has(work.block_id)))
    .map((work) => ({ ...work, plan_start: addDays(work.plan_start, days), plan_end: work.plan_end && addDays(work.plan_end, days) }));
  return result;
}

// 定植・播種の仕様のうち、計画と実績で違うもの。planned は作付の値（なければ品目の値）
const SPEC_KEYS = [
  ["plant_gap_cm", "株間", "cm"],
  ["row_gap_cm", "条間", "cm"],
  ["row_count", "条数", "条"],
  ["staggered", "千鳥", ""],
];
export function specDiff(spec, planned) {
  return SPEC_KEYS.filter(([key]) => spec[key] !== undefined && spec[key] !== null)
    .filter(([key]) => (key === "staggered" ? Boolean(spec[key]) !== Boolean(planned[key]) : Number(spec[key]) !== Number(planned[key])))
    .map(([key, label, unit]) => ({ key, label, unit, planned: planned[key] ?? null, actual: spec[key] }));
}

// 定植・播種の仕様と、品目の設定値との違いを書いた文。違いがなければ空。
// 違う項目だけを並べる（例:「株間、条数の実績値20cm、3条に対し、品目の設定値は15cm、4条です。」）。
// side は「計画」か「実績」。crop は品目の設定値（株間、条間、条数、千鳥）。品目に値がない項目は「なし」と書く
export function cropDiffText(spec, crop, side) {
  const value = (item, v) => (item.key === "staggered" ? (v ? "千鳥" : "千鳥なし") : v === null ? "なし" : `${v}${item.unit}`);
  const diff = specDiff(spec || {}, crop);
  if (!diff.length) {
    return "";
  }
  const list = (pick) => diff.map((item) => value(item, pick(item))).join("、");
  return `${diff.map((item) => item.label).join("、")}の${side}値${list((item) => item.actual)}に対し、品目の設定値は${list((item) => item.planned)}です。`;
}

// 作業のない期間を詰めた時間の軸。spans は [開始, 終了] の日付の組。作業のある日の前後 margin 日を残し、
// minGap 日以上の空きは gapWidth 日ぶんの幅に詰める。x(日付) は軸の上の位置（日の単位）、total は軸の長さ。
// breaks は詰めた空き（位置、幅、日数）、ticks は詰めた空きのあとに作業が始まる位置と日付
export function compressedAxis(spans, { margin = 1, minGap = 3, gapWidth = 2 } = {}) {
  const valid = spans.filter(([start, end]) => start && end);
  if (!valid.length) {
    return null;
  }
  const first = addDays(valid.map(([start]) => start).sort()[0], -margin);
  const last = addDays(valid.map(([, end]) => end).sort().at(-1), margin);
  const length = diffDays(first, last) + 1;
  const active = new Array(length).fill(false);
  for (const [start, end] of valid) {
    for (let i = Math.max(diffDays(first, start) - margin, 0); i <= Math.min(diffDays(first, end) + margin, length - 1); i += 1) {
      active[i] = true;
    }
  }
  const positions = new Array(length);
  const breaks = [];
  const ticks = [];
  let x = 0;
  let i = 0;
  let fresh = true;
  while (i < length) {
    if (active[i]) {
      if (fresh) {
        ticks.push({ x, day: addDays(first, Math.min(i + margin, length - 1)) });
      }
      positions[i] = x;
      x += 1;
      i += 1;
      fresh = false;
      continue;
    }
    let k = i;
    while (k < length && !active[k]) {
      k += 1;
    }
    const days = k - i;
    if (days >= minGap) {
      breaks.push({ x, width: gapWidth, days, start: addDays(first, i) });
      for (let j = i; j < k; j += 1) {
        positions[j] = x + ((j - i) / days) * gapWidth;
      }
      x += gapWidth;
      fresh = true;
    } else {
      for (let j = i; j < k; j += 1) {
        positions[j] = x;
        x += 1;
      }
    }
    i = k;
  }
  const at = (iso) => positions[Math.min(Math.max(diffDays(first, iso), 0), length - 1)];
  return { first, last, total: x, x: at, breaks, ticks };
}

// ---- 記録の文 ----
// 画面と MCP サーバーで同じ書き方にする

// 作業の種類ごとの仕様の欄。[spec のキー, 見出し, 種類（省くと 0 以上の数。signed は正負の整数）]
export const SPEC_FIELDS = {
  plant: [
    ["plant_gap_cm", "株間（cm）"],
    ["row_gap_cm", "条間（cm）"],
    ["row_count", "条数"],
    ["seeds", "1 か所の粒数"],
    ["depth_cm", "植える深さ（cm）"],
    ["staggered", "千鳥", "check"],
  ],
  nursery_sow: [
    ["tray", "トレイ（例: 128 穴）", "text"],
    ["trays", "枚数"],
    ["seeds", "1 穴の粒数"],
  ],
  ridge: [
    ["bed_width_cm", "実畦の幅（cm）"],
    ["aisle_width_cm", "通路の幅（cm）"],
    ["height_cm", "畝の高さ（cm）"],
  ],
  mulch: [
    ["mulch", "マルチの種類", "text"],
    ["width_cm", "幅（cm）"],
  ],
  harvest: [["harvest_kg", "収穫量（kg）"]],
  care: [
    ["thin_gap_cm", "間引きで残した株間（cm）"],
    // 増えたら正、減ったら負の整数（抜き取りで 3 株減らしたら −3、補植で 2 株足したら 2）
    ["plant_change", "株数の変動（減ったら −）", "signed"],
    ["change_reason", "変動の理由（例: 青枯病で抜き取り）", "text"],
  ],
};

// 記録の仕様を短い文にする。例: 株間（cm） 30・条数 3・千鳥
export function specText(type, spec = {}) {
  return (SPEC_FIELDS[type] || [])
    .filter(([key]) => spec[key] !== undefined && spec[key] !== null && spec[key] !== "" && spec[key] !== false)
    .map(([key, label, kind]) =>
      kind === "check" ? label : `${label.replace(/（.*）/, "")} ${kind === "signed" ? signedText(spec[key]) : spec[key]}${(label.match(/（(cm|kg)）/) || [])[1] || ""}`
    )
    .join("・");
}

// 正負の数を、符号を付けて書く。例: +2、−3
const signedText = (value) => (Number(value) > 0 ? `+${value}` : Number(value) < 0 ? `−${Math.abs(Number(value))}` : String(value));

// 1 穴あたりの量の単位。量の単位が kg なら g、L なら mL（1 穴あたりは小さい量なので）
export const perHoleUnit = (unit) => ({ kg: "g", L: "mL" })[unit] || unit;
// 1 穴あたりの量の単位で数えた量を、量の単位に直すときに割る数
export const perHoleScale = (unit) => (unit === "kg" || unit === "L" ? 1000 : 1);

// 記録の資材を短い文にする。例: テスト乳剤 2000 倍 散布、化成肥料 3.84 kg（1 穴 2 g）
export function inputText(input) {
  const perHole = input.per_hole !== null && input.per_hole !== undefined ? `1 穴 ${Number(input.per_hole)} ${perHoleUnit(input.unit)}` : "";
  if (input.kind === "pesticide") {
    return [input.name || "農薬", input.dilution ? `${input.dilution} 倍` : "", input.method, perHole].filter(Boolean).join(" ");
  }
  const amount = input.amount !== null && input.amount !== undefined ? `${input.amount} ${input.unit}${perHole ? `（${perHole}）` : ""}` : "";
  return [input.name, amount].filter(Boolean).join(" ");
}

// ---- 農薬 ----
// 防除の記録の資材には、記録した時点の使用基準の写し（standard）を持たせる。
// standard = { reg_no, product, target, method, ingredients: [総使用回数に数える有効成分（①〜⑤の順。数えないものは空）],
//              rows: [{ crop_name（アプリの品目）, crop（FAMIC の作物名）, dilution_text, liquid_text, timing_text, times_text,
//                       totals, dilution_min, dilution_max, liquid_min, liquid_max, preharvest_days, times_max, total_max }] }

// 作付の農薬の使用回数。登録番号ごとと、有効成分ごとに数える。1 件の記録で 1 回（同じ記録に同じ成分が 2 剤あっても 1 回）
// mutator-critical
export function pesticideCounts(logs, plantingId, excludeLogId = null) {
  const products = new Map();
  const ingredients = new Map();
  for (const log of logs) {
    if (log.id === excludeLogId || !(log.targets || []).some((target) => target.planting_id === plantingId)) {
      continue;
    }
    const regs = new Set();
    const names = new Set();
    for (const input of log.inputs || []) {
      if (input.kind !== "pesticide" || !input.reg_no) {
        continue;
      }
      regs.add(String(input.reg_no));
      (input.standard?.ingredients || []).filter(Boolean).forEach((name) => names.add(name));
    }
    regs.forEach((reg) => products.set(reg, (products.get(reg) || 0) + 1));
    names.forEach((name) => ingredients.set(name, (ingredients.get(name) || 0) + 1));
  }
  return { products, ingredients };
}

// 品目のまとまりで、この防除が何回目になるか。作付ごとのこれまでの回数のうち、いちばん多いものに 1 を足す。
// 作付のないまとまり（作付のない区画）は 1 回目。ingredients は総使用回数に数える有効成分（①〜⑤の順。数えないものは空）で、
// 返り値の ingredients も同じ位置に回数を入れる（数えない成分は null）。countsOf(作付の ID) は pesticideCounts の結果
// mutator-critical
export function sprayCounts({ regNo, ingredients = [], plantingIds, countsOf }) {
  const counts = plantingIds.map(countsOf);
  const next = (get) => Math.max(0, ...counts.map(get)) + 1;
  return {
    product: next((item) => item.products.get(String(regNo)) || 0),
    ingredients: ingredients.map((name) => (name ? next((item) => item.ingredients.get(name) || 0) : null)),
  };
}

// まとまりの面積に対する、使用基準の量。散布液量の基準があれば基準散布量（L）、なければ面積あたりの使用量（g か mL）。
// 面積がない、どちらの基準もないときは null。kind は "liquid"（散布液量）か "usage"（面積あたりの使用量）
// mutator-critical
export function areaStandard(row, area) {
  if (!row || !area) {
    return null;
  }
  if (row.liquid_min !== null && row.liquid_min !== undefined) {
    return { kind: "liquid", min: (row.liquid_min * area) / 1000, max: (row.liquid_max * area) / 1000, unit: "L" };
  }
  const usage = parseUsage(row.dilution_text);
  return usage ? { kind: "usage", min: usage.min * area, max: usage.max * area, unit: usage.unit } : null;
}

// 作付の、有効成分ごとの使用回数と上限の表。上限は、その作付の品目の使用基準の写しのうち、いちばん新しい記録のもの。
// 有効成分と本剤は、最初に使った順（記録の日の古い順。同じ日は記録の中の資材の順）に並べる。
// 本剤には、総使用回数に数える有効成分（ingredients）を付ける。画面は、有効成分の行の下に、その成分を含む本剤を出す
// mutator-critical
export function usageTable(logs, plantingId, cropName) {
  const counts = pesticideCounts(logs, plantingId);
  const limits = new Map();
  const conditions = new Map();
  const productRows = new Map();
  const ingredientOrder = [];
  const sorted = [...logs].filter((log) => (log.targets || []).some((target) => target.planting_id === plantingId)).sort((a, b) => a.date.localeCompare(b.date));
  for (const log of sorted) {
    for (const input of log.inputs || []) {
      if (input.kind !== "pesticide" || !input.reg_no) {
        continue;
      }
      const reg = String(input.reg_no);
      // 使用基準の写しがない記録でも、本剤の名前は記録に入れた名前で出す（登録番号のままにしない）
      if (!productRows.has(reg)) {
        productRows.set(reg, { name: input.name || reg, max: null, ingredients: [] });
      }
      const standard = input.standard;
      if (!standard) {
        continue;
      }
      const row = standard.rows?.find((item) => item.crop_name === cropName) || null;
      const names = (standard.ingredients || []).filter(Boolean);
      productRows.set(reg, { name: standard.product || input.name, max: row?.times_max ?? null, ingredients: names });
      (standard.ingredients || []).forEach((name, k) => {
        if (name) {
          if (!ingredientOrder.includes(name)) {
            ingredientOrder.push(name);
          }
          limits.set(name, row?.total_max?.[k] ?? null);
          const text = row?.totals?.[k] || "";
          if (text.includes("(")) {
            conditions.set(name, text);
          } else {
            conditions.delete(name);
          }
        }
      });
    }
  }
  const productOrder = [...productRows.keys()];
  const byOrder = (order) => (a, b) => order.indexOf(a) - order.indexOf(b);
  return {
    ingredients: [...counts.ingredients.keys()]
      .sort(byOrder(ingredientOrder))
      .map((name) => ({ name, count: counts.ingredients.get(name), max: limits.get(name) ?? null, condition: conditions.get(name) || "" })),
    products: [...counts.products.keys()].sort(byOrder(productOrder)).map((reg) => ({
      reg_no: reg,
      count: counts.products.get(reg),
      name: productRows.get(reg)?.name || reg,
      max: productRows.get(reg)?.max ?? null,
      ingredients: productRows.get(reg)?.ingredients || [],
    })),
  };
}

// 最後の防除と使用時期（収穫の何日前まで）から、基準を満たす最初の収穫日。防除がなければ null
// mutator-critical
export function firstHarvestDay(logs, plantingId, cropName) {
  let first = null;
  for (const log of logs) {
    if (!(log.targets || []).some((target) => target.planting_id === plantingId)) {
      continue;
    }
    for (const input of log.inputs || []) {
      const row = input.kind === "pesticide" && input.standard?.rows?.find((item) => item.crop_name === cropName);
      if (row?.preharvest_days) {
        const day = addDays(logEnd(log), row.preharvest_days);
        if (!first || day > first) {
          first = day;
        }
      }
    }
  }
  return first;
}

// 防除の記録を入れるときの指摘。保存は止めない。選んだ作物名の基準に照らした結果だけを出し、
// 作物名の当てはめが正しいかは判定しない（指摘が出ないことを、正しい印と受け取られないように）。
// groups は品目のまとまりごとの { name, area, liters, row（選んだ作物名と使い方の基準。まだ選んでいなければ null）,
// plantings: [{ id, harvestStart }] }。countsOf(作付の ID) はその作付のこれまでの使用回数（pesticideCounts の結果）
// mutator-critical
export function sprayWarnings({ date, dilution, regNo, ingredients = [], groups, countsOf }) {
  const warnings = [];
  for (const group of groups) {
    const row = group.row;
    if (!row) {
      continue;
    }
    if (dilution && row.dilution_min && dilution < row.dilution_min) {
      warnings.push(`${group.name}: 希釈倍率 ${dilution} 倍は、基準（${row.dilution_min} 倍以上）より濃くなります`);
    }
    if (group.liters > 0 && group.area > 0 && row.liquid_min !== null && row.liquid_min !== undefined) {
      const per10a = (group.liters / group.area) * 1000;
      if (per10a < row.liquid_min - 1e-9 || per10a > row.liquid_max + 1e-9) {
        warnings.push(`${group.name}: 散布液量が 10 a あたり ${Math.round(per10a)} L で、基準（${row.liquid_min}〜${row.liquid_max} L）の外です`);
      }
    }
    // 作付のないまとまり（作付のない区画）は 1 回目なので、回数の上限は超えない。総使用回数の条件（定植前・定植後など）は知らせる
    const counts = sprayCounts({ regNo, ingredients, plantingIds: group.plantings.map((planting) => planting.id), countsOf });
    if (row.times_max && counts.product > row.times_max) {
      warnings.push(`${group.name}: 本剤の使用回数が、この防除で ${counts.product} 回になり、上限（${row.times_max} 回）を超えます`);
    }
    counts.ingredients.forEach((count, k) => {
      if (count === null) {
        return;
      }
      const max = row.total_max?.[k];
      if (max && count > max) {
        warnings.push(`${group.name}: ${ingredients[k]} を含む農薬の使用回数が、この防除で ${count} 回になり、上限（${max} 回）を超えます`);
      }
      if ((row.totals?.[k] || "").includes("(")) {
        warnings.push(`${group.name}: ${ingredients[k]} の総使用回数には条件があります。確かめてください: ${row.totals[k]}`);
      }
    });
    let soonest = null;
    for (const planting of group.plantings) {
      if (planting.harvestStart && (!soonest || planting.harvestStart < soonest)) {
        soonest = planting.harvestStart;
      }
    }
    if (row.preharvest_days && soonest) {
      const days = diffDays(date, soonest);
      if (days < row.preharvest_days) {
        warnings.push(`${group.name}: 収穫の開始（${soonest.slice(5).replace("-", "/")}）まで ${days} 日で、使用時期（収穫 ${row.preharvest_days} 日前まで）を満たしません`);
      }
    }
  }
  return [...new Set(warnings)];
}

// 製品の量を、g か mL にそろえる。そろえられない単位は null
// mutator-critical
export function toBaseAmount(amount, unit) {
  const value = Number(amount);
  if (amount === null || amount === undefined || amount === "" || !Number.isFinite(value)) {
    return null;
  }
  const scale = { kg: [1000, "g"], g: [1, "g"], L: [1000, "mL"], mL: [1, "mL"] }[unit];
  return scale ? { value: value * scale[0], unit: scale[1] } : null;
}

// 使用基準の希釈倍数・使用量の欄にある、面積あたりの使用量（粒剤など）。例: 「6kg/10a」「4~6kg/10a」「500mL/10a」
// 「1~2g/m2」「原液として3リットル/10a」。かっこの補足（「(少量散布)」「(1~2g/株)」）は読まない。
// 返り値は 1 ㎡ あたりの下限・上限（g か mL）。面積あたりでない基準（倍、g/株、穴当りなど）は null
// mutator-critical
export function parseUsage(text) {
  const t = String(text || "")
    .normalize("NFKC")
    .replace(/\s/g, "")
    .replace(/^原液として/, "")
    .replace(/\(.*$/, "")
    .replace(/リットル/g, "L");
  const match = /^(\d+(?:\.\d+)?)(?:~(\d+(?:\.\d+)?))?(kg|g|mL|ml|L)\/(\d+(?:\.\d+)?)?(a|m2)$/.exec(t);
  if (!match) {
    return null;
  }
  const [, low, high, rawUnit, per, areaUnit] = match;
  const m2 = Number(per || 1) * (areaUnit === "a" ? 100 : 1);
  const min = toBaseAmount(low, rawUnit === "ml" ? "mL" : rawUnit);
  const max = toBaseAmount(high ?? low, rawUnit === "ml" ? "mL" : rawUnit);
  return { min: min.value / m2, max: max.value / m2, unit: min.unit };
}

// 品目のまとまりごとの面積と使用基準の行から、面積あたりの使用量の基準の合計（g か mL）。
// どれかのまとまりが面積あたりの基準でないとき、単位がそろわないときは null
// mutator-critical
export function usageRange(groups) {
  let min = 0;
  let max = 0;
  let unit = null;
  for (const group of groups) {
    const usage = group.row ? parseUsage(group.row.dilution_text) : null;
    if (!usage || !group.area || (unit && usage.unit !== unit)) {
      return null;
    }
    unit = usage.unit;
    min += usage.min * group.area;
    max += usage.max * group.area;
  }
  return unit ? { min, max, unit } : null;
}

// 量を読みやすく。1000 g 以上は kg、1000 mL 以上は L
// mutator-critical
export function formatAmount(value, unit) {
  if (value >= 1000) {
    return `${Math.round(value / 100) / 10} ${unit === "g" ? "kg" : "L"}`;
  }
  return `${Math.round(value * 10) / 10} ${unit}`;
}

// 製品の量と、面積あたりの使用量の基準の合計を比べた指摘（超えるとき）。基準がなければ空
// mutator-critical
export function usageWarnings({ amount, unit, groups }) {
  const range = usageRange(groups);
  const used = toBaseAmount(amount, unit);
  if (!range || !used || used.unit !== range.unit || used.value <= 0) {
    return [];
  }
  const span = range.min === range.max ? formatAmount(range.max, range.unit) : `${formatAmount(range.min, range.unit)}〜${formatAmount(range.max, range.unit)}`;
  // 少なく使う分には基準を外れないので、超えるときだけ言う
  if (used.value > range.max * (1 + 1e-9)) {
    return [`使用量 ${formatAmount(used.value, used.unit)} は、この面積の基準（${span}）を超えます`];
  }
  return [];
}

// 記録の使用基準の写しから、品目のまとまりで選んだ作物名と使い方（use_key は「適用病害虫|使用方法」）。
// 品目で選んだ記録は品目の名前（crop_name）で、区画で選んだ記録はまとまりの名前（group）で探す。
// 使い方を写しの一番上に持つ形（品目ごとに選ぶ前の記録）も読む。
// 適用病害虫が空の登録（展着剤の「添加」など）は、空のまま選んだものとして読む
// mutator-critical
export function standardChoice(standard, { cropName = "", groupName = "" }) {
  const row = (standard?.rows || []).find((item) => (cropName ? item.crop_name === cropName : item.group === groupName));
  if (!row?.crop) {
    return null;
  }
  const target = row.target ?? standard.target;
  const method = row.method ?? standard.method;
  return { crop: row.crop, use_key: target != null && method ? `${target}|${method}` : "" };
}

// 防除の記録を入れるときの、品目のまとまりの初めの選択。前回の選択を入れる。
// 1. その品目（区画）に同じ農薬を使った、いちばん新しい記録の作物名と使い方
// 2. なければ、その品目（区画）でいちばん新しく選んだ作物名（この農薬の作物名にあるときだけ。使い方は 1 つしかなければそれ）
// rows はこの農薬の使用基準の行（{ crop, target, method }）。見つからなければ null
// mutator-critical
export function previousChoice(logs, { regNo, cropName = "", groupName = "", excludeLogId = null }, rows) {
  const keysOf = (crop) => [...new Set(rows.filter((row) => row.crop === crop).map((row) => `${row.target}|${row.method}`))];
  const sorted = logs
    .filter((log) => log.id !== excludeLogId)
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.created_at || "").localeCompare(String(a.created_at || "")));
  let fallback = null;
  for (const log of sorted) {
    for (const input of log.inputs || []) {
      if (input.kind !== "pesticide" || !input.standard) {
        continue;
      }
      const choice = standardChoice(input.standard, { cropName, groupName });
      if (!choice || !keysOf(choice.crop).length) {
        continue;
      }
      if (String(input.reg_no) === String(regNo)) {
        return { crop: choice.crop, use_key: keysOf(choice.crop).includes(choice.use_key) ? choice.use_key : "" };
      }
      if (!fallback) {
        const keys = keysOf(choice.crop);
        fallback = { crop: choice.crop, use_key: keys.length === 1 ? keys[0] : "" };
      }
    }
  }
  return fallback;
}

// 選んだ品目の使用基準の行から、初めの希釈倍率。下限（いちばん濃くしてよい倍率）のうち、いちばん大きいもの。
// 薄くする分には基準を外れないので、どの組み合わせでも 1 つに決まる
// mutator-critical
export function defaultDilution(rows) {
  const lows = rows.filter(Boolean).map((row) => row.dilution_min).filter((value) => value > 0);
  return lows.length ? Math.max(...lows) : null;
}

// 工程表の同じ行で、日が重なる帯を上下の段に分ける（1 日の作業は、ほかの作業と同じ日に重ねられるため）。
// items は { start, end }（日付）。返り値は items と同じ順の { lane（何段目か）, lanes（そのまとまりの段の数） }。
// 段の数は、重なりのあるまとまりごとに数える（重なっていない帯は、行の高さいっぱいのまま）
export function stackLanes(items) {
  const order = items.map((item, i) => ({ ...item, i })).sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const result = new Array(items.length);
  let cluster = [];
  let clusterEnd = null;
  let laneEnds = [];
  const close = () => {
    cluster.forEach((item) => (result[item.i].lanes = laneEnds.length));
    cluster = [];
    laneEnds = [];
  };
  for (const item of order) {
    if (clusterEnd !== null && item.start > clusterEnd) {
      close();
      clusterEnd = null;
    }
    let lane = laneEnds.findIndex((end) => end < item.start);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(item.end);
    } else {
      laneEnds[lane] = item.end;
    }
    result[item.i] = { lane, lanes: 1 };
    cluster.push(item);
    clusterEnd = clusterEnd === null || item.end > clusterEnd ? item.end : clusterEnd;
  }
  close();
  return result;
}

// 工程表の 1 行の帯の置き方。items は { start, end }（日付）。
// 1 日の作業はその日に描き、同じ日に 1 日の作業が複数あるときだけ、その日の中で上下の段に分ける。
// 何日かの作業は、1 日の作業がある日を除いた日に、普通の高さで描く（初日に 1 日の作業があれば、残りの日だけ）。
// 何日かの作業どうしが重なるとき、または 1 日の作業で全部の日が埋まる作業があるときは、帯が隠れないよう、
// 行の全部を stackLanes で上下の段に分ける。
// 返り値は描く帯（分かれた作業は複数）の [{ item（items の何番目か）, start, end, lane, lanes, cutStart, cutEnd }]。
// cutStart / cutEnd は、作業の本当の開始日・終了日ではない切れ目か
export function layoutBars(items) {
  const indexed = items.map((item, i) => ({ ...item, i }));
  const singles = indexed.filter((item) => item.start === item.end);
  const multis = indexed.filter((item) => item.start < item.end);
  const singleDays = new Map();
  singles.forEach((item) => singleDays.set(item.start, [...(singleDays.get(item.start) || []), item]));
  const segmentsOf = (item) => {
    const segments = [];
    let current = null;
    for (let day = item.start; day <= item.end; day = addDays(day, 1)) {
      if (singleDays.has(day)) {
        current = null;
      } else if (current) {
        current.end = day;
      } else {
        current = { start: day, end: day };
        segments.push(current);
      }
    }
    return segments;
  };
  const split = multis.map((item) => ({ item, segments: segmentsOf(item) }));
  const multisOverlap = multis.some((a, x) => multis.some((b, y) => x < y && a.start <= b.end && b.start <= a.end));
  if (multisOverlap || split.some(({ segments }) => !segments.length)) {
    return stackLanes(items).map((lane, i) => ({ item: i, start: items[i].start, end: items[i].end, ...lane, cutStart: false, cutEnd: false }));
  }
  const bars = [];
  for (const [day, list] of singleDays) {
    list.forEach((item, k) => bars.push({ item: item.i, start: day, end: day, lane: k, lanes: list.length, cutStart: false, cutEnd: false }));
  }
  for (const { item, segments } of split) {
    segments.forEach((segment) =>
      bars.push({ item: item.i, start: segment.start, end: segment.end, lane: 0, lanes: 1, cutStart: segment.start !== item.start, cutEnd: segment.end !== item.end })
    );
  }
  return bars.sort((a, b) => a.item - b.item || a.start.localeCompare(b.start));
}

// 品目ごとに入れた液の量（L）を、その品目の畝に面積の比で分ける。面積が分からなければ等分
export function splitByArea(items, liters) {
  if (!items.length || !(liters > 0)) {
    return items.map(() => null);
  }
  const total = items.reduce((sum, item) => sum + (item.area_m2 || 0), 0);
  return items.map((item) => (total > 0 ? (liters * (item.area_m2 || 0)) / total : liters / items.length));
}

// 液の量（L）と希釈倍率から、使う製品の量（mL か g）。どちらかが分からなければ null
export function productAmount(liters, dilution) {
  return liters > 0 && dilution > 0 ? (liters * 1000) / dilution : null;
}

// 区画の記録の対象か（畝の対象ではなく）。区画の対象は、品目の名前を持たない。
// 畝や作付を消して、DB の側で畝と作付の ID だけが空になった畝の対象は、品目の名前が残るので、区画の対象にしない
export const isBlockTarget = (target) => Boolean(target.block_id) && !target.bed_id && !target.planting_id && !target.crop_name;

// 記録の対象を、品目ごとの本数で短く表す。例: リーフレタス 3 本、ニンジン 2 本
// 実績の一覧に出す、記録の対象の文。対象が作付 1 つなら、記録した時点の名前（区画 畝 品目）。その畝に作付が 2 つ以上あれば、
// 何作目か（工程の計画の窓の見出しと同じ「作付 n」）を添える。plantings は実際に使うプランの作付（分からなければ空の並びを渡し、添えない）。
// 対象が 2 つ以上か、作付の対象でなければ targetSummary（品目ごとの本数）。同じ品目の作付が並ぶと、品目名だけでは見分けられないため
// （2026-12-10。操作を乱数で選ぶテストの比べで、Jev が同じ実績を入れ直した。2026-12 に detour-test に置き換えた）
export function recordTargetText(targets, plantings) {
  const target = targets.length === 1 && targets[0].planting_id && targets[0].label ? targets[0] : null;
  if (!target) {
    return targetSummary(targets);
  }
  const planting = plantings.find((item) => item.id === target.planting_id);
  const shared = planting && plantings.filter((item) => item.bed_id === planting.bed_id).length > 1;
  return shared ? `${target.label}（作付 ${planting.seq}）` : target.label;
}

export function targetSummary(targets) {
  const counts = new Map();
  for (const target of targets) {
    const name = target.bed_id || target.planting_id || target.crop_name ? target.crop_name || "（品目なし）" : target.label;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => (count > 1 ? `${name} ${count} 本` : name))
    .join("、");
}
