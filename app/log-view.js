// 作業の記録の画面。日程の画面の「最近の記録」の欄と「記録する」のボタン、記録を入れる窓。
// 記録は、実際に使うプランの区画・畝・作付・作業につなぐ。計画はスマホでは直せないが、記録はスマホでも入れられる。
import { WORK_COLORS, WORK_ITEMS, addDays, diffDays, isManagement, localToday, workName } from "./schedule.js";
import { closeTopDialog, confirmAction, confirmDelete, notify, showOnTop } from "./dialog.js";
import { record } from "./journal.js";
import { AFTER_BED_DAYS, SPEC_FIELDS, blockPlantings, formatAmount, isBlockTarget, lateStarts, logEnd, perHoleScale, perHoleUnit, plantingStart, productAmount, laterText, recordTargetText, specText, splitByArea, startShifts, targetChoices, withBlockShares, workActuals } from "./logs.js";
import * as famic from "./pesticide.js";
import { draw } from "./draw.js";
import { holesOf } from "./crops.js";
import { splitHarvest } from "./revenue.js";
import { confirmDiscard, processChange, processClick, processDateErrors, processDirty, processHtml, processPreset, saveProcess, startProcess } from "./process-editor.js";
import { endForecast, forecastChange, forecastClick, forecastDirty, forecastHtml, forecastInput, forecastPreset, startForecast } from "./forecast-editor.js";
import { escapeHtml } from "./html.js";

const $ = (id) => document.getElementById(id);
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const RECENT = 5; // 「最近の記録」に出す件数
const QUICK_TYPES = ["spray", "topdress", "weed", "water", "care", "plant"]; // 大きめのボタンで並べる種類
const METHODS = ["散布", "土壌混和", "種子・種球の浸漬", "株元散布", "灌注", "その他"];
const FERTILIZER_TYPES = new Set(["amend", "topdress"]);

let ctx = null; // { state, setStatus, activePlanData, onLogsChanged, selectedTarget, stopForMapEdit }
let showAll = false;
let dialog = null;
let draft = null; // 窓で入れている記録
let data = null; // 実際に使うプランの区画・畝・作付・作業
let activeReady = false; // 実際に使うプランを読めたか。読めないときは「工程の計画」のタブだけを使える
// 窓を開くと、ブラウザーの履歴に窓のぶんを 1 つ積む。戻るを押すと、ページを離れたり裏の画面が変わったりせず、窓だけが閉じる。
// inHistory: 積んだ履歴がまだ残っているか。skipPop: 窓を閉じて自分で戻した分の popstate を、画面の切り替えに渡さない
let inHistory = false;
let skipPop = false;

const state = () => ctx.state;
const allTypes = () => state().allWorkTypes || state().workTypes;
const typeLabel = (code) => allTypes().find((type) => type.code === code)?.label || code;
const typeScope = (code) => allTypes().find((type) => type.code === code)?.scope || "bed";
const inputKind = (code) => (code === "spray" ? "pesticide" : FERTILIZER_TYPES.has(code) ? "fertilizer" : "material");
const num = (value) => (value === "" || value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));
const round = (value, digits) => (value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits);
const fmt = (value, digits = 1) => (value === null ? "-" : value.toFixed(digits));

// ---- 1 穴あたりの量 ----
// 追肥の肥料や、植え穴に入れる粒剤などは、1 穴あたりの量を入れると、選んだ畝の穴の数（苗数）を掛けて量を出す。
// 記録の量は、いつも使った合計（1 穴あたりの量は、per_hole に残す）。区画には穴がないので、畝を選ぶときだけ使う。
// 1 穴あたりは、量の単位が kg なら g、L なら mL で入れる（perHoleUnit）
const perHoleUsable = (input) => draft.mode === "crops" && (input.kind === "pesticide" || input.kind === "fertilizer");
const perHole = (input) => (perHoleUsable(input) ? num(input.per_hole) : null);
const pickedHoles = () => holesOf(pickedItems(), data, state().logs || []);

// 1 穴あたりの量を入れた資材の量を、選んだ畝の穴の数から決める。畝を選んでいないか、苗数が分からない畝があれば、量は空
function applyPerHole() {
  if (!draft.inputs.some((input) => perHole(input) !== null)) {
    return null;
  }
  const holes = pickedHoles();
  for (const input of draft.inputs) {
    const rate = perHole(input);
    if (rate !== null) {
      input.amount = holes.missing.length || !holes.total ? null : Math.round((rate * holes.total * 1000) / perHoleScale(input.unit)) / 1000;
    }
  }
  return holes;
}

// 量をどう出したかの文。例: 1 穴 2 g × 1,234 穴 = 2,468 g（2.47 kg）。kg・L で入れるときは、いつも kg・L の量も書く
function perHoleText(input, holes) {
  const rate = perHole(input);
  if (rate === null || !holes) {
    return "";
  }
  if (holes.missing.length) {
    return `苗数が分からない畝があるので、量を出せません: ${holes.missing.join("、")}（品目の株間と条数を決めてください）`;
  }
  if (!holes.total) {
    return "対象の畝を選ぶと、穴の数を掛けて量を出します。";
  }
  const number = (value) => value.toLocaleString("ja-JP", { maximumFractionDigits: 2 });
  const unit = perHoleUnit(input.unit);
  const total = rate * holes.total;
  const larger = { g: "kg", mL: "L" }[unit];
  const showLarger = larger && (perHoleScale(input.unit) > 1 || total >= 1000);
  return `1 穴 ${number(rate)} ${unit} × ${number(holes.total)} 穴 = ${number(total)} ${unit}${showLarger ? `（${number(total / 1000)} ${larger}）` : ""}`;
}

// 1 穴あたりの量を入れたのに、量を出せないときの知らせ。出せれば null
function perHoleError() {
  const holes = applyPerHole();
  if (!holes) {
    return null;
  }
  return holes.missing.length
    ? `1 穴あたりの量から量を出すには、選んだ畝の苗数が要ります。苗数が分からない畝: ${holes.missing.join("、")}（品目の株間と条数を決めてください）`
    : null;
}

function formatDay(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return `${month}/${day}（${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]}）`;
}

// 記録の日。何日かかかった作業は「10/15（木）〜10/17（土）」
export const logDays = (log) => (logEnd(log) > log.date ? `${formatDay(log.date)}〜${formatDay(logEnd(log))}` : formatDay(log.date));

const activePlan = () => state().plans.find((plan) => plan.id === state().field.active_plan_id) || null;
// 実際に使うプランの作付。実績はそのプランの畝に入る。別のプランを開いているときは分からないので空（一覧に「作付 n」を添えない）
const activePlantings = () => (state().plan?.id === state().field.active_plan_id ? state().plantings : []);

// ---- 最近の記録 ----

export function renderLogs() {
  if (!ctx) {
    return;
  }
  const logs = state().logs || [];
  const shown = showAll ? logs : logs.slice(0, RECENT);
  famic.primeRac(logs.flatMap((log) => (log.inputs || []).map((input) => input.reg_no)));
  $("logTitle").textContent = showAll ? `実績（${logs.length} 件）` : "最近の実績";
  $("logToggle").hidden = logs.length <= RECENT;
  $("logToggle").textContent = showAll ? "最近だけ" : "すべて";
  const active = activePlan();
  const note = !active
    ? "実績や管理作業の計画を入力するには、圃場図の「プラン」の欄で、実際に使うプランを決めてください。"
    : active.id !== state().plan.id
      ? `実績と管理作業の計画は、実際に使うプラン「${active.name}」の畝に入力します（いま開いているのはプラン「${state().plan.name}」です）。`
      : "";
  $("logNote").textContent = note;
  $("logNote").hidden = !note;
  draw(
    $("logList"),
    shown.length
      ? shown
          .map((log) => {
            const details = [escapeHtml(recordTargetText(log.targets || [], activePlantings())), ...(log.inputs || []).map(famic.inputHtml), escapeHtml(log.note)].filter(Boolean).join(" / ");
            return (
              `<li data-log="${log.id}"><span class="week-date">${logDays(log)}</span>` +
              `<span class="week-work"><span class="swatch" style="background:${WORK_COLORS[log.work_type] || "#888"}"></span>` +
              `${escapeHtml(workName(typeLabel(log.work_type), log.spec))}${log.finishes ? '<span class="log-done">完了</span>' : ""}</span>` +
              `<span class="muted">${details}</span></li>`
            );
          })
          .join("")
      : '<li class="muted">まだ実績はありません</li>'
  );
}

// ---- 記録を入れる窓 ----

// quiet なら、読めなくても知らせない（「工程の計画」のタブだけで開くとき）
async function loadData(quiet = false) {
  if (!state().field.active_plan_id) {
    if (!quiet) {
      notify("実績や管理作業の計画を入力するには、先に圃場図の「プラン」の欄で、実際に使うプランを決めてください。");
    }
    return false;
  }
  try {
    data = await ctx.activePlanData();
    return true;
  } catch (error) {
    if (!quiet) {
      notify(`実際に使うプランを読み込めませんでした: ${error.message}`);
    }
    return false;
  }
}

// 計画の作業の対象（作付の畝、または区画）。その日の対象の一覧から取り、なければ名前だけで作る
function targetForWork(work, date) {
  const choices = targetChoices({ ...data, logs: state().logs || [] }, date, work.work_type);
  if (work.block_id) {
    const block = data.blocks.find((item) => item.id === work.block_id);
    return choices.blocks.find((item) => item.block_id === work.block_id) || { block_id: work.block_id, label: block?.name || "", crop_name: "", area_m2: null };
  }
  const found = choices.crops.flatMap((group) => group.items).find((item) => item.planting_id === work.planting_id);
  if (found) {
    return found;
  }
  const planting = data.plantings.find((item) => item.id === work.planting_id);
  const bed = planting && data.beds.find((item) => item.id === planting.bed_id);
  const block = bed && data.blocks.find((item) => item.id === bed.block_id);
  return {
    planting_id: work.planting_id,
    bed_id: bed?.id || null,
    block_id: block?.id || null,
    label: `${block?.name || ""} 畝${bed?.seq ?? ""} ${planting?.crop_name || ""}`.trim(),
    crop_name: planting?.crop_name || "",
    area_m2: null,
  };
}

// 計画の作業を、画面を開かずに、計画どおりに行ったものとして完了にする。works は同じ種類・同じ計画の日の作業（畝ごと）。
// 記録の日は計画の日。計画が 1 日ならその日に完了の記録を 1 件、何日かにわたるなら開始日の記録と終了日の完了の記録の 2 件を作る
// （実績の期間が計画どおりになるように）。計画の日が入っていない作業は、今日の日付にする
export async function completeWorks(works) {
  if (!works.length || !(await loadData())) {
    return;
  }
  const start = works[0].plan_start || localToday();
  const end = works[0].plan_end || start;
  const targets = works.map((work) => {
    const item = targetForWork(work, end);
    return {
      planting_id: item.planting_id || null,
      bed_id: item.bed_id || null,
      block_id: item.block_id || null,
      work_id: work.id,
      label: item.label,
      crop_name: item.crop_name || "",
      area_m2: round(item.area_m2 ?? null, 2),
      spray_l: null,
    };
  });
  // 管理作業の計画なら、予定の中身（株の手入れ・その他の中身など）を実績にも入れる
  const base = { field_id: state().field.id, work_type: works[0].work_type, spec: { ...(works[0].detail?.spec || {}) }, note: "", inputs: [] };
  ctx.setStatus("実績を入力しています…");
  try {
    // 何日かかかった作業も、記録は 1 件（開始日と終えた日）
    await showSaved([await state().store.saveLog({ ...base, date: start, end_date: start < end ? end : null, finishes: true, targets })]);
    ctx.setStatus(`${typeLabel(works[0].work_type)}を、計画どおり（${start === end ? formatDay(end) : `${formatDay(start)}〜${formatDay(end)}`}）に完了にしました`);
  } catch (error) {
    ctx.setStatus("");
    notify(`実績を入力できませんでした: ${error.message}`);
  }
}

// 記録がほかの畝にも付いているときに、動かす（または計画に戻す）範囲を尋ねる。"one"（この畝だけ）、"all"（記録ごと）、null（やめる）
function chooseScope(rowName, others, { question = "どこまで日付を動かしますか。", one = "動かす", all = "実績ごと動かす" } = {}) {
  const box = document.createElement("dialog");
  box.className = "notice";
  draw(
    box,
    '<p class="notice-text"></p><div class="row">' +
    '<button class="primary-btn" data-scope="one"></button><button class="chip-btn" data-scope="all"></button>' +
    '<button class="text-btn" data-scope="">キャンセル</button></div>'
  );
  box.querySelector(".notice-text").textContent = `この実績は、ほかの ${others} か所の畝（区画）にも付いています。${question}`;
  box.querySelector('[data-scope="one"]').textContent = `${rowName}だけ${one}`;
  box.querySelector('[data-scope="all"]').textContent = `${all}（${others + 1} か所）`;
  document.body.append(box);
  return new Promise((resolve) => {
    box.addEventListener("click", (event) => {
      const button = event.target.closest("[data-scope]");
      if (button) {
        box.returnValue = button.dataset.scope;
        box.close();
      }
    });
    box.addEventListener("close", () => {
      box.remove();
      resolve(box.returnValue || null);
    });
    showOnTop(box);
  });
}

