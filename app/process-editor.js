// 「作業を入力する」の窓の「工程の計画」のタブ。区画の作業（畝立ての前まで）か、畝 1 本の作付ごとの作業
// （畝立てから残渣処理まで）を、作業 1 件をカード 1 枚にして直す。
// 直すのは写し（書きかけ）で、「保存する」を押したときにまとめて保存する。「キャンセル」で捨てる。
// 管理作業（防除、追肥など）の計画は、このタブでは扱わない（「管理作業の計画」のタブ）
import {
  TEMPLATES,
  WORK_COLORS,
  addDays,
  bedRange,
  dateError,
  diffDays,
  isManagement,
  keepActualDates,
  planProblems,
  plantingStartDefault,
  rebuildWorks,
  settleDates,
  scheduleAnchored,
  scheduleBefore,
  scheduleForward,
  typesForCrop,
  workDays,
  worksRange,
} from "./schedule.js";
import { cropLabel } from "./crops.js";
import { confirmAction, notify } from "./dialog.js";
import { record } from "./journal.js";
import { ARRANGE_MODES, SCOPE_LABELS, currentActuals, isActivePlan, placeAroundPreps, problemWorks, runScheduleSave } from "./schedule-view.js";
import { bedRemoval, laterText, logsWithout, withBlockShares } from "./logs.js";
import { escapeHtml } from "./html.js";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

let ctx = null; // { state, refresh, setStatus }
// 書きかけ。target は { kind: "block" | "bed", id }。plantings と works は、その相手の作付と工程の作業の写し
let pd = null;

const state = () => ctx.state;
const bySeq = (a, b) => a.seq - b.seq;
const processOnly = (works) => works.filter((work) => !isManagement(work.work_type));
const typeLabel = (code) => (state().allWorkTypes || state().workTypes).find((type) => type.code === code)?.label || code;
const cropOf = (planting) => state().crops.find((crop) => crop.id === planting?.crop_id) || null;
const blockBeds = (blockId) => state().beds.filter((bed) => bed.block_id === blockId).sort(bySeq);

function formatDay(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return `${month}/${day}（${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]}）`;
}
const shortDay = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

// 作業の持ち主（区画か作付）
const ownerOf = (work) => (work.block_id ? { block_id: work.block_id } : { planting_id: work.planting_id });
const ownerKey = (owner) => (owner.block_id ? `block:${owner.block_id}` : `planting:${owner.planting_id}`);
const ownerFromKey = (key) => {
  const [kind, id] = key.split(":");
  return kind === "block" ? { block_id: id } : { planting_id: id };
};
const owns = (work, owner) => (owner.block_id ? work.block_id === owner.block_id : work.planting_id === owner.planting_id);
const kindOf = (owner) => (owner.block_id ? "block" : "bed");
const worksOf = (owner) => pd.works.filter((work) => owns(work, owner));
const plantingOf = (owner) => (owner.planting_id ? pd.plantings.find((planting) => planting.id === owner.planting_id) : null);

// 区画や作付に合わせた、作業の種類の目安。品目を登録した作付なら、その品目の日数を使う
const typesFor = (owner) => {
  const planting = plantingOf(owner);
  return typesForCrop(state().workTypes, cropOf(planting), planting ? worksOf(owner) : []);
};
const typeFor = (owner, code) => typesFor(owner).find((type) => type.code === code);

// その持ち主の作業を、並びごと入れ替える
function setWorksOf(owner, works) {
  pd.works = [...pd.works.filter((work) => !owns(work, owner)), ...works];
}

function newWork(owner, workType) {
  return { id: crypto.randomUUID(), plan_id: state().plan.id, block_id: null, planting_id: null, ...owner, work_type: workType, seq: 0, plan_start: null, plan_end: null, note: "" };
}

// 保存するときの並び。持ち主ごとに、カードの順に 1 から番号を振った写し
function ordered() {
  const counts = new Map();
  return pd.works.map((work) => {
    const key = ownerKey(ownerOf(work));
    counts.set(key, (counts.get(key) || 0) + 1);
    return { ...work, seq: counts.get(key) };
  });
}

const snapshot = () => JSON.stringify({ plantings: pd.plantings, works: pd.works });

export function initProcessEditor(context) {
  ctx = context;
}

// 直す相手の初期値。区画（blockId）、作付（plantingId → その畝）、どちらもなければ日程で開いている区画
export function startProcess({ blockId = null, plantingId = null, bedId = null } = {}) {
  const s = state();
  const planting = plantingId && s.plantings.find((item) => item.id === plantingId);
  let target = null;
  if (bedId && s.beds.some((bed) => bed.id === bedId)) {
    target = { kind: "bed", id: bedId };
  } else if (planting) {
    target = { kind: "bed", id: planting.bed_id };
  } else if (blockId && s.blocks.some((block) => block.id === blockId)) {
    target = { kind: "block", id: blockId };
  } else if (s.blocks.length) {
    // 相手が決まっていなければ（圃場図から開いたとき）、日程で開いている区画、なければ最初の区画
    const current = ctx.currentBlockId?.();
    target = { kind: "block", id: s.blocks.some((block) => block.id === current) ? current : s.blocks[0].id };
  }
  pd = {
    target,
    blockId: null,
    plantings: [],
    works: [],
    template: { key: Object.keys(TEMPLATES.block)[0], start: "" },
    arrange: new Map(), // 並べ直しの欄で選んだ基準と日。持ち主ごと
    folded: new Set(), // たたんでいる作付
    tools: new Set(), // 「並べ直す」などの欄を開いている持ち主。基準を替えると窓を描き直すので、開いたままにする
    memo: new Set(), // メモの欄を開いている作業
    adding: { cropId: "", mode: "plant", date: null }, // 次の作付を足す欄
    cropFrom: new Map(), // 作業のある作付で品目を選び直したときの、元の品目 { id, name }。作業は元の品目のまま残るので、窓で知らせる
  };
  if (target?.kind === "block") {
    pd.blockId = target.id;
    pd.works = processOnly(s.works.filter((work) => work.block_id === target.id)).sort(bySeq).map((work) => ({ ...work }));
  } else if (target) {
    pd.blockId = s.beds.find((bed) => bed.id === target.id).block_id;
    pd.plantings = s.plantings.filter((item) => item.bed_id === target.id).sort(bySeq).map((item) => ({ ...item }));
    const ids = new Set(pd.plantings.map((item) => item.id));
    pd.works = processOnly(s.works.filter((work) => ids.has(work.planting_id))).sort(bySeq).map((work) => ({ ...work }));
  }
  pd.origPlantings = new Map(pd.plantings.map((item) => [item.id, JSON.stringify(item)]));
  pd.origWorks = new Map(pd.works.map((work) => [work.id, JSON.stringify(work)]));
  pd.orig = snapshot();
}