// 記録の日付を days 日ずらす（工程表の実績の帯のドラッグ）。matches(対象) は、ドラッグした行（畝か区画）の対象か。
// 記録がほかの畝にも付いているときは、その行の分だけを別の記録に分けて動かすか、記録ごと動かすかを尋ねる
export async function moveLogs(logIds, days, matches, rowName) {
  const logs = logIds.map((id) => (state().logs || []).find((log) => log.id === id)).filter(Boolean);
  if (!logs.length || !days) {
    return false;
  }
  const others = Math.max(0, ...logs.map((log) => log.targets.filter((target) => !matches(target)).length));
  const scope = others ? await chooseScope(rowName, others) : "all";
  if (!scope) {
    return false;
  }
  const fields = (log) => ({ id: log.id, field_id: log.field_id, date: log.date, end_date: log.end_date || null, work_type: log.work_type, finishes: log.finishes, spec: log.spec, note: log.note });
  const strip = ({ id, log_id, ...rest }) => rest;
  ctx.setStatus("実績の日付を動かしています…");
  try {
    const saved = [];
    for (const log of logs) {
      const date = addDays(log.date, days);
      const end_date = log.end_date ? addDays(log.end_date, days) : null;
      const mine = log.targets.filter(matches);
      const rest = log.targets.filter((target) => !matches(target));
      if (scope === "all" || !rest.length) {
        saved.push(await state().store.saveLog({ ...fields(log), date, end_date, targets: log.targets, inputs: log.inputs || [] }));
      } else {
        // 残す畝の記録と、動かす畝の記録に分ける
        saved.push(await state().store.saveLog({ ...fields(log), targets: rest, inputs: log.inputs || [] }));
        const { id, ...copy } = fields(log);
        saved.push(await state().store.saveLog({ ...copy, date, end_date, targets: mine.map(strip), inputs: (log.inputs || []).map(strip) }));
      }
    }
    // 途中で失敗したときは、どこまで保存できたか分からないので、下で全件を読み直す
    await showSaved(saved);
    const way = `${Math.abs(days)} 日${days > 0 ? "後ろ" : "前"}へ動かし`;
    record({ kind: "log.move", target: ["work", null], plan: activePlan(), text: `${rowName}の実績（${typeLabel(logs[0].work_type)}）の日付を、${way}た` });
    ctx.setStatus(`実績の日付を ${way}ました`);
    return true;
  } catch (error) {
    ctx.setStatus("");
    notify(`実績の日付を動かせませんでした: ${error.message}`);
    await reload().catch(() => {});
    return false;
  }
}

// 計画の作業を、実績のない計画に戻す（完了や作業中を取り消す）。つながった実績を消す。
// 実績がほかの畝（区画）にも付いているときは、この作業の畝の分だけ実績から外すか、実績ごと消すかを尋ねる
export async function revertWorks(works) {
  if (!works.length || !(await loadData())) {
    return false;
  }
  const ids = new Set(works.map((work) => work.id));
  const linked = (target) => ids.has(target.work_id);
  const logs = (state().logs || []).filter((log) => log.targets.some(linked));
  if (!logs.length) {
    return false;
  }
  const label = typeLabel(works[0].work_type);
  const places = [...new Set(logs.flatMap((log) => log.targets.filter(linked).map((target) => target.label)))].filter(Boolean);
  const rowName = places.length > 2 ? `${places[0]} ほか ${places.length - 1} か所` : places.join("、") || "この畝";
  const others = Math.max(0, ...logs.map((log) => log.targets.filter((target) => !linked(target)).length));
  let scope = "all";
  if (others) {
    scope = await chooseScope(rowName, others, { question: "どこまで計画に戻しますか。", one: "計画に戻す（実績から外す）", all: "実績ごと消して計画に戻す" });
  } else {
    const ok = await confirmAction({
      message: `実績を削除して、計画の作業を未完了に戻します（実績 ${logs.length} 件）。`,
      name: `${label}（${rowName}）`,
      action: "計画に戻す",
    });
    scope = ok ? "all" : null;
  }
  if (!scope) {
    return false;
  }
  const fields = (log) => ({ id: log.id, field_id: log.field_id, date: log.date, end_date: log.end_date || null, work_type: log.work_type, finishes: log.finishes, spec: log.spec, note: log.note });
  ctx.setStatus("計画に戻しています…");
  try {
    const saved = [];
    const removed = new Set();
    for (const log of logs) {
      const rest = log.targets.filter((target) => !linked(target));
      if (scope === "all" || !rest.length) {
        await state().store.deleteLog(log.id);
        removed.add(log.id);
      } else {
        saved.push(await state().store.saveLog({ ...fields(log), targets: rest, inputs: log.inputs || [] }));
      }
    }
    state().logs = (state().logs || []).filter((log) => !removed.has(log.id));
    await showSaved(saved);
    record({ kind: "log.revert", target: ["work", works[0].id], plan: activePlan(), text: `${rowName}の作業「${label}」の実績を消し、計画に戻した` });
    ctx.setStatus(`${label}を計画に戻しました`);
    return true;
  } catch (error) {
    ctx.setStatus("");
    notify(`計画に戻せませんでした: ${error.message}`);
    await reload().catch(() => {});
    return false;
  }
}

// 計画の作業を終えた記録（いちばん新しいもの）。なければ null
export function logForWork(workId) {
  return (state().logs || []).find((log) => log.finishes && log.targets.some((target) => target.work_id === workId)) || null;
}

// 窓を開く。log を渡すとその記録を直す。
// preset.works を渡すと、その計画の作業（同じ種類、畝ごと）の記録として、種類と対象とつながりを入れて開く。
// preset.plantingId を渡すと、その作付の畝を対象に入れて開く。
// log と preset.finish を渡すと、作業中の記録を、「この日で終わり」に印を付けて開く（計画の「完了」から）
// 「作業を入力する」の窓を開く。preset.tab で初めのタブを選ぶ（"process" 工程の計画、"plan" 管理作業の計画、"forecast" 収量と単価、なければ実績）。
// 実際に使うプランがない（読めない）ときは、計画の作業や記録から開いたのでなければ、「工程の計画」のタブだけで開く
// 図の編集中は開かずに知らせる（窓で保存したものは図の編集の書きかけに入り、図を保存するまで DB に届かない。#21）。
// どの入口から開いてもここを通るので、入口ごとに止めなくても漏れない（app.js の EDIT_GUARDED は、押した時点で止める入口）
export async function openLogEditor(log = null, preset = {}) {
  const stopped = ctx.stopForMapEdit?.();
  if (stopped) {
    await stopped;
    return;
  }
  const free = !log && !preset.works?.length && !preset.planWork;
  activeReady = await loadData(free);
  if (!activeReady && !free) {
    return;
  }
  if (free && preset.tab === "forecast") {
    draft = forecastDraft(preset);
  } else if (free && (preset.tab === "process" || !activeReady)) {
    draft = processDraft(preset);
  } else if (!makeDraft(log, preset)) {
    return;
  }
  if (!dialog) {
    build();
  }
  renderDialog();
  dialog.showModal();
  // 開くと、ブラウザーは最初のボタン（閉じる）に入力の位置を置き、iPad の Chrome ではそこに枠が出る。見出しに置き直す
  dialog.querySelector("#logDialogTitle")?.focus({ preventScroll: true });
  if (!inHistory) {
    history.pushState({ ...history.state, fieldPlanDialog: true }, "", location.href);
    inHistory = true;
  }
  updateTotals();
  refreshUses(); // 直す記録の農薬は、使用基準を読み込んでから、使い方と指摘を出す
}

// 「収量と単価」のタブ。中身は forecast-editor.js が持つ（記録ごとにすぐ保存するので、窓の「保存する」はない）
function forecastDraft(preset) {
  startForecast(preset);
  return { kind: "forecast", switchable: true, preset, id: null, planWorks: [], cancellable: [] };
}

// 中身をほかのファイルが持つタブ（工程の計画、収量と単価）か
const editorTab = () => draft?.kind === "process" || draft?.kind === "forecast";

// 「工程の計画」のタブの書きかけ。中身は process-editor.js が持つ
function processDraft(preset) {
  startProcess(preset);
  return { kind: "process", switchable: true, preset, id: null, planWorks: [], cancellable: [] };
}

// 書きかけが、開いたとき（タブを替えたとき）から変わったか
const draftSnapshot = () =>
  JSON.stringify({
    date: draft.date,
    end: draft.end_date,
    type: draft.work_type,
    spec: draft.spec,
    note: draft.note,
    finishes: draft.finishes,
    mode: draft.mode,
    plantings: [...draft.plantings],
    blocks: [...draft.blocks],
    linked: [...draft.linked],
    spray: draft.spray,
    harvest: draft.harvest,
    inputs: draft.inputs.map(({ kind, name, reg_no, dilution, amount, unit, method, fertilizer_id, per_hole }) => ({ kind, name, reg_no, dilution, amount, unit, method, fertilizer_id, per_hole })),
  });
const isDirty = () =>
  Boolean(draft) && (draft.kind === "process" ? processDirty() : draft.kind === "forecast" ? forecastDirty() : draftSnapshot() !== draft.baseline);

// 窓をどこから開いたかを、1 つの形にまとめる。開き方は次のどれか 1 つ（呼び出す側は組み合わせて渡さない）。
//   実績を直す（log）、管理作業の計画を直す（preset.planWork）、計画の作業から実績を入れる（preset.works）、
//   作付か区画から新しく入れる（preset.plantingId、preset.blockId）、何も選ばずに新しく入れる
// 書きかけの項目は、開き方ごとに分けず、この形から決める（開き方を足すときは、ここだけを直す）。
//   kind: "plan"（管理作業の計画）か "actual"（実績）。switchable: 窓の上で計画と実績を切り替えられるか
//   planWork、planWorks: 直す計画と、一緒に入力したまとまり。works: 実績につなぐ（取りやめにできる）計画の作業
//   source: 予定の中身（日付、作業の種類、detail）を入れる元の計画の作業。owners: 初めに選んでおく対象の持ち主（作業、作付、区画）
// 直す計画が、読み込んだ実際に使うプランにないときは null
function opening(log, preset) {
  const none = { planWork: null, planWorks: [], works: [], source: null, owners: [] };
  if (log) {
    return { ...none, kind: "actual", switchable: false };
  }
  if (preset.planWork) {
    // 計画の行は、読み込んだ実際に使うプランのものに置き換える（開いているプランが違うときに、古い行を直さないように）
    const planWork = data.works.find((work) => work.id === preset.planWork.id);
    if (!planWork) {
      return null;
    }
    // 一緒に入力した計画（まとまり）ごと開く
    const planWorks = planWork.batch_id ? data.works.filter((work) => work.batch_id === planWork.batch_id) : [planWork];
    return { ...none, kind: "plan", switchable: false, planWork, planWorks, source: planWork, owners: planWorks };
  }
  if (preset.works?.length) {
    return { ...none, kind: "actual", switchable: false, works: preset.works, source: preset.works[0], owners: preset.works };
  }
  // 「入力する」のボタンなどから開いたときだけ、窓の上で切り替えられる（初めは実績。preset.tab が "plan" なら計画）
  const owners = preset.plantingId ? [{ planting_id: preset.plantingId }] : preset.blockId ? [{ block_id: preset.blockId }] : [];
  return { ...none, kind: preset.tab === "plan" ? "plan" : "actual", switchable: true, owners };
}

// 対象の選び方。初めに選んでおく対象がすべて区画なら区画で、畝の作付があるか、対象がなければ品目で選ぶ
const modeFor = (targets) => (targets.length && !targets.some((target) => target.bed_id || target.planting_id) ? "blocks" : "crops");

// 管理作業の計画と実績の書きかけを作る。作れなければ false
function makeDraft(log, preset) {
  const open = opening(log, preset);
  if (!open) {
    notify("管理作業の計画は、実際に使うプランのものだけを直せます。");
    return false;
  }
  const { source } = open;
  const type = log?.work_type || source?.work_type || "";
  // 計画の作業から開いたときは、計画の開始日と終了日（「この日で終わり」に印が付く）。それ以外は今日
  const date = log?.date || source?.plan_start || source?.plan_end || localToday();
  // 初めに選んでおく対象。作業から作るときは、その作業の ID を付けておく
  const targets = log ? log.targets : open.owners.map((owner) => ({ ...targetForWork(owner, date), ...(owner.id ? { work_id: owner.id } : {}) }));
  draft = {
    id: log?.id || null,
    kind: open.kind,
    switchable: open.switchable,
    planWork: open.planWork,
    planWorks: open.planWorks,
    onlyThis: false, // 計画を直すとき、この畝だけ直すか（一緒に入力した全部か）
    // 実績がつながる計画の作業（5.5）。計画の「完了」「修正」から開いたときと、実績の窓で印を付けたときだけ
    linked: new Set(log ? log.targets.map((target) => target.work_id).filter(Boolean) : open.works.map((work) => work.id)),
    date,
    // 何日かかかった作業の、終えた日（作業中なら、進んだ日）。1 日の作業は空
    end_date: log ? log.end_date || "" : source?.plan_end && source.plan_end > (source.plan_start || "") ? source.plan_end : "",
    work_type: type,
    finishes: log ? log.finishes || Boolean(preset.finish) : true,
    spec: { ...(log?.spec || source?.detail?.spec || {}) },
    note: log?.note ?? (open.planWork ? open.planWork.note || "" : ""),
    mode: modeFor(targets),
    plantings: new Set(), // 選んだ作付（畝ごとに 1 つ。畝にいない作付も選べるので、畝ではなく作付で持つ）
    blocks: new Set(),
    outside: false, // 畝にいない作付（これから畝に入る、畝を出た）の一覧を開いているか。初めは閉じる
    orphans: [], // 対象の一覧にない対象（畝や区画を消した記録など）。そのまま残す
    // 直す実績の対象だった作付。日を直しても、選んだままなら一覧に残す（editedLog）
    keep: new Set((log?.targets || []).filter((target) => target.planting_id && !target.from_block).map((target) => target.planting_id)),
    spray: {}, // 品目のまとまり（または区画）ごとの散布液の量（L）
    // 収穫で、畝ごとに量った収穫量（kg）。畝の ID → 量。入れていない畝には、収穫量の残りを面積の比で分ける（revenue.js の splitHarvest）
    harvest: Object.fromEntries((log?.targets || []).filter((target) => target.bed_id && num(target.harvest_kg) !== null).map((target) => [target.bed_id, num(target.harvest_kg)])),
    harvestOpen: (log?.targets || []).some((target) => num(target.harvest_kg) !== null), // 畝ごとの欄を開いているか
    inputs: (log?.inputs || source?.detail?.inputs || []).map((input) => ({ ...input })),
    cancellable: open.works.map((work) => work.id), // 取りやめにできる計画の作業
  };
  if (targets.length) {
    // 直す実績の対象の作付を、その日の一覧に出すため、選んだ形で一覧を求めてから選び直す（editedLog）
    draft.plantings = new Set(draft.keep);
    const choices = currentChoices();
    draft.plantings = new Set();
    const plantingIds = new Set(choices.crops.flatMap((group) => group.items.map((item) => item.planting_id)));
    const blockIds = new Set(choices.blocks.map((item) => item.block_id));
    for (const target of targets) {
      if (target.planting_id && plantingIds.has(target.planting_id)) {
        draft.plantings.add(target.planting_id);
      } else if (isBlockTarget(target) && blockIds.has(target.block_id)) {
        draft.blocks.add(target.block_id);
      } else {
        draft.orphans.push(target);
      }
    }
  }
  // 定植・播種の計画の作業から開いたときは、仕様の欄に計画の値を入れておく（違うところだけ直せるように）
  if (type === "plant" && open.works.length && !Object.keys(draft.spec).length) {
    const planting = data.plantings.find((item) => item.id === open.works[0].planting_id);
    const crop = planting && data.crops.find((item) => item.id === planting.crop_id);
    for (const key of ["plant_gap_cm", "row_gap_cm", "row_count", "staggered"]) {
      const value = planting?.[key] ?? crop?.[key];
      if (value !== null && value !== undefined) {
        draft.spec[key] = value;
      }
    }
  }
  if (log) {
    const choices = currentChoices();
    // 散布液の量は、まとまりごとの合計に戻す
    for (const group of choices.crops) {
      const liters = log.targets.filter((target) => group.items.some((item) => item.planting_id === target.planting_id)).reduce((sum, target) => sum + (num(target.spray_l) || 0), 0);
      if (liters > 0) {
        draft.spray[group.key] = round(liters, 2);
      }
    }
    log.targets.filter((target) => isBlockTarget(target) && num(target.spray_l)).forEach((target) => (draft.spray[target.block_id] = num(target.spray_l)));
  }
  if (!draft.inputs.length && type) {
    draft.inputs = defaultInputs(type);
  }
  draft.preset = preset;
  draft.baseline = draftSnapshot();
  return true;
}

// タブを替える。書きかけがあれば、捨ててよいかを確かめてから、新しいタブの書きかけを作る
// 管理作業の計画と実績は、同じ形の書きかけ（日付、作業の種類、対象、資材、メモ）を使うので、入れたまま行き来できる。
// ただし実績から計画へは、作業の種類が管理作業でない（定植・播種など）か、つなぐ計画に印を付けているときは持っていけない
function carryable(kind) {
  if (!["plan", "actual"].includes(draft.kind) || !["plan", "actual"].includes(kind)) {
    return false;
  }
  if (kind === "actual") {
    return true;
  }
  return (!draft.work_type || isManagement(draft.work_type)) && !linkedWorks(pickedItems()).length;
}

async function switchKind(kind) {
  if (!draft || kind === draft.kind) {
    return;
  }
  // 入れた内容をそのまま持っていけるときは、確かめずに切り替える（日付や対象は、そのまま次のタブの値になる）
  if (carryable(kind)) {
    draft.kind = kind;
    draft.linked = new Set();
    renderDialog();
    updateTotals();
    refreshUses();
    return;
  }
  const before = draft;
  if (isDirty() && !(await confirmDiscard("捨てて切り替える"))) {
    return;
  }
  // 確かめを待つあいだに入力の窓が閉じたか、別の書きかけに替わっていたら、切り替えない
  if (draft !== before) {
    notify("入力の窓が閉じたので、切り替えませんでした。");
    return;
  }
  // 相手は引き継ぐ（工程の計画で選んでいた区画や畝、または開いたときの相手）
  const preset = { ...(draft.kind === "process" ? processPreset() : draft.kind === "forecast" ? forecastPreset() : draft.preset), tab: kind };
  if (kind === "process") {
    draft = processDraft(preset);
  } else if (kind === "forecast") {
    draft = forecastDraft(preset);
  } else {
    makeDraft(null, preset);
  }
  renderDialog();
  updateTotals();
  refreshUses();
}

// 閉じる（「閉じる」「キャンセル」、Esc）。書きかけがあれば、捨ててよいかを確かめる
async function requestClose() {
  if (isDirty() && !(await confirmDiscard("捨てて閉じる"))) {
    return;
  }
  dialog.close();
}

function defaultInputs(type) {
  const kind = inputKind(type);
  return kind === "material" ? [] : [blankInput(kind)];
}

function blankInput(kind) {
  return { kind, name: "", method: kind === "pesticide" ? METHODS[0] : "", dilution: null, amount: null, unit: kind === "pesticide" ? "mL" : "kg", fertilizer_id: null, per_hole: null };
}

// 直している記録を除いた記録。作付が畝に入った日は最初の工程作業の記録の日なので、直す前の記録を数えると、その記録の日を早めたとき、
// 作付がまだ畝に入っていない扱いになり、対象から外れた（2026-12-10。操作を乱数で選ぶテストの比べで、でたらめの選び方で見つけた。2026-12 に detour-test に置き換えた）
const otherLogs = () => (state().logs || []).filter((log) => log.id !== draft.id);

// 直している実績を、いまの日と種類で、対象にしていた作付（選んだままのもの）に付けた形。新しく入れる実績と予定では null。
// 日を直しても対象の作付は一覧に残り、直した日も、作付が畝に入る日の計算に入る（docs/decisions.md の「作付」。2026-12-11。
// 前は直している実績を除いて一覧を求めたので、同じ作付に後の実績があると、その日より前へ直すと作付が一覧から外れ、保存できなかった）
function editedLog() {
  if (!draft.id || draft.kind !== "actual" || !draft.date) {
    return null;
  }
  const ids = [...draft.keep].filter((id) => draft.plantings.has(id));
  return ids.length ? { id: draft.id, date: draft.date, end_date: draft.end_date || null, work_type: draft.work_type, targets: ids.map((id) => ({ planting_id: id })) } : null;
}

// 対象の一覧を決めるときの実績
function choiceLogs() {
  const edited = editedLog();
  return edited ? [...otherLogs(), edited] : otherLogs();
}

// 対象の一覧。作業の種類を選んでいれば、畝にいない作付（これから入る。管理作業なら、畝を出た作付も）も入る
function currentChoices() {
  return targetChoices({ ...data, logs: choiceLogs() }, draft.date || localToday(), draft.work_type);
}

// 入れる・直す実績で、対象の作付が畝に入る日が変わるもの（logs.js の startShifts）。品目で選んだ作付だけを見る。
// 工程作業の実績だけが畝に入る日を変える（docs/decisions.md の「作付」）。実績でないとき、日や種類がまだないときは空
function draftShifts(choices) {
  if (draft.kind !== "actual" || !draft.date || !draft.work_type || draft.mode === "blocks") {
    return [];
  }
  const ids = pickedItems(choices).map((item) => item.planting_id).filter(Boolean);
  if (!ids.length) {
    return [];
  }
  const saved = draft.id ? (state().logs || []).find((log) => log.id === draft.id) || null : null;
  const after = { id: draft.id, date: draft.date, end_date: draft.end_date || null, work_type: draft.work_type, targets: ids.map((id) => ({ planting_id: id })) };
  // 区画を対象にした記録も、その日の作付に付けた写しで見る（工程の計画と、畝をなくすときと同じ。withBlockShares）
  const logs = withBlockShares({ ...data, logs: otherLogs() }).logs;
  return startShifts({ plantings: data.plantings, works: data.works, logs }, saved, after);
}

// 作付の名前（一覧の名前。一覧になければ品目）
// 窓の対象の一覧にない作付（前の作付など）は、一覧と同じ「区画 畝n 品目」で、畝が分かれば畝から作る
function plantingLabel(planting, choices) {
  const item = choices.crops.flatMap((group) => group.items).find((entry) => entry.planting_id === planting.id);
  if (item) {
    return item.label;
  }
  const bed = data.beds.find((entry) => entry.id === planting.bed_id);
  const block = bed && data.blocks.find((entry) => entry.id === bed.block_id);
  return block ? `${block.name} 畝${bed.seq} ${planting.crop_name || ""}`.trim() : planting.crop_name || "（品目なし）";
}

// 前の作付の工程作業の実績と重なって、入れられない・直せないときの文。重ならなければ空
// 前の作付より先に畝に入ることになるときも同じ（logs.js の startShifts の ahead）。両方に当たれば、前の作付より先に入ることを言う
function shiftError(shift, choices) {
  const label = plantingLabel(shift.planting, choices);
  const cannot = `この日には${draft.id ? "直せません" : "入れられません"}。`;
  if (shift.ahead.length) {
    const logs = otherLogs();
    const names = shift.ahead.map((planting) => `${plantingLabel(planting, choices)}。${formatDay(plantingStart(planting, data.works, logs))} から`).join("、");
    return `${label}を ${formatDay(shift.to)} から畝に入る扱いにすると、同じ畝の前の作付（${names}）より先に畝に入るため、${cannot}`;
  }
  if (shift.conflict) {
    return `${label}を ${formatDay(shift.to)} から畝に入る扱いにすると、前の作付の ${formatDay(shift.conflict)} までの実績と重なるため、${cannot}`;
  }
  return "";
}

// 前の作付の管理作業のうち、作付が畝に入る日より後に残るものの文（保存するときに了承を得る）。なければ空
function laterNote(shifts) {
  const later = { logs: shifts.flatMap((shift) => shift.later.logs), works: shifts.flatMap((shift) => shift.later.works) };
  const text = laterText(later);
  return text ? `前の作付の、畝に入る日より後の${text}は、前の作付の作業として残ります。` : "";
}

// 作付が畝に入る日についての書き添え。入れる・直す実績で変わるとき（前の作付と重なるとき、前の作付の工程作業の計画が残るときも）と、
// 計画の上では畝にいる作付が、最初の工程作業の実績の日がまだなので一覧に出ず、前の作付が出ているとき（docs/decisions.md の「作付」）
function startNotes(choices) {
  const shifts = draftShifts(choices);
  const notes = shifts.flatMap((shift) => {
    const error = shiftError(shift, choices);
    if (error) {
      return [error];
    }
    const label = plantingLabel(shift.planting, choices);
    const moved = shift.from
      ? `この実績で、${label}が畝に入る日が ${formatDay(shift.from)} から ${formatDay(shift.to)} に変わります。`
      : `この実績で、${label}が ${formatDay(shift.to)} から畝に入る扱いになります。`;
    // 前の作付に残る工程作業の計画は、この窓では取りやめない（実績の保存と、別の作付の計画の取りやめを 1 つの操作で送らない）
    const owners = [...new Set(shift.plans.map((work) => work.planting_id))];
    const plans = owners.map((id) => {
      const planting = data.plantings.find((item) => item.id === id);
      const works = shift.plans.filter((work) => work.planting_id === id).map((work) => `${typeLabel(work.work_type)}（〜${formatDay(work.plan_end)}）`);
      return `${planting ? plantingLabel(planting, choices) : "前の作付"}の${works.join("、")}の計画が残ります。工程の計画で取りやめるか、並べ直してください。`;
    });
    return [moved, ...plans];
  });
  const later = laterNote(shifts.filter((shift) => !shift.conflict && !shift.ahead.length));
  if (later) {
    notes.push(later);
  }
  const now = choices.crops.filter((group) => group.when === "now").flatMap((group) => group.items);
  for (const { planting, start } of lateStarts({ plantings: data.plantings, works: data.works, logs: choiceLogs() }, draft.date || localToday())) {
    const item = now.find((entry) => entry.bed_id === planting.bed_id && entry.planting_id !== planting.id);
    if (item) {
      const bed = item.label.replace(` ${item.crop_name}`, "");
      notes.push(`${bed} の次の作付（${planting.crop_name || "品目なし"}）は、最初の工程作業の実績の日（${formatDay(start)}）から畝に入る扱いのため、この日の一覧には前の作付が出ています。`);
    }
  }
  return notes.map((text) => `<p class="muted">${escapeHtml(text)}</p>`).join("");
}

// 選んでいる対象。品目で選ぶときは畝ごと（まとまりの key 付き）、区画で選ぶときは区画ごと
function pickedItems(choices = currentChoices()) {
  if (draft.mode === "blocks") {
    return choices.blocks.filter((item) => draft.blocks.has(item.block_id)).map((item) => ({ ...item, group: item.block_id }));
  }
  return choices.crops.flatMap((group) => group.items.filter((item) => draft.plantings.has(item.planting_id)).map((item) => ({ ...item, group: group.key })));
}

// 計画の作業の実績。直している記録そのものは除いて求める（自分の「終わり」で自分を外さないように）
const otherActuals = () => workActuals(otherLogs());

// 選んだ対象（畝の作付、または区画）の計画の作業か
const ownsWork = (item, work) => (item.bed_id ? work.planting_id === item.planting_id : work.block_id === item.block_id && !work.planting_id);

// 実績がつながる計画の作業。印の付いた計画のうち、選んでいる対象の、同じ種類のもの
function linkedWorks(items) {
  if (!draft.work_type || draft.kind !== "actual") {
    return [];
  }
  return data.works.filter((work) => draft.linked.has(work.id) && work.work_type === draft.work_type && items.some((item) => ownsWork(item, work)));
}

// つなげる候補（5.5）。選んでいる対象に、同じ種類の、取りやめておらず、まだ終わっていない計画があれば、
// いちばん早いものを挙げる。自動ではつながず、印を付けたときだけつなぐ
function candidateWorks(items) {
  if (!draft.work_type || draft.kind !== "actual") {
    return [];
  }
  const actuals = otherActuals();
  const linkedOwners = linkedWorks(items);
  return items
    .filter((item) => !linkedOwners.some((work) => ownsWork(item, work)))
    .map((item) =>
      data.works
        .filter((work) => ownsWork(item, work) && work.work_type === draft.work_type && !work.cancelled_on && !actuals.get(work.id)?.end)
        .sort((a, b) => (a.plan_start || "9999").localeCompare(b.plan_start || "9999"))[0]
    )
    .filter(Boolean);
}

function build() {
  dialog = document.createElement("dialog");
  dialog.className = "log-dialog";
  dialog.setAttribute("aria-labelledby", "logDialogTitle");
  document.body.append(dialog);
  dialog.addEventListener("click", onClick);
  dialog.addEventListener("change", onChange);
  dialog.addEventListener("input", onInput);
  // Esc: 書きかけがあれば、捨ててよいかを確かめる
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    requestClose();
  });
  // 窓の外を押しても閉じない
  dialog.addEventListener("close", () => {
    draft = null;
    endForecast();
    // 次に開いたとき、前に開いていたときの位置へ戻さないよう、中身を空にする
    dialog.replaceChildren();
    // ボタンや Esc で閉じたときは、開いたときに積んだ履歴を取り消す（戻るで閉じたときは、もう取り消されている）
    if (inHistory) {
      inHistory = false;
      skipPop = true;
      history.back();
    }
  });
}