export const processDirty = () => Boolean(pd?.target) && snapshot() !== pd.orig;

// ほかのタブへ移るときに渡す相手。区画なら区画、畝ならその畝の最後の作付
export function processPreset() {
  if (!pd?.target) {
    return {};
  }
  if (pd.target.kind === "block") {
    return { blockId: pd.target.id };
  }
  const last = state().plantings.filter((item) => item.bed_id === pd.target.id).sort(bySeq).at(-1);
  return last ? { plantingId: last.id } : { blockId: pd.blockId };
}

// ---- 描画 ----

// 書きかけを入れた状態での、確認が必要な点（この相手のぶんだけ）
function draftProblems() {
  const s = state();
  const ownedHere = (work) =>
    !isManagement(work.work_type) && (pd.target.kind === "block" ? work.block_id === pd.blockId : pd.origPlantings.has(work.planting_id) || pd.plantings.some((item) => item.id === work.planting_id));
  const plantings = pd.target.kind === "bed" ? [...s.plantings.filter((item) => item.bed_id !== pd.target.id), ...pd.plantings] : s.plantings;
  // 全体の一覧と同じく、取りやめた作業は見ず、実績のある作業は実績の日で見る
  const works = problemWorks([...s.works.filter((work) => !ownedHere(work)), ...ordered()]);
  const ids = new Set(pd.plantings.map((item) => item.id));
  return planProblems({ ...s, plantings, works }).filter((problem) => (pd.target.kind === "block" ? problem.block_id === pd.blockId : ids.has(problem.planting_id)));
}

const optionList = (entries, selected) =>
  entries.map(([value, text]) => `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(text)}</option>`).join("");
const cropOptions = (selected) => optionList([["", "登録していない品目"], ...state().crops.map((crop) => [crop.id, cropLabel(crop)])], selected || "");

function targetSelect() {
  const s = state();
  const options = s.blocks
    .map((block) => {
      const beds = blockBeds(block.id)
        .map((bed) => {
          const crops = s.plantings.filter((item) => item.bed_id === bed.id).sort(bySeq).map((item) => item.crop_name).filter(Boolean).join(" → ");
          return [`bed:${bed.id}`, `${block.name} 畝${bed.seq}${crops ? `（${crops}）` : ""}`];
        });
      return `<optgroup label="${escapeHtml(block.name)}">${optionList([[`block:${block.id}`, `${block.name}の作業（畝立ての前まで）`], ...beds], `${pd.target.kind}:${pd.target.id}`)}</optgroup>`;
    })
    .join("");
  return `<label class="pe-target">直す相手<select data-pe="target">${options}</select></label>`;
}

export function processHtml() {
  if (!pd?.target) {
    return '<p class="muted">耕起対象区画がまだありません。圃場図で区画を作ると、ここで工程の計画を作れます。</p>';
  }
  const problems = draftProblems();
  return `<div class="pe">${targetSelect()}${pd.target.kind === "block" ? blockHtml(problems) : bedHtml(problems)}</div>`;
}

// 並べ直しの欄に出す基準と日
function arrangeFor(owner) {
  const chosen = pd.arrange.get(ownerKey(owner)) || {};
  const mode = chosen.mode || Object.keys(ARRANGE_MODES[kindOf(owner)])[0];
  return { mode, date: chosen.date ?? arrangeDefault(owner, mode) };
}

function arrangeDefault(owner, mode) {
  const works = worksOf(owner);
  if (mode === "plant") {
    return works.find((work) => work.work_type === "plant")?.plan_start || "";
  }
  if (mode === "before") {
    // この区画の畝のうち、いちばん早く始まる最初の作付が畝に入る日（工程作業で見る。schedule.js の bedRange）
    const starts = blockBeds(owner.block_id)
      .map((bed) => state().plantings.filter((item) => item.bed_id === bed.id).sort(bySeq)[0])
      .filter(Boolean)
      .map((planting) => bedRange(state().works.filter((work) => work.planting_id === planting.id))?.start)
      .filter(Boolean);
    return starts.sort()[0] || "";
  }
  return works.find((work) => work.plan_start)?.plan_start || "";
}

// 実績のある作業（並べ直しても日付を動かさない）。実績は実際に使うプランだけ
function actualWorks(owner) {
  const actuals = isActivePlan() ? currentActuals() : new Map();
  return worksOf(owner).filter((work) => actuals.get(work.id));
}

function arrangeHtml(owner) {
  const key = ownerKey(owner);
  const choice = arrangeFor(owner);
  const kept = [...new Set(actualWorks(owner).map((work) => typeLabel(work.work_type)))];
  return (
    `<div class="pe-line"><select data-pe="arrange-mode" data-owner="${key}" aria-label="並べ直しの基準">${optionList(Object.entries(ARRANGE_MODES[kindOf(owner)]), choice.mode)}</select></div>` +
    `<div class="pe-line"><input type="date" data-pe="arrange-date" data-owner="${key}" aria-label="基準にする日" value="${choice.date}" />` +
    `<button type="button" class="chip-btn" data-pe-act="arrange" data-owner="${key}">並べ直す</button></div>` +
    (kept.length ? `<p class="muted">実績のある作業（${escapeHtml(kept.join("、"))}）は、日付を動かしません。</p>` : "")
  );
}

// 持ち主に付いた指摘のうち、作業 1 件に結び付かないもの（日付のない作業の件数など）
function ownerNotes(owner, problems) {
  const mine = problems
    .filter((problem) => !problem.work_id && (owner.block_id ? problem.block_id === owner.block_id : problem.planting_id === owner.planting_id))
    .map((problem) => problem.message);
  const items = mine.map((message) => `<li>⚠ ${escapeHtml(message)}</li>`);
  const changed = cropChangeHtml(owner);
  if (changed) {
    items.unshift(`<li>⚠ ${changed}</li>`);
  }
  return items.length ? `<ul class="pe-notes">${items.join("")}</ul>` : "";
}

// 作業のある作付の品目を選び直すと、品目の名前だけが替わり、作業（マルチの有無、定植から収穫までの日数など）は元の品目のまま残る。
// 作業を作り直すと、手で直した日付や、作業に付いた実績のつながりを黙って消すので、作り直さずに知らせる。
// 作業も新しい品目に合わせるときは、書き添えのボタンで作り直す（2026-12-10。docs/decisions.md の「作付」）。返すのは HTML
function cropChangeHtml(owner) {
  const from = owner.planting_id && pd.cropFrom.get(owner.planting_id);
  const planting = from && plantingOf(owner);
  if (!planting?.crop_id || planting.crop_id === from.id) {
    return "";
  }
  const head = `作業は前の品目「${escapeHtml(from.name)}」のままです（マルチの有無、定植から収穫までの日数など）。`;
  const blocker = rebuildBlocker(owner);
  if (blocker) {
    return head + escapeHtml(blocker);
  }
  return (
    head +
    `<br><button type="button" class="chip-btn" data-pe-act="rebuild" data-owner="${ownerKey(owner)}">作業を「${escapeHtml(planting.crop_name)}」に合わせて作り直す</button>` +
    `<br><span class="muted">定植・播種の日はそのままです。実績のある作業は残し、ほかの作業の日付は入れ直します。</span>`
  );
}

// 作業を作り直せないわけ。取りやめた作業は、次の作付を入れたときのもので、作り直すと次の作付と重なる。なければ空。
// 実績のある作業があっても作り直せる（その作業は残して動かさない。schedule.js の rebuildWorks）
function rebuildBlocker(owner) {
  return worksOf(owner).some((work) => work.cancelled_on) ? "取りやめた作業があるので、作業は作り直せません。" : "";
}

// 作付の作業を、今の品目のひな形に合わせて作り直す（schedule.js の rebuildWorks。実績のある作業は残して動かさず、同じ種類の
// 作業は ID とメモを引き継ぐ）。定植・播種の日（実績があれば実績の日）を基準にし、その作業がなければ最初の作業の日から並べる。
// 書きかけを直すだけで、「保存する」でまとめて保存する
function rebuildPlanting(owner) {
  const planting = plantingOf(owner);
  if (!planting || rebuildBlocker(owner)) {
    return;
  }
  const works = worksOf(owner);
  const actuals = isActivePlan() ? currentActuals() : new Map();
  const plant = works.find((work) => work.work_type === "plant" && (actuals.get(work.id)?.start || work.plan_start));
  const plantDate = plant && (actuals.get(plant.id)?.start || plant.plan_start);
  const timing = plantDate ? { mode: "plant", date: plantDate } : { mode: "forward", date: worksRange(works)?.start || startDefault() };
  setWorksOf(owner, rebuildWorks(works, datedTemplate(planting, timing), (work) => actuals.get(work.id)));
  pd.cropFrom.delete(planting.id);
}