// ブラウザーの戻る・進む（popstate）を、窓で受け持ったら true。true のときは、画面を切り替えない。
// 窓を開いているときに戻ると、窓を閉じる
export function handleLogDialogPop() {
  if (skipPop) {
    skipPop = false;
    return true;
  }
  if (inHistory) {
    // 確かめやお知らせの窓が上に出ていれば、それだけをキャンセルとして閉じ、入力の窓は開いたままにする（取り消された履歴を積み直す）。
    // 閉じるときの確かめを重ねると、入力の窓が閉じたあとに下の確かめが残る（#16、#19）
    if (closeTopDialog()) {
      history.pushState({ ...history.state, fieldPlanDialog: true }, "", location.href);
      return true;
    }
    inHistory = false;
    // 書きかけがあれば、捨ててよいかを確かめる。続けるなら、取り消された履歴を積み直す
    if (isDirty()) {
      confirmDiscard("捨てて閉じる").then((ok) => {
        if (ok) {
          dialog?.close();
        } else {
          history.pushState({ ...history.state, fieldPlanDialog: true }, "", location.href);
          inHistory = true;
        }
      });
    } else {
      dialog?.close();
    }
    return true;
  }
  return false;
}

// 窓の上のタブ。「入力する」のボタンから開いたときだけ出す
function kindTabs() {
  if (!draft.switchable) {
    return "";
  }
  const tab = (kind, label, disabled = false) =>
    `<button type="button" class="chip-btn${draft.kind === kind ? " is-on" : ""}" data-act="kind" data-kind="${kind}" aria-pressed="${draft.kind === kind}"${disabled ? " disabled" : ""}>${label}</button>`;
  return (
    `<div class="log-kinds log-tabs seg" role="group" aria-label="入力するもの">${tab("process", "工程の計画")}${tab("plan", "管理作業の計画", !activeReady)}${tab("actual", "実績", !activeReady)}${tab("forecast", "収量と単価")}</div>` +
    (activeReady ? "" : '<p class="muted">管理作業の計画と実績は、実際に使うプランを決めると入力できます。</p>')
  );
}

const footButtons = () =>
  `<span class="log-spacer"></span><button type="button" class="text-btn" data-act="close">キャンセル</button>` +
  `<button type="button" class="primary-btn" data-act="save">保存する</button>`;

function renderDialog() {
  if (draft.kind === "forecast") {
    draw(
      dialog,
      `<div class="log-head"><h2 id="logDialogTitle" tabindex="-1">${dialogTitle()}</h2>` +
      `<button type="button" class="text-btn" data-act="close" aria-label="閉じる">閉じる</button></div>` +
      `<div class="log-body">${kindTabs()}${forecastHtml()}<p class="error" id="logError" role="alert"></p></div>` +
      '<div class="log-foot"><span class="log-spacer"></span><button type="button" class="text-btn" data-act="close">閉じる</button></div>'
    );
    return;
  }
  if (draft.kind === "process") {
    draw(
      dialog,
      `<div class="log-head"><h2 id="logDialogTitle" tabindex="-1">${dialogTitle()}</h2>` +
      `<button type="button" class="text-btn" data-act="close" aria-label="閉じる">閉じる</button></div>` +
      `<div class="log-body">${kindTabs()}${processHtml()}<p class="error" id="logError" role="alert"></p></div>` +
      `<div class="log-foot">${footButtons()}</div>`
    );
    return;
  }
  applyPerHole();
  const choices = currentChoices();
  const items = pickedItems(choices);
  const area = items.reduce((sum, item) => sum + (item.area_m2 || 0), 0);
  draw(
    dialog,
    `<div class="log-head"><h2 id="logDialogTitle" tabindex="-1">${dialogTitle()}</h2>` +
    `<button type="button" class="text-btn" data-act="close" aria-label="閉じる">閉じる</button></div>` +
    `<div class="log-body">` +
    kindTabs() +
    planScopeSection() +
    `<label>${draft.kind === "plan" ? "予定の日" : "作業をした日"}<span class="log-date"><input type="date" data-f="date" value="${draft.date}" required />` +
    `<button type="button" class="chip-btn" data-act="today">本日</button></span></label>` +
    `<label>${draft.kind === "plan" ? "終える予定の日（何日かかるときだけ）" : "終えた日（何日かかったときだけ。作業中なら、進んだ日）"}<span class="log-date"><input type="date" data-f="end_date" value="${draft.end_date}" min="${draft.date}" />` +
    (draft.end_date
      ? '<button type="button" class="chip-btn" data-act="oneDay">1 日の作業</button>'
      : localToday() > draft.date
        ? '<button type="button" class="chip-btn" data-act="todayEnd">本日</button>'
        : "") +
    `</span></label>` +
    `<p class="muted log-date-note">${dateNote()}</p>` +
    typeSection() +
    // 株の手入れとその他は、中身を作業の種類のすぐ下に出す。ほかの種類の仕様は対象の下
    (WORK_ITEMS[draft.work_type] ? specSection() : "") +
    targetSection(choices, area) +
    (WORK_ITEMS[draft.work_type] ? "" : specSection()) +
    inputSection(items) +
    linkSection(items) +
    `<label>メモ<textarea data-f="note" rows="2">${escapeHtml(draft.note)}</textarea></label>` +
    `<p class="error" id="logError" role="alert"></p>` +
    `</div>` +
    `<div class="log-foot">${draft.id ? `<button type="button" class="text-btn danger" data-act="delete">${savedLinked() ? "この実績を削除して計画に戻す" : "この実績を削除"}</button>` : ""}` +
    `${draft.planWorks.length ? '<button type="button" class="text-btn danger" data-act="deletePlan">この計画を消す</button>' : ""}` +
    `${!draft.id && draft.cancellable.length ? '<button type="button" class="text-btn danger" data-act="cancelWork">この作業を取りやめる</button>' : ""}` +
    `${footButtons()}</div>`
  );
  // 品目の一部の畝だけを選んでいるときは、品目のチェックを「一部」の表示にする
  dialog.querySelectorAll('[data-act="group"]').forEach((box) => {
    const group = choices.crops.find((item) => item.key === box.dataset.key);
    const count = group.items.filter((item) => draft.plantings.has(item.planting_id)).length;
    box.checked = count === group.items.length;
    box.indeterminate = count > 0 && count < group.items.length;
  });
}

function dialogTitle() {
  if (draft.switchable) {
    return "作業を入力する";
  }
  if (draft.kind === "plan") {
    return draft.planWorks.length ? "計画を直す" : "計画を入力する";
  }
  return draft.id ? "実績を直す" : "実績を入力する";
}

function dateNote() {
  const span = draft.end_date ? `${formatDay(draft.date)}〜${formatDay(draft.end_date)}（${diffDays(draft.date, draft.end_date) + 1} 日）` : "";
  if (draft.kind === "plan") {
    return span ? `${span}の計画です。` : "1 日の計画です。何日かかるときは、終える予定の日を入れます。";
  }
  if (draft.preset.finish && draft.finishes) {
    return `${span ? `${span}の` : "1 日の"}作業中の実績です。終えた日を確かめて保存すると、計画の作業を完了にします。`;
  }
  return span
    ? `${span}の作業として、1 件の実績にします。作業の途中なら、ここまで進んだ日を入れておき、終わったら直します。`
    : "1 日の作業です。何日かかかったときは、終えた日を入れます。";
}

// 計画を直すとき: 一緒に入力した計画が複数あれば、この畝だけ直すか、全部を直すかを選ぶ
function planScopeSection() {
  if (draft.planWorks.length < 2) {
    return "";
  }
  return (
    `<div class="log-section"><p class="muted">一緒に入力した計画が ${draft.planWorks.length} か所あります。</p>` +
    `<label class="check"><input type="checkbox" data-f="onlyThis"${draft.onlyThis ? " checked" : ""} />${escapeHtml(targetForWork(draft.planWork, draft.date).label)}の計画だけを直す（消す）</label></div>`
  );
}

function typeSection() {
  // 計画で入れられるのは管理作業だけ（工程作業の計画は「工程の計画」のタブで入れる）
  const usable = draft.kind === "plan" ? allTypes().filter((type) => isManagement(type.code)) : allTypes();
  const quick = QUICK_TYPES.filter((code) => usable.some((type) => type.code === code));
  const others = usable.filter((type) => !quick.includes(type.code));
  const buttons = quick
    .map(
      (code) =>
        `<button type="button" class="chip-btn log-type${draft.work_type === code ? " is-on" : ""}" data-act="type" data-code="${code}" aria-pressed="${draft.work_type === code}">` +
        `${escapeHtml(typeLabel(code))}</button>`
    )
    .join("");
  const select =
    `<select data-f="typeOther" aria-label="ほかの作業の種類"><option value="">ほか…</option>` +
    others.map((type) => `<option value="${type.code}"${draft.work_type === type.code ? " selected" : ""}>${escapeHtml(type.label)}</option>`).join("") +
    `</select>`;
  return `<div class="log-section"><h3>作業の種類</h3><div class="log-types">${buttons}${others.length ? select : ""}</div></div>`;
}

function targetSection(choices, area) {
  const modes =
    `<div class="log-modes seg" role="group" aria-label="対象の選び方">` +
    `<button type="button" class="chip-btn${draft.mode === "crops" ? " is-on" : ""}" data-act="mode" data-mode="crops">品目で選ぶ</button>` +
    `<button type="button" class="chip-btn${draft.mode === "blocks" ? " is-on" : ""}" data-act="mode" data-mode="blocks">区画で選ぶ</button></div>`;
  let list;
  if (draft.mode === "blocks") {
    list = choices.blocks.length
      ? choices.blocks
          .map(
            (item) =>
              `<label class="check log-row"><input type="checkbox" data-act="block" data-id="${item.block_id}"${draft.blocks.has(item.block_id) ? " checked" : ""} />` +
              `<strong>${escapeHtml(item.label)}</strong><span class="muted">${fmt(item.area_m2)} ㎡</span></label>`
          )
          .join("")
      : '<p class="muted">この日にある区画はありません。</p>';
  } else {
    const now = choices.crops.filter((group) => group.when === "now");
    list =
      (now.length ? cropGroupsHtml(now) : '<p class="muted">この日に作付のある畝はありません。区画の作業なら「区画で選ぶ」に切り替えてください。</p>') +
      outsideHtml(choices.crops.filter((group) => group.when !== "now")) +
      // 一覧に出るのは作付のある品目だけ。タブを替えられるとき（新しく入れるとき）だけ、作付を足す場所を書く
      (draft.switchable ? '<p class="muted">ここにない品目は、先に「工程の計画」のタブで作付を足すと選べます。</p>' : "");
  }
  const orphans = draft.orphans.length
    ? `<p class="muted">この日の一覧にない対象（そのまま残します）: ${draft.orphans
        .map((target, i) => `${escapeHtml(target.label)} <button type="button" class="text-btn danger" data-act="orphan" data-i="${i}">外す</button>`)
        .join("、")}</p>`
    : "";
  return (
    `<div class="log-section"><div class="log-section-head"><h3>対象</h3>${modes}</div>${list}${orphans}${draft.mode === "blocks" ? "" : startNotes(choices)}` +
    `<p class="muted">${draft.mode === "blocks" ? "選んだ区画の面積" : "選んだ畝の面積（畝＋通路）"}: ${fmt(area)} ㎡</p></div>`
  );
}

// 品目のまとまりごとに、品目のチェックと畝のチップを並べる
function cropGroupsHtml(groups) {
  return groups
    .map((group) => {
      const count = group.items.filter((item) => draft.plantings.has(item.planting_id)).length;
      const chips = group.items
        .map(
          (item) =>
            `<button type="button" class="log-chip${draft.plantings.has(item.planting_id) ? " is-on" : ""}" data-act="bed" data-id="${item.planting_id}" data-bed="${item.bed_id}" aria-pressed="${draft.plantings.has(item.planting_id)}">` +
            `${escapeHtml(item.label.replace(` ${item.crop_name}`, ""))}</button>`
        )
        .join("");
      return (
        `<div class="log-group"><label class="check log-row"><input type="checkbox" data-act="group" data-key="${escapeHtml(group.key)}" />` +
        `<strong>${escapeHtml(group.name)}${group.mulch ? "（マルチ）" : ""}</strong><span class="muted">${count} / ${group.items.length} 本</span></label>` +
        `<div class="log-chips">${chips}</div></div>`
      );
    })
    .join("");
}

// 畝にいない作付（これから畝に入る作付、収穫を終えて畝を出た作付）。作業の種類を選んだときだけ出る（logs.js の targetChoices）。
// 選んでいる作付があれば、閉じない
function outsideHtml(groups) {
  if (!groups.length) {
    return "";
  }
  const picked = groups.some((group) => group.items.some((item) => draft.plantings.has(item.planting_id)));
  const open = draft.outside || picked;
  const section = (when, title) => {
    const list = groups.filter((group) => group.when === when);
    return list.length ? `<h4 class="log-outside-head">${title}</h4>${cropGroupsHtml(list)}` : "";
  };
  return (
    `<button type="button" class="text-btn log-outside" data-act="outside" aria-expanded="${open}"${picked ? " disabled" : ""}>` +
    `${open ? "▾" : "▸"} 畝にいない作付（${isManagement(draft.work_type) ? "これから畝に入る、畝を出たあと" : "これから畝に入る"}）</button>` +
    (open ? section("next", "これから畝に入る作付") + section("past", `畝を出た作付（出てから ${AFTER_BED_DAYS} 日まで）`) : "")
  );
}

function specSection() {
  const fields = SPEC_FIELDS[draft.work_type] || [];
  const choices = WORK_ITEMS[draft.work_type];
  // 株の手入れとその他の中身（複数選べる）。その他の「その他」は、何をしたかを文字で入れる
  const chosen = draft.spec.items || [];
  const items = choices
    ? `<div class="log-items">${choices
        .map((item) => `<button type="button" class="chip-btn${chosen.includes(item) ? " is-on" : ""}" data-act="item" data-item="${escapeHtml(item)}" aria-pressed="${chosen.includes(item)}">${escapeHtml(item)}</button>`)
        .join("")}</div>` +
      (draft.work_type === "other" && chosen.includes("その他")
        ? `<label>何をしたか（例: 支柱の撤去）<input type="text" data-spec="other" value="${escapeHtml(draft.spec.other || "")}" /></label>`
        : "")
    : "";
  if (!fields.length && !items) {
    return "";
  }
  const inputs = fields
    .map(([key, label, kind]) => {
      const value = draft.spec[key];
      if (kind === "check") {
        return `<label class="check"><input type="checkbox" data-spec="${key}"${value ? " checked" : ""} />${label}</label>`;
      }
      const type = kind === "text" ? "text" : "number";
      // 正負の整数の欄は、マイナスを打てるように inputmode を付けない（スマホの数字だけのキーボードには − がない）
      const attrs = kind === "signed" ? ' step="1"' : type === "number" ? ' step="any" min="0" inputmode="decimal"' : "";
      return `<label>${label}<input type="${type}" data-spec="${key}" value="${escapeHtml(value ?? "")}"${attrs} /></label>`;
    })
    .join("");
  return `<div class="log-section"><h3>${choices ? "中身" : draft.kind === "plan" ? "予定の仕様" : "実際の仕様"}</h3>${items}${inputs ? `<div class="form-grid">${inputs}</div>` : ""}${harvestBedsHtml()}</div>`;
}

// 収穫の実績で、畝を 2 本以上選んだとき: 畝ごとに量った収穫量を入れる欄。入れていない畝には、残りを面積の比で分ける
const harvestByBeds = () => draft.work_type === "harvest" && draft.kind === "actual" && draft.mode !== "blocks";

// 選んでいる畝ごとの量（入れた量と、分けた量）。revenue.js の splitHarvest で、畝の ID を作付の代わりにして求める
function harvestSplit(items = pickedItems()) {
  const parts = splitHarvest({
    spec: { harvest_kg: num(draft.spec.harvest_kg) },
    targets: items.map((item) => ({ planting_id: item.bed_id, area_m2: item.area_m2, harvest_kg: draft.harvest[item.bed_id] ?? null })),
  });
  return new Map(parts.map((part) => [part.planting_id, part]));
}

// 畝ごとの量の合計と、それが収穫量を超えていないか。超えていれば error に知らせる文
function harvestBedsCheck(items = pickedItems()) {
  const entered = items.map((item) => num(draft.harvest[item.bed_id])).filter((value) => value !== null);
  const sum = entered.reduce((total, value) => total + value, 0);
  const total = num(draft.spec.harvest_kg);
  if (!entered.length) {
    return { sum, error: "", note: "" };
  }
  if (total !== null && sum > total + 1e-9) {
    return { sum, error: `畝ごとの量の合計（${fmt(sum, 2)} kg）が、収穫量（${fmt(total, 2)} kg）を超えています。`, note: "" };
  }
  return { sum, error: "", note: total === null ? `収穫量は、畝ごとの量の合計 ${fmt(sum, 2)} kg として保存します。` : "" };
}

const harvestHint = (part) => (part && !part.measured && num(draft.spec.harvest_kg) !== null ? `分けた量 ${fmt(part.kg, 2)} kg` : "");

function harvestBedsHtml() {
  if (!harvestByBeds()) {
    return "";
  }
  const items = pickedItems();
  if (items.length < 2) {
    return "";
  }
  const count = items.filter((item) => num(draft.harvest[item.bed_id]) !== null).length;
  const button =
    `<button type="button" class="text-btn" data-act="harvestBeds" aria-expanded="${draft.harvestOpen}">` +
    `${draft.harvestOpen ? "▾" : "▸"} 畝ごとに入れる${count && !draft.harvestOpen ? `（${count} 本に入力あり）` : ""}</button>`;
  if (!draft.harvestOpen) {
    return `<div class="log-harvest">${button}</div>`;
  }
  const split = harvestSplit(items);
  const check = harvestBedsCheck(items);
  const rows = items
    .map(
      (item) =>
        `<label class="inline-field log-harvest-bed">${escapeHtml(item.label)}<span class="muted">${fmt(item.area_m2 ?? null)} ㎡</span>` +
        `<input type="number" step="any" min="0" inputmode="decimal" data-harvest="${escapeHtml(item.bed_id)}" value="${draft.harvest[item.bed_id] ?? ""}" aria-label="${escapeHtml(item.label)}の収穫量（kg）" /> kg` +
        `<span class="muted" data-harvest-hint="${escapeHtml(item.bed_id)}">${harvestHint(split.get(item.bed_id))}</span></label>`
    )
    .join("");
  return (
    `<div class="log-harvest">${button}<p class="muted">量った畝だけ入れます。入れていない畝には、収穫量の残りを、畝＋通路の面積の比で分けます。</p>` +
    `${rows}<p class="muted" id="logHarvestNote">${escapeHtml(check.error || check.note)}</p></div>`
  );
}

// 畝ごとの量の、分けた量と合計の文を、描き直さずに書き換える（打っている欄を作り直さないため）
function updateHarvestHints() {
  if (!harvestByBeds() || !draft.harvestOpen) {
    return;
  }
  const items = pickedItems();
  const split = harvestSplit(items);
  for (const item of items) {
    const hint = dialog.querySelector(`[data-harvest-hint="${CSS.escape(item.bed_id)}"]`);
    if (hint) {
      hint.textContent = harvestHint(split.get(item.bed_id));
    }
  }
  const note = dialog.querySelector("#logHarvestNote");
  if (note) {
    const check = harvestBedsCheck(items);
    note.textContent = check.error || check.note;
  }
}

function inputSection(items) {
  if (!draft.work_type) {
    return "";
  }
  const kind = inputKind(draft.work_type);
  const rows = draft.inputs.map((input, i) => inputRow(input, i)).join("");
  if (kind === "pesticide") {
    return (
      `<div class="log-section"><h3>農薬</h3>${rows}<button type="button" class="text-btn" data-act="addInput">＋ もう 1 剤</button></div>` +
      spraySection(items)
    );
  }
  const title = kind === "fertilizer" ? "肥料" : "資材";
  const add = kind === "fertilizer" ? "＋ 肥料を足す" : "＋ 資材を足す";
  return `<div class="log-section"><h3>${title}</h3>${rows}<button type="button" class="text-btn" data-act="addInput">${add}</button></div>`;
}

function inputRow(input, i) {
  const field = (key, label, value, attrs = "") =>
    `<label>${label}<input data-in="${i}" data-k="${key}" value="${escapeHtml(value ?? "")}" ${attrs} /></label>`;
  const numberAttrs = 'type="number" step="any" min="0" inputmode="decimal"';
  const unitSelect = (units) =>
    `<label>単位<select data-in="${i}" data-k="unit">${units.map((unit) => `<option${input.unit === unit ? " selected" : ""}>${unit}</option>`).join("")}</select></label>`;
  const remove = `<button type="button" class="text-btn danger" data-act="removeInput" data-i="${i}">外す</button>`;
  // 1 穴あたりの量を入れたら、量の欄は、穴の数を掛けて出した値を見せるだけにする
  const byHole = perHole(input) !== null;
  const perHoleField = perHoleUsable(input) ? field("per_hole", `1 穴あたり（${escapeHtml(perHoleUnit(input.unit || ""))}）`, input.per_hole, numberAttrs) : "";
  const amountField = (label) => field("amount", byHole ? `${label}（1 穴あたりから）` : label, input.amount, `${numberAttrs}${byHole ? " disabled" : ""}`);
  const holeHint = perHoleUsable(input) ? `<p class="muted" data-hole="${i}">${escapeHtml(perHoleText(input, byHole ? pickedHoles() : null))}</p>` : "";
  if (input.kind === "pesticide") {
    // 使用基準の使い方（FAMIC の使用方法）を選んだときは、それを使い方として持つ
    const methodList = input.method && !METHODS.includes(input.method) ? [input.method, ...METHODS] : METHODS;
    const methods = methodList.map((method) => `<option${input.method === method ? " selected" : ""}>${escapeHtml(method)}</option>`).join("");
    const withFamic = famic.famicEnabled();
    // 面積あたりの使用量で使う農薬（粒剤など）は、希釈倍率を入れず、使った製品の量だけを入れる
    const dosed = withFamic && famic.areaDosed(input, sprayGroups());
    return (
      `<div class="log-input">` +
      (withFamic ? field("name", "農薬の名前（名前の一部か登録番号で探す）", input.name, 'type="text" autocomplete="off"') + famic.pickerHtml(input, i, sprayGroups()) : "") +
      `<div class="form-grid">` +
      (withFamic ? "" : field("name", "農薬の名前", input.name, 'type="text"')) +
      `<label>使い方<select data-in="${i}" data-k="method">${methods}</select></label>` +
      (dosed ? "" : field("dilution", "希釈倍率（倍）", input.dilution, numberAttrs)) +
      perHoleField +
      amountField(dosed ? "使った製品の量" : "製品の量") +
      unitSelect(["mL", "g", "kg", "L"]) +
      `</div>${holeHint}${dosed ? "" : `<p class="muted" data-hint="${i}"></p>`}${remove}</div>`
    );
  }
  if (input.kind === "fertilizer") {
    const options = state()
      .fertilizers.map((item) => `<option value="${item.id}"${input.fertilizer_id === item.id ? " selected" : ""}>${escapeHtml(item.name)}</option>`)
      .join("");
    return (
      `<div class="log-input"><div class="form-grid">` +
      `<label>肥料<select data-in="${i}" data-k="fertilizer_id"><option value="">（一覧にない肥料）</option>${options}</select></label>` +
      (input.fertilizer_id ? "" : field("name", "肥料の名前", input.name, 'type="text"')) +
      perHoleField +
      amountField("量") +
      unitSelect(["kg", "g", "L"]) +
      `</div>${holeHint}${remove}</div>`
    );
  }
  return (
    `<div class="log-input"><div class="form-grid">` +
    field("name", "資材の名前", input.name, 'type="text"') +
    field("amount", "量", input.amount, numberAttrs) +
    field("unit", "単位", input.unit, 'type="text"') +
    `</div>${remove}</div>`
  );
}

// 防除で散布した液の量。品目のまとまり（区画で選ぶときは区画）ごとに入れる
function spraySection(items) {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item.group)) {
      const name = draft.mode === "blocks" ? item.label : sprayGroupName(item.group);
      groups.set(item.group, { name, area: 0 });
    }
    groups.get(item.group).area += item.area_m2 || 0;
  }
  if (!groups.size) {
    return `<div class="log-section"><h3>散布した液の量</h3><p class="muted">対象を選ぶと、品目ごとに入れられます。</p></div>`;
  }
  const rows = [...groups.entries()]
    .map(
      ([key, group]) =>
        `<label class="inline-field log-spray">${escapeHtml(group.name)}<span class="muted">${fmt(group.area)} ㎡</span>` +
        `<input type="number" step="any" min="0" inputmode="decimal" data-spray="${escapeHtml(key)}" value="${draft.spray[key] ?? ""}" aria-label="${escapeHtml(group.name)}の散布液の量（L）" /> L</label>`
    )
    .join("");
  // 農薬の使用基準（FAMIC）: 品目ごとの基準と基準散布量、希釈倍率をどの品目に合わせたか、指摘
  let standards = "";
  if (famic.famicEnabled()) {
    const list = sprayGroups();
    const boxes = famic.standardsHtml(draft.inputs, list, sharedData().logs, draft.id);
    const notes = draft.inputs
      .filter((input) => input.kind === "pesticide" && input._dilutionBy)
      .map((input) => `<p class="muted">${famic.nameHtml(input.name, input.reg_no)}の希釈倍率は、いちばん厳しい${escapeHtml(input._dilutionBy)}の基準（${input._dilutionValue} 倍）に合わせました。直せます。</p>`)
      .join("");
    standards =
      (boxes ? `<div class="log-section"><h3>${draft.mode === "blocks" ? "区画" : "品目"}ごとの使用基準</h3>${boxes}${notes}<p class="muted" id="logBaseline"></p>` +
        `<p class="muted"><a href="${famic.NOTICE_URL}" target="_blank" rel="noopener">総使用回数についての注意事項（FAMIC）</a></p></div>` : "");
  }
  // 面積あたりの使用量の農薬（粒剤など）だけなら、散布した液の量は入れない。計画では入れない
  const liquid = draft.kind === "plan"
    ? ""
    : allAreaDosed()
    ? '<div class="log-section"><p class="muted">粒剤など、面積あたりの使用量で使う農薬なので、散布した液の量は入れません。</p></div>'
    : `<div class="log-section"><h3>実際に散布した液の量</h3>${rows}<p class="muted" id="logSprayTotal"></p></div>`;
  return `${standards}${liquid}<ul class="famic-warnings" id="logWarnings" hidden></ul>`;
}

// 登録番号のある農薬がすべて、面積あたりの使用量で使う農薬（粒剤など）か
function allAreaDosed() {
  if (!famic.famicEnabled() || draft.work_type !== "spray") {
    return false;
  }
  const groups = sprayGroups();
  const pesticides = draft.inputs.filter((input) => input.kind === "pesticide" && (input.name || "").trim());
  return pesticides.length > 0 && pesticides.every((input) => famic.areaDosed(input, groups));
}

// 防除の対象の、品目のまとまり（区画で選ぶときは区画）。作物名と使い方を選び、使用基準を照らす単位
function sprayGroups(items = pickedItems()) {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item.group)) {
      const choice = draft.mode === "crops" ? currentChoices().crops.find((group) => group.key === item.group) : null;
      groups.set(item.group, {
        key: item.group,
        name: draft.mode === "blocks" ? item.label : sprayGroupName(item.group),
        cropName: choice?.name || "",
        area: 0,
        plantingIds: [],
      });
    }
    const group = groups.get(item.group);
    group.area += item.area_m2 || 0;
    if (item.planting_id) {
      group.plantingIds.push(item.planting_id);
    }
  }
  // 区画で選んだときは、その日に区画にある畝の作付の使用回数と収穫の開始で照らす（logs.js の blockPlantings。
  // 区画を対象にした記録は、その作付の記録として数える）
  if (draft.mode === "blocks" && draft.date) {
    const plantingsOn = blockPlantings({ ...data, logs: otherLogs() });
    for (const group of groups.values()) {
      group.plantingIds = plantingsOn(group.key, draft.date).map((item) => item.planting.id);
    }
  }
  return [...groups.values()];
}