function cardsHtml(owner, problems) {
  const works = worksOf(owner);
  // 空のときは、何の作業の計画かと、ほかの作業の入れ場所も書く。区画の作業が空なだけなのに「作業がない」とだけ出し、
  // 畝の作付の作業（収穫など）を記録したい人を、計画の作業を足す方へ誘っていた（detour-test の g3。2026-12-18）
  if (!works.length) {
    const elsewhere = "行った作業の記録は、「実績」のタブで入れます。";
    if (kindOf(owner) === "block") {
      const name = state().blocks.find((block) => block.id === owner.block_id)?.name || "この区画";
      return (
        `<p class="muted">${escapeHtml(name)}の、畝立ての前までの作業（心土破砕、緑肥など）の計画はまだありません。ひな形から作るか、「＋ 作業を追加」で足してください。` +
        `畝の作付の作業（定植、収穫など）は、上の「直す相手」で畝を選ぶと出ます。${elsewhere}</p>`
      );
    }
    return `<p class="muted">この作付の作業の計画はまだありません。「＋ 作業を追加」で足してください。${elsewhere}</p>`;
  }
  const actuals = isActivePlan() ? currentActuals() : new Map();
  const groups = [kindOf(owner), kindOf(owner) === "block" ? "bed" : "block"];
  const typeOptions = (selected) =>
    groups
      .map((group) => {
        const types = state().workTypes.filter((type) => (type.scope || "block") === group);
        return `<optgroup label="${SCOPE_LABELS[group]}">${optionList(types.map((type) => [type.code, type.label]), selected)}</optgroup>`;
      })
      .join("");
  return works
    .map((work, index) => {
      const notes = problems.filter((problem) => problem.work_id === work.id);
      const previous = works[index - 1];
      const gap = previous?.plan_end && work.plan_start ? diffDays(previous.plan_end, work.plan_start) - 1 : null;
      const actual = actuals.get(work.id);
      const done = Boolean(actual?.end);
      let actualText = "実績 －";
      if (work.cancelled_on) {
        actualText = "取りやめ";
      } else if (actual) {
        const end = actual.end || actual.last;
        actualText = `実績 <b>${actual.start === end ? shortDay(actual.start) : `${shortDay(actual.start)}〜${shortDay(end)}`}</b> ${done ? '<span class="pe-badge is-done">完了</span>' : '<span class="pe-badge">作業中</span>'}`;
      }
      const memoOpen = pd.memo.has(work.id);
      const memoButton = work.note
        ? `<button type="button" class="text-btn pe-memo-btn" data-pe-act="memo">${escapeHtml(work.note.length > 12 ? `${work.note.slice(0, 12)}…` : work.note)} ✎</button>`
        : `<button type="button" class="text-btn pe-memo-btn" data-pe-act="memo">メモ ＋</button>`;
      return (
        `<div class="pe-card${done ? " is-done" : ""}${notes.length ? " is-flagged" : ""}" data-id="${work.id}">` +
        `<div class="pe-card-top"><span class="pe-no">${index + 1}</span><span class="swatch" style="background:${WORK_COLORS[work.work_type] || "#888"}"></span>` +
        `<select data-pe="work_type" aria-label="作業の種類">${typeOptions(work.work_type)}</select></div>` +
        `<div class="pe-dates"><input type="date" data-pe="plan_start" aria-label="開始日" value="${work.plan_start || ""}" /><span class="muted">〜</span>` +
        `<input type="date" data-pe="plan_end" aria-label="終了日" value="${work.plan_end || ""}" /></div>` +
        `<div class="pe-meta"><span>${workDays(work) ?? "-"} 日</span>${gap === null ? "" : `<span>間隔 ${gap} 日</span>`}<span>${actualText}</span>${memoOpen ? "" : memoButton}</div>` +
        notes.map((problem) => `<p class="pe-flag">⚠ ${escapeHtml(problem.message)}</p>`).join("") +
        (memoOpen ? `<input type="text" data-pe="note" aria-label="メモ" placeholder="メモ" value="${escapeHtml(work.note)}" />` : "") +
        `<div class="pe-actions"><button type="button" class="pe-icon" data-pe-act="up" aria-label="上へ"${index === 0 ? " disabled" : ""}>↑</button>` +
        `<button type="button" class="pe-icon" data-pe-act="down" aria-label="下へ"${index === works.length - 1 ? " disabled" : ""}>↓</button>` +
        `<button type="button" class="pe-icon is-danger" data-pe-act="delete">削除</button></div></div>`
      );
    })
    .join("");
}

function toolsOpen(key) {
  return pd.tools.has(key) ? " open" : "";
}

function blockHtml(problems) {
  const owner = { block_id: pd.blockId };
  const key = ownerKey(owner);
  return (
    `<details class="strip-detail pe-tools" data-owner="${key}"${toolsOpen(key)}><summary>ひな形から作る・並べ直す</summary>` +
    `<div class="pe-line"><select data-pe="template" aria-label="ひな形">${optionList(Object.entries(TEMPLATES.block).map(([name, item]) => [name, item.label]), pd.template.key)}</select>` +
    `<input type="date" data-pe="template-start" aria-label="最初の作業の日" value="${pd.template.start}" /></div>` +
    `<div class="pe-line"><button type="button" class="chip-btn" data-pe-act="template">ひな形から作る</button></div>` +
    (worksOf(owner).length ? arrangeHtml(owner) : "") +
    `</details>` +
    ownerNotes(owner, problems) +
    cardsHtml(owner, problems) +
    `<button type="button" class="text-btn pe-add" data-pe-act="add-work" data-owner="${key}">＋ 作業を追加</button>`
  );
}

function bedHtml(problems) {
  const sections = pd.plantings
    .map((planting) => {
      const owner = { planting_id: planting.id };
      const key = ownerKey(owner);
      const crop = cropOf(planting);
      const closed = pd.folded.has(planting.id);
      const works = worksOf(owner);
      const range = worksRange(works);
      return (
        `<section class="pe-planting" data-owner="${key}">` +
        `<div class="pe-planting-head"><h3>作付 ${planting.seq}　${escapeHtml(planting.crop_name || "品目なし")}</h3>` +
        `<button type="button" class="text-btn" data-pe-act="fold" data-owner="${key}" aria-expanded="${!closed}">${closed ? `▸ ひらく（${range ? `${shortDay(range.start)}〜${shortDay(range.end)}` : "日付なし"}、${works.length} 件）` : "▾ たたむ"}</button></div>` +
        (closed
          ? ""
          : `<div class="pe-line"><select data-pe="crop" data-owner="${key}" aria-label="この作付の品目">${cropOptions(crop?.id)}</select>` +
            `<button type="button" class="text-btn danger" data-pe-act="delete-planting" data-owner="${key}">この作付を削除</button></div>` +
            (crop ? "" : `<input type="text" data-pe="crop_name" data-owner="${key}" placeholder="品目の名前" value="${escapeHtml(planting.crop_name)}" />`) +
            (works.length ? `<details class="strip-detail pe-tools" data-owner="${key}"${toolsOpen(key)}><summary>並べ直す</summary>${arrangeHtml(owner)}</details>` : "") +
            ownerNotes(owner, problems) +
            cardsHtml(owner, problems) +
            `<button type="button" class="text-btn pe-add" data-pe-act="add-work" data-owner="${key}">＋ 作業を追加</button>`) +
        `</section>`
      );
    })
    .join("");
  // 「この作付を削除」は写しから外すだけで、保存するまで DB の作付は残る。外したあとに「作付がまだありません」と出すと、
  // 削除が済んだと読める（detour-test の g6・g9 で、Jev が削除のあと保存せずに閉じ、削除を捨てた。2026-12-20）
  const deleted = [...pd.origPlantings.keys()]
    .filter((id) => !pd.plantings.some((item) => item.id === id))
    .map((id) => state().plantings.find((item) => item.id === id))
    .filter(Boolean)
    .map((item) => `作付 ${item.seq}（${item.crop_name || "品目なし"}）`);
  const pending = deleted.length
    ? `<ul class="pe-notes"><li>${escapeHtml(deleted.join("、"))}を削除します。「保存する」を押すまでは、まだ消えていません。</li></ul>`
    : "";
  return (
    pending +
    (sections || (deleted.length ? "" : '<p class="muted">この畝には作付がまだありません。下で品目と日を決めて「作付を追加」を押すと、畝立てから残渣処理までの作業が入った作付ができます。</p>')) +
    addPlantingHtml()
  );
}

function addPlantingHtml() {
  const adding = pd.adding;
  const date = adding.date ?? newPlantingDefault();
  return (
    `<div class="pe-add-planting"><strong>次の作付を追加</strong>` +
    `<select data-pe="add-crop" aria-label="追加する作付の品目">${cropOptions(adding.cropId)}</select>` +
    `<select data-pe="add-mode" aria-label="日付の基準">${optionList([["plant", "定植・播種をこの日に始める（前は逆算）"], ["forward", "最初の作業をこの日に始める"]], adding.mode)}</select>` +
    `<div class="pe-line"><input type="date" data-pe="add-date" aria-label="基準にする日" value="${date}" />` +
    `<button type="button" class="chip-btn" data-pe-act="add-planting">作付を追加</button></div></div>`
  );
}

// ---- 作付のひな形 ----

// 作付のひな形の作業（日付なし）。品目を登録してあれば、マルチを張るかどうかでひな形を選ぶ
function templateWorks(crop, owner) {
  const key = crop && !crop.mulch ? "bare" : "mulch";
  return TEMPLATES.bed[key].codes.map((code) => newWork(owner, code));
}

// 新しい作付を並べ始める日の初期値。表示日と、畝ができる日の遅いほう
function startDefault() {
  return plantingStartDefault(state().viewDate, state().beds.find((bed) => bed.id === pd.target.id));
}

// 作付のひな形の作業を、timing = { mode: "plant"（定植・播種をその日に始め、前は逆算）か "forward"（最初の作業をその日に始める）, date } で並べる
function datedTemplate(planting, { mode, date }) {
  const crop = cropOf(planting);
  const works = templateWorks(crop, { planting_id: planting.id });
  const types = typesForCrop(state().workTypes, crop, []);
  const anchor = works.findIndex((work) => work.work_type === "plant");
  if (mode === "plant" && anchor >= 0) {
    return scheduleAnchored(works, types, anchor, date);
  }
  return scheduleForward(works, types, date);
}

// 品目を選んだ、作業のない作付に、ひな形の作業を初期値の日から入れる
function fillPlanting(planting) {
  setWorksOf({ planting_id: planting.id }, datedTemplate(planting, { mode: "forward", date: startDefault() }));
}

// 「作付を追加」の日付の初期値。初期値の日から並べたときの、定植・播種の日（または最初の作業の日）
function newPlantingDefault() {
  const start = startDefault();
  if (pd.adding.mode === "forward") {
    return start;
  }
  const crop = state().crops.find((item) => item.id === pd.adding.cropId);
  const dated = scheduleForward(templateWorks(crop, {}), typesForCrop(state().workTypes, crop, []), start);
  return dated.find((work) => work.work_type === "plant")?.plan_start || start;
}

// ---- 操作 ----

function addWork(owner) {
  const works = worksOf(owner);
  const last = works.at(-1);
  const first = state().workTypes.find((type) => (type.scope || "block") === kindOf(owner)) || state().workTypes[0];
  const work = newWork(owner, first.code);
  if (last?.plan_end) {
    work.plan_start = addDays(last.plan_end, 1 + (typeFor(owner, last.work_type)?.min_gap_days || 0));
    work.plan_end = addDays(work.plan_start, first.default_days - 1);
  }
  setWorksOf(owner, [...works, work]);
}

function moveWork(id, step) {
  const owner = ownerOf(pd.works.find((work) => work.id === id));
  const works = worksOf(owner);
  const index = works.findIndex((work) => work.id === id);
  const other = index + step;
  if (other < 0 || other >= works.length) {
    return;
  }
  [works[index], works[other]] = [works[other], works[index]];
  setWorksOf(owner, works);
}