// 作付ごとの計算に使う記録と作業。区画の作業と区画を対象にした記録も、その日に区画にある作付のものとして入れる（logs.js の withBlockShares）
const sharedData = () => withBlockShares({ ...data, logs: state().logs || [] });

// 作付の収穫が始まる日。収穫の計画の開始日か、収穫の記録のいちばん早い日（早いほう）。
// shared は sharedData() の返り値（区画の収穫の計画と、区画を対象にした収穫の記録も、その作付のものとして見る）
function harvestStartOf(plantingId, shared) {
  const planned = shared.works.filter((work) => work.planting_id === plantingId && work.work_type === "harvest" && !work.cancelled_on && work.plan_start).map((work) => work.plan_start);
  const recorded = shared.logs.filter((log) => log.work_type === "harvest" && (log.targets || []).some((target) => target.planting_id === plantingId)).map((log) => log.date);
  return [...planned, ...recorded].sort()[0] || null;
}

// 選んだ農薬の使用基準を、対象の品目に合わせて読み込み直す（対象を変えたとき）
function refreshUses() {
  if (!famic.famicEnabled() || !draft || editorTab()) {
    return;
  }
  const groups = sprayGroups();
  draft.inputs
    .filter((input) => input.kind === "pesticide" && input.reg_no)
    .forEach((input) => famic.ensureUses(input, groups).catch((error) => showError(`使用基準を読めませんでした: ${error.message}`)));
}

function sprayGroupName(key) {
  const group = currentChoices().crops.find((item) => item.key === key);
  return group ? `${group.name}${group.mulch ? "（マルチ）" : ""}` : key;
}

// 計画とのつながり（実績のときだけ）。つながっている計画と、つなげる候補を、計画の日ごとにまとめて、印で付け外しする
function linkSection(items) {
  const linked = linkedWorks(items);
  const candidates = candidateWorks(items);
  if (!linked.length && !candidates.length) {
    return bedPlanHint(items);
  }
  const groups = new Map();
  for (const work of [...linked, ...candidates]) {
    const key = `${draft.linked.has(work.id)}|${work.plan_start}|${work.plan_end}`;
    if (!groups.has(key)) {
      groups.set(key, { on: draft.linked.has(work.id), start: work.plan_start, end: work.plan_end, works: [] });
    }
    groups.get(key).works.push(work);
  }
  const rows = [...groups.values()]
    .map((group) => {
      // 片方だけの日付は保存できない（schedule.js の dateError）が、古いデータで来ても落ちないように、日付のないものとして出す
      const days = !group.start || !group.end ? "日付のない" : group.start === group.end ? `${formatDay(group.start)}の` : `${formatDay(group.start)}〜${formatDay(group.end)}の`;
      return (
        `<label class="check"><input type="checkbox" data-act="link" data-ids="${group.works.map((work) => work.id).join(",")}"${group.on ? " checked" : ""} />` +
        `${days}${escapeHtml(typeLabel(draft.work_type))}の計画（${group.works.length} か所）の実績にする</label>`
      );
    })
    .join("");
  const note = candidates.length && !linked.length ? `<p class="muted">この対象には、${escapeHtml(typeLabel(draft.work_type))}の計画があります。計画の実績にするときだけ、印を付けてください。</p>` : "";
  return (
    `<div class="log-section log-link"><h3>計画とのつながり</h3>${note}${rows}` +
    (linked.length ? `<label class="check"><input type="checkbox" data-f="finishes"${draft.finishes ? " checked" : ""} />この日で終わり（計画の作業を完了にする）</label>` : "") +
    "</div>"
  );
}

// 区画で選んでいて、区画そのものには選んだ種類のまだ終わっていない計画がなく、その日に区画にある畝の作付にはあるときの作付。
// 区画の記録は作付の計画の実績にならない（ownsWork）ので、畝で選べばつなげられることを書き添える（detour-test の g3。2026-12-18）
function bedPlanPlantings(items) {
  if (draft.mode !== "blocks" || !draft.work_type || draft.kind !== "actual" || !draft.date) {
    return [];
  }
  const actuals = otherActuals();
  const plantingsOn = blockPlantings({ ...data, logs: otherLogs() });
  return items
    .flatMap((item) => plantingsOn(item.block_id, draft.date).map((share) => share.planting))
    .filter((planting) =>
      data.works.some((work) => work.planting_id === planting.id && work.work_type === draft.work_type && !work.cancelled_on && !actuals.get(work.id)?.end)
    );
}

// 書き添えは区画で保存することを止めない。ボタンは「品目で選ぶ」に切り替える
function bedPlanHint(items) {
  const plantings = bedPlanPlantings(items);
  if (!plantings.length) {
    return "";
  }
  const names = [...new Set(plantings.map((planting) => planting.crop_name || "品目なし"))];
  const shown = names.length > 3 ? `${names.slice(0, 3).join("、")}ほか ${names.length - 3} 品目` : names.join("、");
  return (
    `<div class="log-section log-link"><h3>計画とのつながり</h3>` +
    `<p class="muted">区画の記録は、畝の作付の計画の実績にはなりません。畝で選ぶと、${escapeHtml(shown)}の${escapeHtml(typeLabel(draft.work_type))}の計画の実績にできます。</p>` +
    `<button type="button" class="chip-btn" data-act="bedPlans">畝で選ぶ</button></div>`
  );
}

// 液の量の合計と、希釈倍率から計算した製品の量を、描き直さずに書き換える
function updateTotals() {
  if (!dialog || !draft || editorTab()) {
    return;
  }
  // 1 穴あたりの量から出した量は、欄と文を、描き直さずに入れ替える（打っている欄を作り直さないため）
  const holes = applyPerHole();
  draft.inputs.forEach((input, i) => {
    const hint = dialog.querySelector(`[data-hole="${i}"]`);
    if (hint) {
      hint.textContent = perHoleText(input, holes);
    }
    const amount = dialog.querySelector(`[data-in="${i}"][data-k="amount"]`);
    if (amount && perHole(input) !== null) {
      amount.value = input.amount ?? "";
    }
  });
  const keys = new Set(pickedItems().map((item) => item.group));
  const total = [...keys].reduce((sum, key) => sum + (num(draft.spray[key]) || 0), 0);
  const totalBox = dialog.querySelector("#logSprayTotal");
  if (totalBox) {
    totalBox.textContent = total > 0 ? `合計 ${fmt(total, 2)} L` : "";
  }
  draft.inputs.forEach((input, i) => {
    const hint = dialog.querySelector(`[data-hint="${i}"]`);
    if (hint) {
      const amount = productAmount(total, num(input.dilution));
      hint.textContent = amount === null ? "" : `液 ${fmt(total, 2)} L と希釈倍率から: 製品 ${fmt(amount, 1)} ${input.unit || "mL"}`;
    }
  });
  if (!famic.famicEnabled() || draft.work_type !== "spray") {
    return;
  }
  const groups = sprayGroups();
  // 基準散布量の合計と、そこから計算した製品の量（散布する前に、作る液の量を決めるため）
  const baseline = famic.baselineLiters(draft.inputs, groups);
  const usage = famic.baselineUsage(draft.inputs, groups);
  const baselineBox = dialog.querySelector("#logBaseline");
  if (baselineBox && usage) {
    const span = usage.min === usage.max ? formatAmount(usage.max, usage.unit) : `${formatAmount(usage.min, usage.unit)}〜${formatAmount(usage.max, usage.unit)}`;
    baselineBox.textContent = `選んだ畝の面積の基準使用量の合計 ${span}`;
  } else if (baselineBox) {
    const first = draft.inputs.find((input) => input.kind === "pesticide" && num(input.dilution));
    const low = baseline && first ? productAmount(baseline.low, num(first.dilution)) : null;
    const high = baseline && first ? productAmount(baseline.high, num(first.dilution)) : null;
    draw(
      baselineBox,
      baseline
        ? `基準散布量の合計 ${fmt(baseline.low, 1)}〜${fmt(baseline.high, 1)} L${low !== null ? ` → ${first.name ? famic.nameHtml(first.name, first.reg_no) : "製品"} ${fmt(low, 1)}〜${fmt(high, 1)} ${escapeHtml(first.unit || "mL")}` : ""}`
        : ""
    );
  }
  const shared = sharedData();
  const list = famic.warnings({
    inputs: draft.inputs.map((input) => ({ ...input, dilution: num(input.dilution) })),
    groups,
    date: draft.date,
    sprayOf: (key) => num(draft.spray[key]),
    logs: shared.logs,
    excludeLogId: draft.id,
    harvestStartOf: (id) => harvestStartOf(id, shared),
  });
  const box = dialog.querySelector("#logWarnings");
  if (box) {
    box.hidden = !list.length;
    draw(box, list.map((html) => `<li>${html}</li>`).join(""));
  }
}

function setType(code) {
  if (code === draft.work_type) {
    return;
  }
  const kindChanged = !draft.work_type || inputKind(code) !== inputKind(draft.work_type);
  draft.work_type = code;
  draft.spec = {};
  if (kindChanged) {
    draft.inputs = defaultInputs(code);
  }
  // 区画に付ける作業（ロータリーなど）は、区画で選ぶ
  if (typeScope(code) === "block") {
    draft.mode = "blocks";
  }
  // 管理作業から工程作業に替えると、畝を出た作付は一覧から消えるので、選びからも外す
  fitChoices();
  renderDialog();
  updateTotals();
}

// 希釈倍率が空か、前に基準に合わせた値なら、選んだ作物名のうち、いちばん厳しい基準に合わせる
function applySuggestedDilution(input) {
  const suggested = famic.suggestedDilution(input, sprayGroups());
  if (suggested && (num(input.dilution) === null || input._dilutionBy)) {
    Object.assign(input, { dilution: suggested.value, _dilutionBy: suggested.by, _dilutionValue: suggested.value });
  }
}

function onClick(event) {
  // 「工程の計画」のタブの中の操作は、process-editor.js が受ける
  if (draft?.kind === "process" && processClick(event, renderDialog)) {
    return;
  }
  // 「収量と単価」のタブの中の操作は、forecast-editor.js が受ける
  if (draft?.kind === "forecast" && forecastClick(event, renderDialog)) {
    return;
  }
  const button = event.target.closest("[data-act]");
  if (!button || button.tagName === "INPUT") {
    return;
  }
  const act = button.dataset.act;
  if (act === "close") {
    requestClose();
  } else if (act === "save" && draft.kind === "process") {
    saveProcessDraft();
  } else if (act === "harvestBeds") {
    draft.harvestOpen = !draft.harvestOpen;
    renderDialog();
  } else if (act === "today") {
    setDate(localToday());
  } else if (act === "todayEnd") {
    draft.end_date = localToday() > draft.date ? localToday() : "";
    renderDialog();
  } else if (act === "oneDay") {
    draft.end_date = "";
    renderDialog();
  } else if (act === "type") {
    setType(button.dataset.code);
  } else if (act === "kind") {
    switchKind(button.dataset.kind);
  } else if (act === "item") {
    const items = new Set(draft.spec.items || []);
    items.has(button.dataset.item) ? items.delete(button.dataset.item) : items.add(button.dataset.item);
    draft.spec.items = (WORK_ITEMS[draft.work_type] || []).filter((item) => items.has(item));
    renderDialog();
  } else if (act === "deletePlan") {
    deletePlan();
  } else if (act === "bedPlans") {
    // 品目で選ぶに切り替える。計画のある作付が 1 つなら、その畝を選んでおく。2 つ以上なら選ばない
    // （どの畝で行ったかは本人が選ぶ。全部を選ぶと、行っていない畝にも記録が付く）
    const plantings = new Set(bedPlanPlantings(pickedItems()).map((planting) => planting.id));
    if (plantings.size === 1) {
      draft.plantings.add([...plantings][0]);
    }
    draft.mode = "crops";
    renderDialog();
    updateTotals();
    refreshUses();
  } else if (act === "mode") {
    draft.mode = button.dataset.mode;
    renderDialog();
    updateTotals();
    refreshUses();
  } else if (act === "outside") {
    draft.outside = !draft.outside;
    renderDialog();
  } else if (act === "bed") {
    const id = button.dataset.id;
    draft.plantings.has(id) ? draft.plantings.delete(id) : draft.plantings.add(id);
    renderDialog();
    updateTotals();
    refreshUses();
  } else if (act === "famic-pick") {
    const i = Number(button.closest(".log-input").querySelector("[data-results]").dataset.results);
    famic.pick(draft.inputs[i], button.dataset.reg, sprayGroups()).catch((error) => showError(`使用基準を読めませんでした: ${error.message}`));
  } else if (act === "famic-crop") {
    const input = draft.inputs[Number(button.dataset.i)];
    famic.chooseCrop(input, button.dataset.g, button.dataset.crop, sprayGroups());
    applySuggestedDilution(input);
    renderDialog();
    updateTotals();
  } else if (act === "famic-crop-reset") {
    famic.resetCrop(draft.inputs[Number(button.dataset.i)], button.dataset.g);
    renderDialog();
    updateTotals();
  } else if (act === "famic-unpick") {
    famic.unpick(draft.inputs[Number(button.dataset.i)]);
    renderDialog();
    updateTotals();
  } else if (act === "orphan") {
    draft.orphans.splice(Number(button.dataset.i), 1);
    renderDialog();
  } else if (act === "addInput") {
    draft.inputs.push(blankInput(inputKind(draft.work_type)));
    renderDialog();
    updateTotals();
    // 足した行は下に出るので、そこまで送って、最初の欄に入れるようにする
    const row = [...dialog.querySelectorAll(".log-input")].at(-1);
    row?.scrollIntoView({ block: "nearest" });
    row?.querySelector("input, select")?.focus({ preventScroll: true });
  } else if (act === "removeInput") {
    draft.inputs.splice(Number(button.dataset.i), 1);
    renderDialog();
    updateTotals();
  } else if (act === "save") {
    save();
  } else if (act === "delete") {
    remove();
  } else if (act === "cancelWork") {
    cancelFromDialog();
  }
}

// 「修正」から開いた計画の作業を取りやめる。記録は作らず、計画の作業に取りやめの日と理由（メモ欄）を付ける
async function cancelFromDialog() {
  const ids = draft.cancellable;
  const works = data.works.filter((work) => ids.includes(work.id));
  const ok = await confirmAction({
    message: "この作業を取りやめます。実績は作らず、計画の作業に取りやめの印を付けます。メモ欄の文は、取りやめの理由として残ります。作付の詳細から元に戻せます。",
    name: `${typeLabel(works[0]?.work_type)}（${works.length} 件）`,
    action: "取りやめる",
  });
  if (!ok || !draft) {
    return;
  }
  try {
    await setCancelled(works, localToday(), draft.note.trim());
    dialog.close();
  } catch (error) {
    showError(`取りやめにできませんでした: ${error.message}`);
  }
}

// 計画の作業の取りやめを付け外しする。date が null なら元に戻す。
// 開いているプランの作業なら、画面の中の行も同じに直す（元に戻すの履歴に乗る）
async function setCancelled(works, date, note = "") {
  const rows = works.map((work) => ({ ...work, cancelled_on: date, cancel_note: date ? note : "" }));
  await state().store.upsert("works", rows);
  for (const row of rows) {
    const live = state().works.find((work) => work.id === row.id);
    if (live) {
      Object.assign(live, { cancelled_on: row.cancelled_on, cancel_note: row.cancel_note });
    }
    const loaded = data?.works.find((work) => work.id === row.id);
    if (loaded && loaded !== live) {
      Object.assign(loaded, { cancelled_on: row.cancelled_on, cancel_note: row.cancel_note });
    }
  }
  const plan = activePlan();
  const label = typeLabel(works[0].work_type);
  record({
    kind: date ? "work.cancel" : "work.uncancel",
    target: ["work", works[0].id],
    plan,
    text: date ? `作業「${label}」${works.length} 件を取りやめ${note ? `（${note}）` : ""}` : `作業「${label}」${works.length} 件の取りやめを元に戻した`,
  });
  ctx.setStatus(date ? "作業を取りやめにしました" : "取りやめを元に戻しました");
  ctx.onLogsChanged?.();
}

// 取りやめた計画の作業を、元に戻す（作付の詳細から呼ぶ）
export async function uncancelWork(work) {
  if (!(await loadData())) {
    return;
  }
  const ok = await confirmAction({
    message: `この作業の取りやめを元に戻します。${work.cancel_note ? `取りやめの理由: ${work.cancel_note}` : ""}`,
    name: typeLabel(work.work_type),
    action: "元に戻す",
  });
  if (ok) {
    try {
      await setCancelled([data.works.find((item) => item.id === work.id) || work], null);
    } catch (error) {
      notify(`元に戻せませんでした: ${error.message}`);
    }
  }
}

// 作業をした日を変える。その日にない作付や区画は、選びから外れる（fitChoices）
function setDate(date) {
  draft.date = date;
  if (draft.end_date && draft.end_date <= date) {
    draft.end_date = "";
  }
  fitChoices();
  renderDialog();
  updateTotals();
}

// 日付か作業の種類を変えたあと、選んだ作付と区画を、いまの対象の一覧に合わせる。一覧にない作付や区画は、選びから外れる。
// 一覧にない対象になっていた作付や区画も、いまの一覧にあれば、選んだ作付（区画）に戻す
function fitChoices() {
  const choices = currentChoices();
  const plantings = new Set(choices.crops.flatMap((group) => group.items.map((item) => item.planting_id)));
  const blocks = new Set(choices.blocks.map((item) => item.block_id));
  draft.plantings = new Set([...draft.plantings].filter((id) => plantings.has(id)));
  draft.blocks = new Set([...draft.blocks].filter((id) => blocks.has(id)));
  draft.orphans = draft.orphans.filter((target) => {
    if (target.planting_id && plantings.has(target.planting_id)) {
      draft.plantings.add(target.planting_id);
      return false;
    }
    if (isBlockTarget(target) && blocks.has(target.block_id)) {
      draft.blocks.add(target.block_id);
      return false;
    }
    return true;
  });
}

function onChange(event) {
  if (draft?.kind === "process") {
    processChange(event, renderDialog);
    return;
  }
  if (draft?.kind === "forecast") {
    forecastChange(event, renderDialog);
    return;
  }
  const el = event.target;
  if (el.dataset.f === "date") {
    if (el.value) {
      setDate(el.value);
    }
  } else if (el.dataset.act === "link") {
    el.dataset.ids.split(",").forEach((id) => (el.checked ? draft.linked.add(id) : draft.linked.delete(id)));
    if (el.checked) {
      draft.finishes = true;
    }
    renderDialog();
  } else if (el.dataset.f === "onlyThis") {
    draft.onlyThis = el.checked;
    // この畝だけを直すときは、対象をその畝に戻す
    if (el.checked) {
      const target = targetForWork(draft.planWork, draft.date);
      draft.plantings = new Set(target.planting_id ? [target.planting_id] : []);
      draft.blocks = new Set(!target.planting_id && target.block_id ? [target.block_id] : []);
    }
    renderDialog();
  } else if (el.dataset.f === "end_date") {
    draft.end_date = el.value && el.value > draft.date ? el.value : "";
    renderDialog();
  } else if (el.dataset.f === "typeOther") {
    if (el.value) {
      setType(el.value);
    }
  } else if (el.dataset.f === "finishes") {
    draft.finishes = el.checked;
  } else if (el.dataset.act === "group") {
    const group = currentChoices().crops.find((item) => item.key === el.dataset.key);
    group.items.forEach((item) => (el.checked ? draft.plantings.add(item.planting_id) : draft.plantings.delete(item.planting_id)));
    renderDialog();
    updateTotals();
    refreshUses();
  } else if (el.dataset.act === "block") {
    el.checked ? draft.blocks.add(el.dataset.id) : draft.blocks.delete(el.dataset.id);
    renderDialog();
    updateTotals();
  } else if (el.dataset.spec && el.type === "checkbox") {
    draft.spec[el.dataset.spec] = el.checked;
  } else if (el.dataset.in !== undefined && el.dataset.k === "use_key") {
    // まとまりの使い方・適用病害虫を選んだ: 使い方を使用基準のものにし、希釈倍率をいちばん厳しい基準に合わせる
    const input = draft.inputs[Number(el.dataset.in)];
    famic.chooseUse(input, el.dataset.g, el.value, sprayGroups());
    applySuggestedDilution(input);
    renderDialog();
    updateTotals();
  } else if (el.dataset.in !== undefined && el.dataset.k === "per_hole") {
    // 1 穴あたりの量を入れた、または消した: 量の欄を、計算の欄と入れる欄で切り替える
    renderDialog();
    updateTotals();
  } else if (el.dataset.in !== undefined && el.tagName === "SELECT") {
    const input = draft.inputs[Number(el.dataset.in)];
    input[el.dataset.k] = el.value || null;
    // 一覧の肥料を選んだら、名前の欄は要らない。単位を変えたら、1 穴あたりの欄の見出しの単位も変える
    if (el.dataset.k === "fertilizer_id" || (el.dataset.k === "unit" && perHoleUsable(input))) {
      renderDialog();
    }
    updateTotals();
  }
}

function onInput(event) {
  if (draft?.kind === "process") {
    return;
  }
  if (draft?.kind === "forecast") {
    forecastInput(event);
    return;
  }
  const el = event.target;
  if (el.dataset.famicFilter !== undefined) {
    // 作物名の絞り込み: 一覧だけを描き直す（入れている文字を消さないため）
    const i = Number(el.dataset.famicFilter);
    const input = draft.inputs[i];
    input._filters[el.dataset.g] = el.value;
    const group = sprayGroups().find((item) => item.key === el.dataset.g);
    const list = el.closest(".famic-choice")?.querySelector(".famic-crop-list");
    if (group && list) {
      draw(list, famic.cropListHtml(input, i, group));
    }
    return;
  }
  if (el.dataset.f === "note") {
    draft.note = el.value;
  } else if (el.dataset.spec && el.type !== "checkbox") {
    draft.spec[el.dataset.spec] = el.value;
    if (el.dataset.spec === "harvest_kg") {
      updateHarvestHints();
    }
  } else if (el.dataset.in !== undefined && el.tagName === "INPUT") {
    const input = draft.inputs[Number(el.dataset.in)];
    input[el.dataset.k] = el.type === "number" ? num(el.value) : el.value;
    if (el.dataset.k === "dilution") {
      input._dilutionBy = null; // 手で直した倍率は、品目の基準に合わせ直さない
    }
    // 農薬の名前を打つと、農薬登録情報から探す。選んだ農薬の名前を書き換えたら、選び直しにする
    if (el.dataset.k === "name" && input.kind === "pesticide" && famic.famicEnabled()) {
      if (input.reg_no && input._product && el.value !== input._product.name) {
        famic.unpick(input);
      }
      famic.search(input, el.value, el.closest(".log-input").querySelector("[data-results]"));
    }
    updateTotals();
  } else if (el.dataset.spray !== undefined) {
    draft.spray[el.dataset.spray] = num(el.value);
    updateTotals();
  } else if (el.dataset.harvest !== undefined) {
    draft.harvest[el.dataset.harvest] = num(el.value);
    updateHarvestHints();
  }
}

// 「工程の計画」のタブの書きかけを保存して、窓を閉じる。保存の返事は待たずに閉じる。
// 待つあいだは日程の書き換えとこの窓の保存を止め、失敗したら知らせて DB の内容に戻す（書きかけは残らない。docs/decisions.md）
function saveProcessDraft() {
  // 保存できない日付の作業があれば、保存しない（窓は閉じず、作業のカードに理由が出ている）
  const invalid = processDateErrors();
  if (invalid) {
    showError(`保存できない日付の作業が ${invalid} 件あります。作業の ⚠ を見て、日付を直してください。`);
    return Promise.resolve();
  }
  const saving = saveProcess();
  dialog.close();
  return saving;
}

// 入力の窓の中に誤りを出す。窓が閉じていれば（中身は空になっている）、お知らせの窓で出す（#19）
function showError(text) {
  const box = dialog?.open ? dialog.querySelector("#logError") : null;
  if (box) {
    box.textContent = text;
  } else {
    notify(text);
  }
}

// 窓の内容から、保存する記録・対象・資材を作る
function buildLog() {
  const items = pickedItems();
  const kind = inputKind(draft.work_type);
  const groupItems = new Map();
  items.forEach((item) => groupItems.set(item.group, [...(groupItems.get(item.group) || []), item]));
  const sprayOf = new Map();
  if (kind === "pesticide") {
    for (const [key, members] of groupItems) {
      splitByArea(members, num(draft.spray[key])).forEach((liters, i) => sprayOf.set(members[i], liters));
    }
  }
  const targets = [
    ...items.map((item) => {
      const work = draft.kind === "actual" ? data.works.find((row) => draft.linked.has(row.id) && row.work_type === draft.work_type && ownsWork(item, row)) : null;
      return {
        planting_id: item.planting_id || null,
        bed_id: item.bed_id || null,
        block_id: item.block_id || null,
        work_id: work?.id || null,
        label: item.label,
        crop_name: item.crop_name || "",
        area_m2: round(item.area_m2 ?? null, 2),
        spray_l: round(sprayOf.get(item) ?? null, 3),
        harvest_kg: harvestByBeds() ? round(num(draft.harvest[item.bed_id]), 3) : null,
      };
    }),
    ...draft.orphans,
  ];
  const spec = {};
  for (const [key, , type] of SPEC_FIELDS[draft.work_type] || []) {
    const value = draft.spec[key];
    if (type === "check") {
      if (value) {
        spec[key] = true;
      }
    } else if (type === "text") {
      if (String(value ?? "").trim()) {
        spec[key] = String(value).trim();
      }
    } else if (num(value) !== null) {
      // 正負の整数の欄は、整数に丸める
      spec[key] = type === "signed" ? Math.round(num(value)) : num(value);
    }
  }
  // 畝ごとの収穫量だけを入れたときは、その合計を記録の収穫量にする
  if (harvestByBeds() && spec.harvest_kg === undefined) {
    const sum = harvestBedsCheck(items).sum;
    if (sum > 0) {
      spec.harvest_kg = round(sum, 3);
    }
  }
  // 株の手入れとその他の中身。その他の「その他」は、何をしたかの文字も
  if (WORK_ITEMS[draft.work_type] && draft.spec.items?.length) {
    spec.items = draft.spec.items.filter((item) => WORK_ITEMS[draft.work_type].includes(item));
    if (spec.items.includes("その他") && String(draft.spec.other || "").trim()) {
      spec.other = String(draft.spec.other).trim();
    }
  }
  const groups = kind === "pesticide" && famic.famicEnabled() ? sprayGroups(items) : [];
  // 粒剤などは、希釈倍率と散布した液の量を持たない
  const dosed = (input) => famic.famicEnabled() && famic.areaDosed(input, groups);
  if (kind === "pesticide" && allAreaDosed()) {
    targets.forEach((target) => {
      target.spray_l = null;
    });
  }
  applyPerHole();
  const inputs = draft.inputs
    .filter((input) => (input.name || "").trim() || input.fertilizer_id || input.amount !== null || input.dilution !== null || perHole(input) !== null)
    .map((input, seq) => {
      const fertilizer = state().fertilizers.find((item) => item.id === input.fertilizer_id);
      return {
        seq,
        kind: input.kind,
        reg_no: input.reg_no || null,
        // 記録した時点の使用基準を写して残す（あとで登録が変わったり失効したりしても、そのときの基準で読める）
        standard: input.kind === "pesticide" && input.reg_no && famic.famicEnabled() ? famic.snapshot(input, groups) : input.standard || null,
        fertilizer_id: fertilizer?.id || null,
        name: fertilizer ? fertilizer.name : (input.name || "").trim(),
        method: input.method || "",
        dilution: dosed(input) ? null : num(input.dilution),
        amount: num(input.amount),
        unit: input.unit || "",
        per_hole: perHole(input),
      };
    });
  const linked = targets.some((target) => target.work_id);
  return {
    log: {
      ...(draft.id ? { id: draft.id } : {}),
      field_id: state().field.id,
      date: draft.date,
      end_date: draft.end_date && draft.end_date > draft.date ? draft.end_date : null,
      work_type: draft.work_type,
      finishes: linked && draft.finishes,
      spec,
      note: draft.note.trim(),
    },
    targets,
    inputs,
  };
}