// 並べ直す（書きかけ）。作付を前へ動かすときは、作付を足すときと同じく前の作付と重ならないかを見る（settlePrevious）
async function arrange(owner, rerender) {
  const { mode, date } = arrangeFor(owner);
  if (!date) {
    notify("基準にする日を入れてください。");
    return;
  }
  const works = worksOf(owner);
  let result;
  if (mode === "before") {
    result = scheduleBefore(works, typesFor(owner), date);
  } else if (mode === "plant") {
    const index = works.findIndex((work) => work.work_type === "plant");
    if (index < 0) {
      notify("この作付には「定植・播種」の作業がありません。");
      return;
    }
    result = scheduleAnchored(works, typesFor(owner), index, date);
  } else {
    result = scheduleForward(works, typesFor(owner), date);
  }
  // 実績のある作業は、並べ直す前の日付のまま（schedule.js の keepActualDates）
  const kept = new Set(actualWorks(owner).map((work) => work.id));
  const arranged = keepActualDates(works, result, (work) => kept.has(work.id));
  const planting = owner.planting_id && pd.plantings.find((item) => item.id === owner.planting_id);
  const from = bedRange(works)?.start;
  const to = bedRange(arranged)?.start;
  if (planting && to && (!from || to < from)) {
    const earlier = pd.plantings.filter((item) => item.seq < planting.seq);
    if (!(await settlePrevious(earlier, to, "この作付を並べ直します", "取りやめて並べ直す"))) {
      return;
    }
  }
  if (!pd) {
    return;
  }
  pd.arrange.delete(ownerKey(owner));
  setWorksOf(owner, arranged);
  rerender();
}

async function applyTemplate(rerender) {
  const owner = { block_id: pd.blockId };
  const count = worksOf(owner).length;
  if (count && !(await confirmAction({ message: "いまの作業を、ひな形の内容に置き換えます（保存するまでは、キャンセルで戻せます）。", name: `作業 ${count} 件`, action: "置き換える" }))) {
    return;
  }
  let works = TEMPLATES.block[pd.template.key].codes.map((code) => newWork(owner, code));
  if (pd.template.start) {
    works = scheduleForward(works, state().workTypes, pd.template.start);
  }
  setWorksOf(owner, works);
  rerender();
}

// 作付を start から畝に入れるとき（足す、前へ並べ直す）、同じ畝の前の作付 earlier と重ならないかを見る。畝を start でなくすときと
// 同じ見方（logs.js の bedRemoval。docs/decisions.md の「作付」）。start より後まで続く前の作付の工程作業の実績があるか、
// start より後に畝に入る前の作付があれば止める。start より後に残る前の作付の工程作業の計画は、確かめてから取りやめにする
// （書きかけ。「保存する」でまとめて保存する）。前の作付の管理作業（実績と、このタブの外の計画）は、確かめの窓で示して残す
// （畝を出たあとの出荷作業などを、計画どおり行うことがある）。進めてよければ true
async function settlePrevious(earlier, start, what, action) {
  const shared = withBlockShares({ ...state(), logs: isActivePlan() ? state().logs || [] : [] });
  const management = state().works.filter((work) => isManagement(work.work_type));
  const { last: recorded, future, cancel, later } = bedRemoval({ plantings: earlier, works: [...pd.works, ...management], logs: shared.logs, date: start });
  if (recorded) {
    notify(`前の作付に、${shortDay(recorded)} までの工程作業の実績があります。作業を始める日を ${shortDay(recorded)} 以降にしてください。`);
    return false;
  }
  if (future.length) {
    notify(`${shortDay(start)} より後に畝に入る作付（${future.map((item) => item.crop_name || "品目なし").join("、")}）があります。その作付のあとに入れてください。`);
    return false;
  }
  const keep = laterText(later);
  if (cancel.length || keep) {
    const labels = [...new Set(cancel.map((work) => typeLabel(work.work_type)))].join("、");
    const ok = await confirmAction({
      message:
        `${shortDay(start)} から${what}。` +
        (cancel.length ? `前の作付の、この日より後の工程作業の計画 ${cancel.length} 件（${labels}）は、取りやめにします。` : "") +
        (keep ? `前の作付の、この日より後の${keep}は、取りやめずに残します。` : "") +
        "保存するまでは、キャンセルで戻せます。",
      action: cancel.length ? action : "進める",
    });
    if (!ok || !pd) {
      return false;
    }
    const ids = new Set(cancel.map((work) => work.id));
    pd.works = pd.works.map((work) => (ids.has(work.id) ? { ...work, cancelled_on: start, cancel_note: "次の作付を入れた" } : work));
  }
  return true;
}

// 作付を足す。作業は、入れた日から並べる（区画の準備の作業と重なるなら、どうするかを尋ねる）。
// 前の作付がまだ続いていれば、settlePrevious で見る
async function addPlanting(rerender) {
  const last = pd.plantings.at(-1);
  const crop = state().crops.find((item) => item.id === pd.adding.cropId) || null;
  const empty = last && !worksOf({ planting_id: last.id }).length ? last : null;
  const timing = { mode: pd.adding.mode, date: pd.adding.date ?? newPlantingDefault() };
  if (!timing.date) {
    notify("基準にする日を入れてください。");
    return;
  }
  const planting = empty
    ? { ...empty, crop_id: crop?.id ?? empty.crop_id, crop_name: crop?.name ?? empty.crop_name }
    : { id: crypto.randomUUID(), plan_id: state().plan.id, bed_id: pd.target.id, seq: (last?.seq || 0) + 1, crop_id: crop?.id || null, crop_name: crop?.name || "", note: "" };
  const first = worksRange(datedTemplate(planting, timing)).start;
  const works = await placeAroundPreps(pd.blockId, (date) => datedTemplate(planting, { mode: "forward", date }), first);
  if (!works || !pd) {
    return;
  }
  // 前の作付と比べるのは、新しい作付が畝に入る日（工程作業の最初の日）
  const start = (bedRange(works) || worksRange(works)).start;
  const earlier = pd.plantings.filter((item) => item !== empty);
  if (!(await settlePrevious(earlier, start, "作付を入れます", "取りやめて追加")) || !pd) {
    return;
  }
  if (empty) {
    Object.assign(empty, { crop_id: planting.crop_id, crop_name: planting.crop_name });
  } else {
    pd.plantings.push(planting);
  }
  setWorksOf({ planting_id: planting.id }, works);
  pd.adding.date = null; // 次の作付の日は、また初期値から
  rerender();
}

// 作付を消す（書きかけ）。作業の記録がある作付なら、畝を消すときと同じく、記録から外すことを確かめる（2026-12-10）。
// 記録は保存するときに直す（sendProcess）。確かめずに消すと、記録は残っても作付から外れ、同じ畝に入れ直した作付で、
// 農薬の使用回数が 0 から数え直しになる
async function deletePlanting(owner, rerender) {
  const records = logsWithout(state().logs, { plantingIds: [owner.planting_id] });
  if (records.count) {
    const ok = await confirmAction({
      message:
        `作業の記録 ${records.count} 件から、この作付を外します。` +
        (records.emptied.length ? `そのうち、ほかに対象のない記録 ${records.emptied.length} 件は、記録ごと消えます。` : "") +
        "外した記録は、この作付の農薬の使用回数にも数えなくなります。保存するまでは、キャンセルで戻せます。",
      name: `作付 ${plantingOf(owner)?.seq ?? ""}　${plantingOf(owner)?.crop_name || "品目なし"}`,
      action: "作付を削除",
    });
    if (!ok || !pd) {
      return;
    }
  }
  pd.plantings = pd.plantings.filter((item) => item.id !== owner.planting_id);
  pd.works = pd.works.filter((work) => work.planting_id !== owner.planting_id);
  rerender();
}

// 写しを書き換えたら true（描き直す）。窓の外の操作は false
export function processClick(event, rerender) {
  // 欄の開け閉めは、ブラウザーが開け閉めする。描き直しても同じになるよう、開いている持ち主を覚えておく
  const summary = event.target.closest("details.pe-tools > summary");
  if (summary && pd) {
    const key = summary.parentElement.dataset.owner;
    if (!pd.tools.delete(key)) {
      pd.tools.add(key);
    }
    return true;
  }
  const button = event.target.closest("[data-pe-act]");
  if (!button || !pd) {
    return false;
  }
  const act = button.dataset.peAct;
  const card = button.closest(".pe-card");
  const owner = button.dataset.owner ? ownerFromKey(button.dataset.owner) : null;
  if (act === "memo") {
    pd.memo.add(card.dataset.id);
    rerender();
    document.querySelector(`.pe-card[data-id="${card.dataset.id}"] [data-pe="note"]`)?.focus();
    return true;
  }
  if (act === "up" || act === "down") {
    moveWork(card.dataset.id, act === "up" ? -1 : 1);
  } else if (act === "delete") {
    pd.works = pd.works.filter((work) => work.id !== card.dataset.id);
  } else if (act === "add-work") {
    addWork(owner);
  } else if (act === "arrange") {
    arrange(owner, rerender);
    return true;
  } else if (act === "template") {
    applyTemplate(rerender);
    return true;
  } else if (act === "fold") {
    if (!pd.folded.delete(owner.planting_id)) {
      pd.folded.add(owner.planting_id);
    }
  } else if (act === "rebuild") {
    rebuildPlanting(owner);
  } else if (act === "delete-planting") {
    deletePlanting(owner, rerender);
    return true;
  } else if (act === "add-planting") {
    addPlanting(rerender);
    return true;
  } else {
    return false;
  }
  rerender();
  return true;
}

// 直す相手を替える。書きかけがあれば、捨ててよいかを確かめる
async function changeTarget(value, select, rerender) {
  if (processDirty() && !(await confirmDiscard("捨てて切り替える"))) {
    select.value = `${pd.target.kind}:${pd.target.id}`;
    return;
  }
  const [kind, id] = value.split(":");
  startProcess(kind === "block" ? { blockId: id } : { bedId: id });
  rerender();
}

// 書きかけを捨ててよいかを確かめる。action は捨てるボタンの名前（「捨てて切り替える」「捨てて閉じる」）
export function confirmDiscard(action = "捨てる") {
  return confirmAction({ message: "まだ保存していない入力があります。この入力は消えます。", action, cancel: "入力を続ける" });
}

export function processChange(event, rerender) {
  const field = event.target.dataset.pe;
  if (!field || !pd) {
    return false;
  }
  const value = event.target.value;
  const card = event.target.closest(".pe-card");
  const owner = event.target.dataset.owner ? ownerFromKey(event.target.dataset.owner) : null;
  if (field === "target") {
    changeTarget(value, event.target, rerender);
    return true;
  }
  if (card) {
    const work = pd.works.find((item) => item.id === card.dataset.id);
    if (field === "work_type") {
      work.work_type = value;
    } else if (field === "note") {
      work.note = value;
    } else if (field === "plan_start") {
      // 開始日を動かしたら、日数を保って終了日も動かす。日数が分からなければ、目安の日数で入れる
      const days = work.plan_start && work.plan_end ? workDays(work) : typeFor(ownerOf(work), work.work_type)?.default_days || 1;
      work.plan_start = value || null;
      if (value) {
        work.plan_end = addDays(value, days - 1);
      }
    } else if (field === "plan_end") {
      work.plan_end = value || null;
    }
  } else if (field === "template") {
    pd.template.key = value;
    return true;
  } else if (field === "template-start") {
    pd.template.start = value;
    return true;
  } else if (field === "arrange-mode") {
    pd.arrange.set(ownerKey(owner), { mode: value, date: arrangeDefault(owner, value) });
  } else if (field === "arrange-date") {
    pd.arrange.set(ownerKey(owner), { ...arrangeFor(owner), date: value });
    return true;
  } else if (field === "crop") {
    const planting = plantingOf(owner);
    const crop = state().crops.find((item) => item.id === value);
    if (worksOf(owner).length && !pd.cropFrom.has(planting.id)) {
      pd.cropFrom.set(planting.id, { id: planting.crop_id, name: planting.crop_name });
    }
    planting.crop_id = crop?.id || null;
    if (crop) {
      planting.crop_name = crop.name;
      // まだ作業のない作付なら、選んだ品目のひな形で作業を入れる
      if (!worksOf(owner).length) {
        fillPlanting(planting);
      }
    }
  } else if (field === "crop_name") {
    plantingOf(owner).crop_name = value.trim();
  } else if (field === "add-crop") {
    pd.adding.cropId = value;
    pd.adding.date = null;
  } else if (field === "add-mode") {
    pd.adding.mode = value;
    pd.adding.date = null;
  } else if (field === "add-date") {
    pd.adding.date = value;
    return true;
  } else {
    return false;
  }
  rerender();
  return true;
}