async function save() {
  if (!draft.date) {
    showError(draft.kind === "plan" ? "予定の日を入れてください。" : "作業をした日を入れてください。");
    return;
  }
  if (!draft.work_type) {
    showError("作業の種類を選んでください。");
    return;
  }
  if (draft.kind === "plan") {
    savePlan();
    return;
  }
  const { log, targets, inputs } = buildLog();
  if (!targets.length) {
    showError("対象の畝か区画を選んでください。");
    return;
  }
  const choices = currentChoices();
  const shifts = draftShifts(choices);
  const shiftProblem = shifts.map((shift) => shiftError(shift, choices)).find(Boolean);
  if (shiftProblem) {
    showError(shiftProblem);
    return;
  }
  const holesError = perHoleError();
  if (holesError) {
    showError(holesError);
    return;
  }
  const harvestError = harvestByBeds() ? harvestBedsCheck().error : "";
  if (harvestError) {
    showError(harvestError);
    return;
  }
  // 登録番号のある農薬は、まとまりごとに作物名と使い方を選ばないと保存しない（当てはまる作物名がなければ使えない農薬）
  if (draft.work_type === "spray" && famic.famicEnabled()) {
    const missing = famic.missingChoices(draft.inputs, sprayGroups());
    if (missing.length) {
      const first = missing[0];
      showError(
        first.input._uses
          ? `${famic.nameText(first.input.name, first.input.reg_no)}: ${first.group.name}の作物名と使い方・適用病害虫を選んでください。登録されている作物名に当てはまるものがなければ、この農薬は使えません。`
          : `${famic.nameText(first.input.name, first.input.reg_no)}: 使用基準を読み込んでいます。少し待ってから保存してください。`
      );
      return;
    }
  }
  // 前の作付の管理作業のうち、作付が畝に入る日より後に残るものを示して、了承を得る（docs/decisions.md の「作付」）
  const later = laterNote(shifts);
  if (later && !(await confirmAction({ message: `${later}このまま保存しますか。`, action: "保存する" }))) {
    return;
  }
  if (!draft || !dialog.open) {
    return;
  }
  const button = dialog.querySelector('[data-act="save"]');
  button.disabled = true;
  ctx.setStatus("実績を入力しています…");
  try {
    await showSaved([await state().store.saveLog({ ...log, targets, inputs })]);
    dialog.close();
    ctx.setStatus("実績を入力しました");
  } catch (error) {
    button.disabled = false;
    showError(`入力できませんでした: ${error.message}`);
    ctx.setStatus("");
  }
}

// ---- 管理作業の計画（5.2） ----

// 計画の作業を付ける先（作付か区画）
const workOwner = (item) => (item.bed_id ? { planting_id: item.planting_id, block_id: null } : { block_id: item.block_id, planting_id: null });

// 窓の内容から、計画の作業の値（日付、メモ、予定の中身）を作る
function planFields() {
  const { log, inputs } = buildLog();
  return {
    work_type: draft.work_type,
    plan_start: draft.date,
    plan_end: log.end_date || draft.date,
    note: log.note,
    detail: { spec: log.spec, inputs },
  };
}

// 選んだ対象ごとに、計画の作業を 1 件ずつ足す。同じ時に足した作業には、同じまとまりの印を付ける
async function addPlanWorks(items, fields, batchId) {
  const plan = activePlan();
  const rows = items.map((item) => {
    const owner = workOwner(item);
    const own = data.works.filter((work) => (owner.planting_id ? work.planting_id === owner.planting_id : work.block_id === owner.block_id));
    return {
      id: crypto.randomUUID(),
      plan_id: plan.id,
      ...owner,
      seq: Math.max(0, ...own.map((work) => work.seq || 0)) + 1,
      ...fields,
      batch_id: batchId,
      cancelled_on: null,
      cancel_note: "",
    };
  });
  await state().store.upsert("works", rows);
  data.works.push(...rows);
  return rows;
}

// 入力した計画を保存する。新しく入れるときは、選んだ対象ごとに 1 件ずつ作る。直すときは、一緒に入力した全部か、この畝だけを直す
async function savePlan() {
  if (!isManagement(draft.work_type)) {
    showError("計画で入力できるのは、管理作業（育苗の播種、防除、追肥、除草、灌水、株の手入れ、管理作業（他））です。");
    return;
  }
  const items = pickedItems();
  if (!items.length) {
    showError("対象の畝か区画を選んでください。");
    return;
  }
  const holesError = perHoleError();
  if (holesError) {
    showError(holesError);
    return;
  }
  const fields = planFields();
  const name = workName(typeLabel(draft.work_type), fields.detail.spec);
  const days = fields.plan_start === fields.plan_end ? formatDay(fields.plan_start) : `${formatDay(fields.plan_start)}〜${formatDay(fields.plan_end)}`;
  const button = dialog.querySelector('[data-act="save"]');
  button.disabled = true;
  try {
    if (!draft.planWorks.length) {
      await addPlanWorks(items, fields, crypto.randomUUID());
      record({ kind: "work.plan", target: ["work", null], plan: activePlan(), text: `${name}の計画を ${items.length} か所に入力（${days}）` });
    } else if (draft.onlyThis) {
      // この畝だけ: 一緒に入力したまとまりから外して、別の計画にする
      const row = { ...draft.planWork, ...fields, batch_id: draft.planWorks.length > 1 ? crypto.randomUUID() : draft.planWork.batch_id };
      await state().store.upsert("works", [row]);
      Object.assign(data.works.find((work) => work.id === row.id), row);
      record({ kind: "work.plan", target: ["work", row.id], plan: activePlan(), text: `${name}の計画を直した（${targetForWork(row, draft.date).label}、${days}）` });
    } else {
      // 一緒に入力した全部: 残す対象は直し、外した対象の計画は消し、足した対象には計画を足す
      const batchId = draft.planWork.batch_id || crypto.randomUUID();
      const keep = draft.planWorks.filter((work) => items.some((item) => ownsWork(item, work)));
      const drop = draft.planWorks.filter((work) => !keep.includes(work));
      const add = items.filter((item) => !keep.some((work) => ownsWork(item, work)));
      const rows = keep.map((work) => ({ ...work, ...fields, batch_id: batchId }));
      await state().store.upsert("works", rows);
      rows.forEach((row) => Object.assign(data.works.find((work) => work.id === row.id), row));
      await removePlanWorks(drop);
      if (add.length) {
        await addPlanWorks(add, fields, batchId);
      }
      record({ kind: "work.plan", target: ["work", draft.planWork.id], plan: activePlan(), text: `${name}の計画を直した（${keep.length + add.length} か所、${days}）` });
    }
    dialog.close();
    ctx.setStatus("計画を入力しました");
    ctx.onLogsChanged?.();
  } catch (error) {
    button.disabled = false;
    showError(`計画を入力できませんでした: ${error.message}`);
  }
}

async function removePlanWorks(works) {
  if (!works.length) {
    return;
  }
  await state().store.remove("works", works.map((work) => work.id));
  for (const work of works) {
    const i = data.works.findIndex((row) => row.id === work.id);
    if (i >= 0) {
      data.works.splice(i, 1);
    }
  }
}

// 計画を消す（この畝だけ、または一緒に入力した全部）。実績がつながっていれば、実績は残り、計画にない実績になる
async function deletePlan() {
  const scope = draft.onlyThis ? [draft.planWork] : draft.planWorks;
  const linked = (state().logs || []).filter((log) => log.targets.some((target) => scope.some((work) => work.id === target.work_id)));
  const ok = await confirmDelete(
    `この計画を消します。${linked.length ? `つながっている実績 ${linked.length} 件は残り、計画にない実績になります。` : ""}`,
    `${workName(typeLabel(draft.planWork.work_type), draft.planWork.detail?.spec)}の計画（${scope.length} か所）`
  );
  if (!ok || !draft) {
    return;
  }
  try {
    await removePlanWorks(scope);
    record({ kind: "work.plan", target: ["work", draft.planWork.id], plan: activePlan(), text: `${typeLabel(draft.planWork.work_type)}の計画を ${scope.length} か所消した` });
    dialog.close();
    ctx.setStatus("計画を消しました");
    ctx.onLogsChanged?.();
  } catch (error) {
    showError(`計画を消せませんでした: ${error.message}`);
  }
}

// 管理作業の計画を、窓で開いて直す（工程表の帯、今週やることから）
export function openPlanEditor(work) {
  return openLogEditor(null, { planWork: work });
}

// 管理作業の計画を、何日か後ろ（前）にコピーする（工程表で Ctrl を押しながら帯を動かしたとき）。コピーした計画は、新しいまとまりになる
export async function copyPlanWorks(works, days) {
  if (!(await loadData()) || !days) {
    return false;
  }
  const source = works.map((work) => data.works.find((row) => row.id === work.id)).filter(Boolean);
  if (!source.length) {
    notify("管理作業の計画は、実際に使うプランのものだけをコピーできます。");
    return false;
  }
  const batchId = crypto.randomUUID();
  const rows = source.map((row) => ({
    ...row,
    id: crypto.randomUUID(),
    plan_start: row.plan_start && addDays(row.plan_start, days),
    plan_end: row.plan_end && addDays(row.plan_end, days),
    batch_id: batchId,
    cancelled_on: null,
    cancel_note: "",
  }));
  try {
    await state().store.upsert("works", rows);
    data.works.push(...rows);
    const label = typeLabel(source[0].work_type);
    const way = days > 0 ? `${days} 日後` : `${-days} 日前`;
    record({ kind: "work.plan", target: ["work", null], plan: activePlan(), text: `${label}の計画を ${way}に ${rows.length} か所コピー` });
    ctx.setStatus(`${label}の計画を ${way}にコピーしました`);
    ctx.onLogsChanged?.();
    return true;
  } catch (error) {
    notify(`計画をコピーできませんでした: ${error.message}`);
    return false;
  }
}

// 直している実績が、保存した時点で計画の作業につながっているか（削除すると、その計画は未完了に戻る）
const savedLinked = () => Boolean((state().logs || []).find((log) => log.id === draft.id)?.targets.some((target) => target.work_id));

async function remove() {
  const log = (state().logs || []).find((item) => item.id === draft.id);
  if (!log) {
    return;
  }
  const message = log.targets.some((target) => target.work_id) ? "この実績を削除します。つながった計画の作業は、未完了に戻ります。" : "この実績を削除します。";
  const before = draft;
  const ok = await confirmDelete(message, `${logDays(log)} ${typeLabel(log.work_type)}（${recordTargetText(log.targets, activePlantings())}）`);
  if (!ok) {
    return;
  }
  // 確かめを待つあいだに入力の窓が閉じていたら、消さない
  if (draft !== before) {
    notify("入力の窓が閉じたので、削除しませんでした。");
    return;
  }
  try {
    await state().store.deleteLog(log.id);
  } catch (error) {
    showError(`削除できませんでした: ${error.message}`);
    return;
  }
  // ここからは削除できたあと。描き直しで誤りが出ても、「削除できませんでした」とは出さない（#19）
  state().logs = (state().logs || []).filter((item) => item.id !== log.id);
  dialog.close();
  ctx.setStatus("実績を削除しました");
  logsChanged();
}

async function reload() {
  state().logs = await state().store.loadLogs(state().field.id);
  logsChanged();
}

function logsChanged() {
  renderLogs();
  ctx.onLogsChanged?.();
}

// 記録の並び。DB から読むとき（store の loadLogs）と同じく、日付の新しい順、作った日時の新しい順、ID の順
const newestFirst = (a, b) =>
  b.date.localeCompare(a.date) || String(b.created_at || "").localeCompare(String(a.created_at || "")) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// 保存した記録（saveLog が返したもの）を、画面の記録と差し替えて描き直す。全件は読み直さない。
// 記録が返ってこなかったとき（DB の関数が古い、図の編集中で書き込みを溜めている）は、全件を読み直す
async function showSaved(saved) {
  if (!saved.every((log) => log && typeof log === "object")) {
    await reload();
    return;
  }
  const ids = new Set(saved.map((log) => log.id));
  state().logs = [...(state().logs || []).filter((log) => !ids.has(log.id)), ...saved].sort(newestFirst);
  logsChanged();
}

export function initLogs(context) {
  ctx = context;
  famic.initPesticide({
    state: context.state,
    draftId: () => draft?.id || null,
    // 使用基準を読み終えたら、窓を描き直す（入れかけの文字は draft に入っている）
    refresh: () => {
      if (draft && dialog?.open) {
        renderDialog();
        updateTotals();
      }
    },
    // 農薬の作用機構分類を読み終えたら、農薬名を出している所をすべて描き直す。
    // 窓は、文字の欄を触っているあいだは描き直さない（日本語の変換が切れるため。次に描くときにアイコンが出る）
    redraw: () => {
      renderLogs();
      ctx.onLogsChanged?.();
      const typing = dialog?.contains(document.activeElement) && document.activeElement.matches('input[type="text"], textarea');
      if (draft && dialog?.open && !typing) {
        renderDialog();
        updateTotals();
      }
    },
    notify: (text) => ctx.setStatus(text),
  });
  $("logToggle").addEventListener("click", () => {
    showAll = !showAll;
    renderLogs();
  });
  $("logList").addEventListener("click", (event) => {
    const row = event.target.closest("[data-log]");
    const log = row && (state().logs || []).find((item) => item.id === row.dataset.log);
    if (log) {
      openLogEditor(log);
    }
  });
  // 圃場図で区画か畝を選んでいれば、その区画（畝の今日の作付）を対象に入れて開く（app.js の mapSelectionPreset）
  $("logAddBtn").addEventListener("click", () => openLogEditor(null, ctx.selectedTarget?.() || {}));
  renderLogs();
}