// ---- 保存 ----

function targetName() {
  const block = state().blocks.find((item) => item.id === pd.blockId);
  if (pd.target.kind === "block") {
    return block?.name || "";
  }
  const bed = state().beds.find((item) => item.id === pd.target.id);
  return `${block?.name || ""} 畝${bed?.seq ?? ""}`;
}

// 書きかけをまとめて保存する。保存の返事は待たずに描き、待つあいだは日程の書き換えを止める。
// 失敗したら、DB から読み直して画面を保存されている内容に戻す（schedule-view.js の runScheduleSave）。
// 返す Promise は、保存が終わるか、失敗して戻し終えたときに解決する
export function saveProcess() {
  return runScheduleSave(sendProcess, ctx.refresh);
}

// 保存できない日付の作業の数（終了日だけの作業、終了日が開始日より前の作業。schedule.js の dateError）。
// 1 件でもあれば保存しない。どの作業かは、作業のカードに日程の無理として出る
export function processDateErrors() {
  return pd.works.filter((work) => dateError(work.plan_start, work.plan_end)).length;
}

// 画面のデータを入れ替えてから、書き込みを待たずに続けて送る。作付を先に入れ、作業を入れてから、消した作業と作付を消す
// （inOrder が呼んだ順に 1 つずつ送るので、親の作付が子の作業より先に届く）。
// 書き込みは押した操作の中で呼ぶ（待ったあとに呼ぶと、元に戻すの操作の ID が次の操作のものになる）。
// 返す Promise は、すべての書き込みが終わるのを待ち、1 つでも失敗していれば、その誤りで断る
function sendProcess() {
  const s = state();
  const store = s.store;
  // 開始日だけの作業は、終了日を開始日と同じ日にして 1 日の作業にする
  pd.works = ordered().map((work) => ({ ...work, ...settleDates(work.plan_start, work.plan_end) }));
  const changedPlantings = pd.plantings.filter((item) => pd.origPlantings.get(item.id) !== JSON.stringify(item));
  const removedPlantings = [...pd.origPlantings.keys()].filter((id) => !pd.plantings.some((item) => item.id === id));
  const changedWorks = pd.works.filter((work) => pd.origWorks.get(work.id) !== JSON.stringify(work));
  const removedWorks = [...pd.origWorks.keys()].filter((id) => !pd.works.some((work) => work.id === id));
  const added = changedWorks.filter((work) => !pd.origWorks.has(work.id)).length;
  // 消す作付を対象にした記録から、その対象を外す（ほかに対象がなければ記録ごと消す）。作付と作業を消す前に送る
  const dropped = logsWithout(s.logs, { plantingIds: removedPlantings });
  const writes = [
    changedPlantings.length && store.upsert("plantings", changedPlantings),
    changedWorks.length && store.upsert("works", changedWorks),
    ...dropped.emptied.map((log) => store.deleteLog(log.id)),
    ...dropped.changed.map((log) => store.saveLog(log)),
    removedWorks.length && store.remove("works", removedWorks),
    removedPlantings.length && store.remove("plantings", removedPlantings),
  ].filter(Boolean);
  // 画面のデータも入れ替える（消した作付の作業は、管理作業も一緒に消える）
  const gone = new Set(removedPlantings);
  if (pd.target.kind === "bed") {
    s.plantings = [...s.plantings.filter((item) => item.bed_id !== pd.target.id), ...pd.plantings];
  }
  s.works = [...s.works.filter((work) => !pd.origWorks.has(work.id) && !gone.has(work.planting_id)), ...pd.works];
  if (dropped.count) {
    const emptied = new Set(dropped.emptied.map((log) => log.id));
    const changed = new Map(dropped.changed.map((log) => [log.id, log]));
    s.logs = (s.logs || []).filter((log) => !emptied.has(log.id)).map((log) => changed.get(log.id) || log);
  }
  const parts = [
    added ? `追加 ${added} 件` : "",
    changedWorks.length - added ? `変更 ${changedWorks.length - added} 件` : "",
    removedWorks.length ? `削除 ${removedWorks.length} 件` : "",
    removedPlantings.length ? `作付の削除 ${removedPlantings.length} 件` : "",
    dropped.count ? `作業の記録 ${dropped.count} 件から対象を外した` : "",
  ].filter(Boolean);
  record({
    kind: "work.process",
    target: pd.target.kind === "block" ? ["block", pd.target.id] : ["bed", pd.target.id],
    text: `${targetName()}の工程の計画を保存${parts.length ? `（${parts.join("、")}）` : ""}`,
  });
  return Promise.allSettled(writes).then((results) => {
    const failed = results.find((result) => result.status === "rejected");
    if (failed) {
      throw failed.reason;
    }
  });
}
