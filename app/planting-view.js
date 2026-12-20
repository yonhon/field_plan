// 「作付の詳細」の画面。作付 1 つについて、計画と実績を 1 つの画面で見る。
// 工程表の行の名前や、日程の「区画・畝」の欄で畝を選んで開く。表示（計画／実績／計画と実績）は工程表と共有する。
// 区画の計画と実績の表（日程の画面で区画を選んだときの「区画の作業の計画と実績」）も、ここで描く（renderBlockRecord）
import { plantingNumbers, plantingSpec, summarize } from "./crops.js";
import { notify } from "./dialog.js";
import { record } from "./journal.js";
import { openLogEditor, openPlanEditor, revertWorks, uncancelWork } from "./log-view.js";
import { compressedAxis, cropDiffText, dayGap, firstHarvestDay, logEnd, shiftAfterActual, specText, usageTable, withBlockShares } from "./logs.js";
import { NOTICE_URL, famicEnabled, ingredientIconsHtml, inputHtml, nameHtml } from "./pesticide.js";
import { WORK_COLORS, addDays, dateError, diffDays, existsOn, harvestEnd, isManagement, localToday, settleDates, workName } from "./schedule.js";
import { polygonArea } from "./geometry.js";
import { ICON_LABELS, accumulate, addTwoWeek, fetchAreas, fetchStations, parseForecast, weatherIcon } from "./weather.js";
import { officeForecast, weatherSettings } from "./weather-view.js";
import {
  actualSpans,
  anyTypeLabel,
  bedTarget,
  bedsForPicker,
  blockOnView,
  blockTarget,
  currentActuals,
  ganttMode,
  isActivePlan,
  modeButtons,
  openProblemTarget,
  openProcessPlan,
  renderSummary,
  scopeProblemsHtml,
  setGanttMode,
  viewDateHtml,
} from "./schedule-view.js";
import { draw } from "./draw.js";
import { openDiaryTarget } from "./diary-view.js";
import { escapeHtml } from "./html.js";
import { actualSales, formatKg, formatYen, plantingAreaOf, plantingRevenue, priceSource, priceTitle, timeAllocation, typesText } from "./revenue-view.js";
import { formatMinutes } from "./work-time.js";

const $ = (id) => document.getElementById(id);
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const MIN_GAP_DAYS = 3; // これ以上作業のない期間は、詰めて表示する

let ctx = null; // { state, showView, openInSchedule, setStatus }
const target = { kind: null, id: null }; // 開いている作付（planting）か区画（block）
// 読み込んだ観測値と予報。画面を開いたあとで読み、読み終えたら描き直す
const weather = { key: "", rows: null, loading: false };
const forecast = { key: "", days: null, error: "", loading: false };
let stationNames = null;
let wx = null; // いま描いている作付の気象の表示（作業の表の列で使う）
// 頭を 2 行（名前の行と、ボタンの行）にしているか。作付の詳細と、日程の画面の区画の頭で別々に、描き直すたびに測り直す（fitHead）
const stacked = { plantingBody: false, blockHead: false };
// 日程の画面の区画の頭で、苗・肥料・収量の集計を開いているか
let summaryOpen = false;
// この作付（区画）に付いた日記の節。画面を開いたあとで読み、読み終えたら描き直す
const diary = { key: "", rows: null, error: "" };

const state = () => ctx.state;
const bySeq = (a, b) => a.seq - b.seq;

function formatDay(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return `${month}/${day}（${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]}）`;
}

const shortDay = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const rangeText = (start, end) => (!start ? "－" : start === end || !end ? formatDay(start) : `${formatDay(start)}〜${formatDay(end)}`);

export function openPlantingDetail(kind, id) {
  Object.assign(target, { kind, id });
}

// 開いている作付（区画）。画面の URL に書く
export const plantingTarget = () => ({ ...target });

// 日程の画面の「区画の作業の計画と実績」で描いている区画の ID
let recordBlockId = null;

// 開いている相手（t。初めは作付の詳細で開いている相手）の、区画・畝・作付と、計画の作業、記録
function context(t = target) {
  const s = state();
  if (t.kind === "block") {
    const block = s.blocks.find((item) => item.id === t.id);
    if (!block) {
      return null;
    }
    const works = s.works.filter((work) => work.block_id === block.id).sort(bySeq);
    return { block, bed: null, planting: null, works, ownWorks: works, matches: blockTarget(block.id) };
  }
  const planting = s.plantings.find((item) => item.id === t.id);
  const bed = planting && s.beds.find((item) => item.id === planting.bed_id);
  const block = bed && s.blocks.find((item) => item.id === bed.block_id);
  if (!block) {
    return null;
  }
  const ownWorks = s.works.filter((work) => work.planting_id === planting.id).sort(bySeq);
  // 区画の作業と区画を対象にした記録は、この作付に割り当てた分だけを並べる。割り当ては、農薬の回数や収支と同じ
  // （logs.js の withBlockShares。その日に畝にある作付。畝をなくした日ならなくした畝の作付、畝立ての前の作業なら次に入る作付）。
  // 前の畝のときの区画の作業や、日付のない区画の作業は、区画の画面にだけ出す
  const shared = withBlockShares({ ...s, logs: s.logs || [] });
  const mine = new Set(shared.works.filter((work) => work.from_block && work.planting_id === planting.id).map((work) => work.id));
  const blockWorks = s.works.filter((work) => work.block_id === block.id && mine.has(work.id)).sort(bySeq);
  // 写しの記録も、対象は元の記録と同じものを持つので、区画の対象そのもので見分ける
  const blockTargets = new Set(
    shared.logs.filter((log) => log.targets.some((item) => item.from_block && item.planting_id === planting.id)).flatMap((log) => log.targets.filter(blockTarget(block.id)))
  );
  const blockMatches = (item) => blockTargets.has(item);
  const matchesBed = (item) => item.planting_id === planting.id;
  return { block, bed, planting, works: [...blockWorks, ...ownWorks], ownWorks, blockWorks, blockMatches, matches: (item) => matchesBed(item) || blockMatches(item) };
}

// 前後に移る相手。作付なら工程表の並び（区画ごと、畝の順、作付の順）、区画なら区画の並び。
// 表示日にある区画と畝だけを並べる（区画・畝の欄と同じ）。開いている相手は、表示日になくても並びに入れる
function neighbours(c) {
  const s = state();
  const list =
    !c.planting
      ? s.blocks.filter((block) => blockOnView(block) || block === c.block).map((block) => ({ kind: "block", id: block.id, label: block.name }))
      : s.blocks.flatMap((block) =>
          // 欄と同じ並び（表示日にある畝、そのあとに表示日になくした畝）
          bedsForPicker(block.id, c.bed)
            .flatMap((bed) =>
              s.plantings
                .filter((planting) => planting.bed_id === bed.id)
                .sort(bySeq)
                .map((planting) => ({ kind: "planting", id: planting.id, label: `畝${bed.seq} ${planting.crop_name}`.trim() }))
            )
        );
  const index = list.findIndex((item) => item.id === (c.planting ? c.planting.id : c.block.id));
  return { prev: index > 0 ? list[index - 1] : null, next: index >= 0 && index < list.length - 1 ? list[index + 1] : null, all: list, c };
}

function plannedSpec(planting) {
  const crop = state().crops.find((item) => item.id === planting.crop_id);
  const value = (key) => planting[key] ?? crop?.[key] ?? null;
  return { plant_gap_cm: value("plant_gap_cm"), row_gap_cm: value("row_gap_cm"), row_count: value("row_count"), staggered: Boolean(value("staggered")) };
}

// 品目の設定値（作付に値がなければ使う値。次に作付を作るときの初期値）
function cropSpec(crop) {
  return { plant_gap_cm: crop.plant_gap_cm ?? null, row_gap_cm: crop.row_gap_cm ?? null, row_count: crop.row_count ?? null, staggered: Boolean(crop.staggered) };
}

// 定植・播種の仕様が、品目の設定値と違うことを書いた行（HTML）。品目の設定値に反映するかを考えるきっかけにする。
// side は「計画」か「実績」。品目の一覧にない品目の作付と、区画の画面では書かない
function cropNote(c, spec, side) {
  const crop = c.planting && state().crops.find((item) => item.id === c.planting.crop_id);
  const text = crop ? cropDiffText(spec, cropSpec(crop), side) : "";
  return text ? `<br><span class="detail-line detail-crop-diff">${escapeHtml(text)}</span>` : "";
}

function plannedSpecText(planting) {
  return specSummary(plannedSpec(planting));
}

function specSummary(spec) {
  return [
    spec.plant_gap_cm ? `株間 ${spec.plant_gap_cm}cm` : "",
    spec.row_gap_cm ? `条間 ${spec.row_gap_cm}cm` : "",
    spec.row_count ? `${spec.row_count} 条` : "",
    spec.staggered ? "千鳥" : "",
  ]
    .filter(Boolean)
    .join("・");
}

// ---- 描画 ----

// 頭が 1 行に収まるかを測る。収まらなければ、入力と日記のボタンを名前の下の行に回す（is-stacked）。
// 1 行の形にしてから測るので、描き直しのたびと、幅が変わったときに呼ぶ（同じ処理の中で切り替えるので、ちらつかない）
function fitHead(rootId = "plantingBody") {
  const head = $(rootId).querySelector(".detail-head");
  if (!head) {
    return;
  }
  head.classList.remove("is-stacked");
  // はみ出すか、名前と面積・苗数が 1 行に並ばない（折り返した）なら、収まらない
  const title = head.querySelector(".detail-title");
  const h2 = head.querySelector(".detail-title h2");
  // ボタンの並びが 2 段になった（ボタンの高さより高い）ときも、収まらないとする
  const actions = head.querySelector(".detail-actions");
  const button = actions?.querySelector("button");
  const over =
    head.scrollWidth > head.clientWidth + 1 ||
    (title && h2 && title.getBoundingClientRect().height > h2.getBoundingClientRect().height + 4) ||
    (actions && button && actions.getBoundingClientRect().height > button.getBoundingClientRect().height + 4);
  stacked[rootId] = over;
  head.classList.toggle("is-stacked", over);
}

export function renderPlantingDetail() {
  if (!ctx || $("plantingView").hidden) {
    return;
  }
  // 上の「区画・畝」の欄も、開いている作付に合わせる
  ctx.renderPicker?.();
  const c = context();
  if (!c) {
    draw(
      $("plantingBody"),
      '<p class="muted">この作付は、いま開いているプランにはありません。上の「区画・畝」の欄で、区画か畝を選んでください。</p>'
    );
    return;
  }
  const mode = ganttMode();
  const active = isActivePlan();
  const actuals = currentActuals();
  const logs = active ? (state().logs || []).filter((log) => log.targets.some(c.matches)) : [];
  wx = weatherView(c, actuals, active);
  draw(
    $("plantingBody"),
    headHtml(c, active) +
    `<div class="row detail-modes">${viewDateHtml()}${active ? `<div class="seg" role="group" aria-label="表示">${modeButtons(mode)}</div>` : ""}` +
    `${active ? "" : '<span class="muted">実績は、実際に使うプランを開くと出せます。</span>'}</div>` +
    scopeProblemsHtml("bed", c.bed.id) +
    `<div class="detail-layout"><div class="detail-main">` +
    `<section class="panel">${timelineHtml(c, mode, actuals)}</section>` +
    (mode === "both" ? diffHtml(c, actuals) : "") +
    `<section class="panel"><div class="panel-heading"><h2>作業</h2>${plantingNote(mode) ? `<span class="muted">${plantingNote(mode)}</span>` : ""}</div>${tableHtml(c, mode, actuals, logs)}</section>` +
    `</div><aside class="detail-aside">${asideHtml(c, active)}</aside></div>`
  );
  fitHead();
}

// 日程の画面で区画を選んだときの「区画の作業の計画と実績」。区画の作業の計画と、それにつながる実績、
// 計画にない実績（区画に入れた記録）、計画との差（実績に合わせて後ろを並べ直すボタン）、日記のボタン。
// 表示（計画／実績／計画と実績）は工程表と同じ
export function renderBlockRecord(blockId) {
  recordBlockId = blockId;
  if (!ctx || !blockId || $("scheduleView").hidden) {
    return;
  }
  const c = context({ kind: "block", id: blockId });
  if (!c) {
    draw($("blockRecord"), "");
    return;
  }
  const mode = ganttMode();
  const active = isActivePlan();
  const actuals = currentActuals();
  const logs = active ? (state().logs || []).filter((log) => log.targets.some(c.matches)) : [];
  wx = null; // 区画には定植の日がないので、気温の列は出さない
  const note = active ? tableNote(mode) : "";
  // 頭は、作付の詳細と同じ形（前後の区画、名前と面積・畝・苗、入力と日記のボタン）。その下に表示の切り替え
  draw(
    $("blockHead"),
    headHtml(c, active, "blockHead") +
    `<div class="row detail-modes">${viewDateHtml()}${active ? `<div class="seg" role="group" aria-label="表示">${modeButtons(mode)}</div>` : ""}` +
    `${active ? "" : '<span class="muted">実績は、実際に使うプランを開くと出せます。</span>'}</div>` +
    scopeProblemsHtml("block", c.block.id)
  );
  $("blockSummary").hidden = !summaryOpen;
  fitHead("blockHead");
  draw(
    $("blockRecord"),
    `<div class="panel-heading"><h2>区画の作業の計画と実績</h2></div>` +
    (note ? `<p class="muted">${note}</p>` : "") +
    (active ? diffHtml(c, actuals).replace('<section class="panel detail-diff">', '<div class="detail-diff block-diff">').replace(/<\/section>$/, "</div>") : "") +
    tableHtml(c, active ? mode : "plan", actuals, logs)
  );
}

// ---- 日記 ----

// 日記の「対象」で、この作付（区画）に付いた節を出す。区画なら、区画の中の作付に付いた節も出す。
// 日記の対象は実際に使うプランの作付を指すので、ほかのプランを開いているときは出さない
function diaryIds(c) {
  if (c.planting) {
    return [c.planting.id];
  }
  const s = state();
  const beds = new Set(s.beds.filter((bed) => bed.block_id === c.block.id).map((bed) => bed.id));
  return [c.block.id, ...s.plantings.filter((planting) => beds.has(planting.bed_id)).map((planting) => planting.id)];
}

// 頭の「日記 n 節（最新 M/D）」のボタン。読み終えるまでと、日記がないときは出さない
function diaryButtonHtml(c, active) {
  const store = state().store;
  if (!active || !store.diaryTargetSections) {
    return "";
  }
  const ids = diaryIds(c);
  const key = ids.join(",");
  if (diary.key !== key) {
    Object.assign(diary, { key, rows: null, error: "" });
    store
      .diaryTargetSections(ids)
      .then((rows) => {
        if (diary.key === key) {
          diary.rows = rows;
          renderPlantingDetail();
          renderBlockRecord(recordBlockId);
        }
      })
      .catch((error) => {
        if (diary.key === key) {
          diary.error = error.message;
        }
      });
  }
  if (!diary.rows?.length) {
    return "";
  }
  const latest = diary.rows.reduce((max, row) => (row.date > max ? row.date : max), "");
  return `<button type="button" class="chip-btn" data-act="diary">日記 ${diary.rows.length} 節（最新 ${shortDay(latest)}）</button>`;
}

// 日記の画面で、この作付（区画）の対象で絞った一覧を開く（作業の記録と予定も差し挟まれる）
function openDiary(c) {
  const label = c.planting ? `${c.block.name} 畝${c.bed.seq} ${c.planting.crop_name || ""}`.trim() : c.block.name;
  openDiaryTarget({ kind: c.planting ? "planting" : "block", id: c.planting ? c.planting.id : c.block.id, label });
  ctx.showView("diary");
}

// ---- 気象 ----

// 作付の定植・播種の日。計画と実績の両方があれば実績を優先し、定植・播種の記録があればその最初の日
// （計画の作業につながっていない記録も含む）、なければ計画の定植・播種の開始日
function plantedDate(c, actuals) {
  const recorded = (state().logs || [])
    .filter((log) => log.work_type === "plant" && log.targets.some((target) => target.planting_id === c.planting.id))
    .map((log) => log.date)
    .sort()[0];
  if (recorded) {
    return recorded;
  }
  const plant = c.ownWorks.find((work) => work.work_type === "plant" && !work.cancelled_on);
  return plant ? actuals.get(plant.id)?.start || plant.plan_start || null : null;
}

// 作業の表の気温・降水量の列と、積算の欄に使う値。観測値はまだ読んでいなければ読みにいく
function weatherView(c, actuals, active) {
  const settings = weatherSettings();
  const planted = c.planting && active ? plantedDate(c, actuals) : null;
  const stations = [settings.temp_station, settings.rain_station].filter(Boolean);
  if (!planted || stations.length < 2) {
    return { planted, ready: false, configured: stations.length >= 2 };
  }
  const today = localToday();
  const key = `${settings.temp_station}|${settings.rain_station}|${planted}|${today}`;
  if (weather.key !== key && !weather.loading) {
    weather.loading = true;
    state()
      .store.loadWeather([...new Set(stations)], planted, today)
      .then((rows) => Object.assign(weather, { key, rows }))
      .catch(() => Object.assign(weather, { key, rows: [] }))
      .finally(() => {
        weather.loading = false;
        renderPlantingDetail();
      });
  }
  if (!stationNames) {
    fetchStations()
      .then((list) => {
        stationNames = new Map(list.map((item) => [item.code, item.name]));
        renderPlantingDetail();
      })
      .catch(() => (stationNames = new Map()));
  }
  const rows = weather.key === key ? weather.rows || [] : null;
  const temps = (rows || []).filter((row) => row.station === settings.temp_station);
  const rains = (rows || []).filter((row) => row.station === settings.rain_station);
  return {
    planted,
    configured: true,
    ready: Boolean(rows),
    settings,
    // date の日の値と、定植からその日までの積算
    at(date) {
      const day = (list, field) => list.find((row) => row.date === date)?.[field] ?? null;
      return {
        temp: day(temps, "temp_mean"),
        rain: day(rains, "precip"),
        tempSum: accumulate(temps, planted, date, "temp_mean"),
        rainSum: accumulate(rains, planted, date, "precip"),
      };
    },
  };
}

function wxCell(date) {
  if (!wx?.planted || !wx.configured || !date || date < wx.planted || date >= localToday()) {
    return "<td></td>";
  }
  if (!wx.ready) {
    return '<td class="muted">…</td>';
  }
  const value = wx.at(date);
  const number = (v, digits) => (v === null || v === undefined ? "欠測" : Number(v).toFixed(digits));
  return (
    `<td><div class="wx-cell"><div><span class="wx-temp">${value.temp === null ? "欠測" : `${number(value.temp, 1)} ℃`}</span>` +
    `<span class="wx-sum">積算 ${Math.round(value.tempSum.sum)} ℃日</span></div>` +
    `<div><span class="wx-rain">${value.rain === null ? "欠測" : `${number(value.rain, 1)} mm`}</span>` +
    `<span class="wx-sum">積算 ${value.rainSum.sum.toFixed(1)} mm</span></div></div></td>`
  );
}

// ---- 右の欄 ----

function asideHtml(c, active) {
  if (!c.planting) {
    return "";
  }
  return [revenueHtml(c), workTimeHtml(c), famicEnabled() && active ? usageHtml(c) : "", accumulationHtml(), forecastHtml()].join("");
}

const VALUE_FROM = { planting: "この作付の見込みの記録", crop: "品目の値" };
const shortDate = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

// 市況から推した単価の説明。日ごとにどこまで広げた市況かが分かるようにする（revenue-view.js の priceTitle）
function estimateNote(item) {
  if (!item.price?.estimate) {
    return "";
  }
  const when = item.window ? `収穫の予定（${shortDate(item.window.start)}〜${shortDate(item.window.end)}）に均等に出荷するとして、` : "";
  return `単価は、${when}市況「${item.marketName}」から推しました。${priceTitle(item.price)}。手数料などを引く前の卸値です。`;
}

// 収量と売上。見込み（品目か作付の値、市況からの推定）と、収穫量の実績を並べる。計算は revenue.js、値を集めるのは revenue-view.js
function revenueHtml(c) {
  const item = plantingRevenue(c.planting);
  // 「見込みを記録」で、入力の窓の「収量と単価」のタブを、この作付で開く（forecast-editor.js）
  const title =
    '<div class="panel-heading revenue-panel-head"><h2>収量と売上</h2>' +
    '<button type="button" class="chip-btn" data-act="forecast">見込みを記録</button></div>';
  if (!item.yield && !item.price && !item.actual?.count && !item.actual?.unmeasured) {
    const loading = item.marketLoading ? "市況を読んでいます。" : "";
    return (
      `<section class="panel revenue-panel">${title}<p class="muted">${loading}台帳の品目か、「見込みを記録」でこの作付の収量（10 a あたりか 1 株あたり）と単価を入れると、見込みが出ます。</p></section>`
    );
  }
  // この作付の見込みの記録が何回あり、最後はいつか
  const reviewed = item.own.count ? `見込みを ${shortDate(item.own.latest.set_on)} に${item.own.count > 1 ? "見直し" : "記録"}（${item.own.count} 回目）` : "";
  const actual = item.actual;
  const showActual = Boolean(actual);
  const per10a = (kg) => (kg !== null && item.areaM2 ? formatKg((kg / item.areaM2) * 1000, 0) : "");
  const actualShipped = actual?.count ? (actual.kg * item.rate.pct) / 100 : null;
  const row = (label, forecastText, actualText = "") =>
    `<tr><td>${label}</td><td class="num">${forecastText || "－"}</td>${showActual ? `<td class="num">${actualText || "－"}</td>` : ""}</tr>`;
  const how = item.yield
    ? item.yield.method === "plant"
      ? `1 株 ${formatKg(item.yield.value, 0)} g × 苗 ${item.seedlings.toLocaleString("ja-JP")}（${VALUE_FROM[item.yield.from]}）`
      : `10 a あたり ${formatKg(item.yield.value, 0)} kg × ${formatKg(item.areaM2)} ㎡（${VALUE_FROM[item.yield.from]}）`
    : "値がありません（品目か作付で、10 a あたりか 1 株あたりを入れます。1 株あたりは、苗数が分かる作付だけで使います）";
  // 収量の差による売上の差 =（実績の出荷量 − 見込みの出荷量）× 単価。収穫の計画が終わる前は、途中の値
  const gap = actualShipped !== null && item.shippedKg !== null && item.price ? (actualShipped - item.shippedKg) * item.price.yen : null;
  const harvesting = item.window && item.window.end >= localToday();
  // 見込みの出し方は、ふだんは閉じておく（「見込みの出し方」を押すと開く）。値が出ない理由などの知らせは、閉じずに出す
  const howNotes = [
    `収量: ${how}。出荷率 ${item.rate.pct} %（${item.rate.from === "default" ? "値がないので 100 %" : VALUE_FROM[item.rate.from]}）。金額は税抜きです。`,
    item.price?.from === "market" ? estimateNote(item) : "",
    actual?.splitKg ? `収穫量のうち ${formatKg(actual.splitKg)} kg は、何本かの畝をまとめて量った量を、畝＋通路の面積の比で分けた値です。` : "",
  ].filter(Boolean);
  const notes = [
    item.window ? "" : "収穫の計画（日付の入った収穫の作業）がないので、売上は出しません。",
    !item.price && item.marketLoading ? "市況を読んでいます。" : "",
    !item.price && item.marketName && !item.marketLoading ? `市況「${item.marketName}」に取引がないため、単価を推せません。` : "",
    // 量を量らずに収穫だけを記録したものは、実績の収穫量に数えていない（0 kg とは分ける）
    actual?.unmeasured
      ? actual.count
        ? `収穫の記録 ${actual.count + actual.unmeasured} 回のうち ${actual.unmeasured} 回は、収穫量が入っていません（実績の収穫量に数えていません）。`
        : `収穫の記録 ${actual.unmeasured} 回に、収穫量が入っていません。`
      : "",
  ].filter(Boolean);
  return (
    `<section class="panel revenue-panel">${title}<table class="usage-table revenue-panel-table">` +
    `<thead><tr><th></th><th class="num">見込み</th>${showActual ? '<th class="num">実績</th>' : ""}</tr></thead><tbody>` +
    row("収量（kg）", formatKg(item.yieldKg), actual?.count ? `${formatKg(actual.kg)}（${actual.count} 回）` : "") +
    row("出荷量（kg）", formatKg(item.shippedKg), formatKg(actualShipped)) +
    row("単価（円/kg）", item.price ? `${formatYen(item.price.yen)}（${priceSource(item.price)}）` : "") +
    row("売上（円）", formatYen(item.salesYen), formatYen(actualSales(item))) +
    row("10 a あたり収量（kg）", per10a(item.yieldKg), actual?.count ? per10a(actual.kg) : "") +
    (gap !== null ? row(`収量の差による売上の差${harvesting ? "（収穫中）" : ""}`, "", `${gap > 0 ? "＋" : gap < 0 ? "−" : ""}${formatYen(Math.abs(gap))}`) : "") +
    `</tbody></table>${reviewed ? `<p class="revenue-reviewed">${escapeHtml(reviewed)}</p>` : ""}${notes.map((text) => `<p class="muted">${escapeHtml(text)}</p>`).join("")}` +
    `<details class="note-fold"><summary>見込みの出し方</summary>${howNotes.map((text) => `<p class="muted">${escapeHtml(text)}</p>`).join("")}</details></section>`
  );
}

// 作業時間（「今日」のタブで測った時間）。その作付でした作業と、区画全体にした作業から面積の比で分けた分を分けて出す。
// 測った時間がなければ出さない。分け方は revenue-view.js
function workTimeHtml(c) {
  const time = timeAllocation()?.plantings.get(c.planting.id);
  if (!time) {
    return "";
  }
  return (
    '<section class="panel work-time-panel"><h2>作業時間</h2><table class="usage-table"><tbody>' +
    `<tr><td>この作付でした作業</td><td class="num">${formatMinutes(time.direct)}</td></tr>` +
    `<tr><td>区画全体の作業から分けた分</td><td class="num">${formatMinutes(time.fromBlock)}</td></tr>` +
    `<tr class="work-time-total"><td>合計</td><td class="num">${formatMinutes(time.direct + time.fromBlock)}</td></tr></tbody></table>` +
    `<p class="muted">${escapeHtml(typesText(time.types, anyTypeLabel))}</p>` +
    '<p class="muted">区画全体の作業は、その日にある畝の作付に、畝＋通路の面積の比で分けています（畝をなくした日の作業は、なくした畝の作付に、畝立ての前の作業は、次に入る作付に分けます）。</p></section>'
  );
}

// 農薬の使用回数。有効成分ごとの回数と上限と、その下に、その成分を含む本剤ごとの回数と上限。
// 並びは、最初に使った順。2 つの成分を含む本剤は、それぞれの成分の下に出す。総使用回数に数える成分のない本剤（成分の分からないものも）は、最後に出す。
// 黄色い枠には、上限に達したものだけを出す。総使用回数の条件は、成分の行に添え書きで出す
// 区画を対象にした防除の記録も、その日に区画にある作付の記録として数える（logs.js の withBlockShares）
function usageHtml(c) {
  const logs = withBlockShares({ ...state(), logs: state().logs || [] }).logs;
  const table = usageTable(logs, c.planting.id, c.planting.crop_name);
  if (!table.ingredients.length && !table.products.length) {
    return '<section class="panel"><h2>農薬の使用回数</h2><p class="muted">この作付の防除の実績は、まだありません。</p></section>';
  }
  const over = (item) => item.max && item.count >= item.max;
  const count = (item) => `<td class="num${over(item) ? " usage-over" : ""}">${item.count}</td><td class="num">${item.max ?? "-"}</td>`;
  const productRow = (item, cls) => `<tr class="${cls}"><td>本剤 ${nameHtml(item.name, item.reg_no)}</td>${count(item)}</tr>`;
  const ingredientRow = (item) =>
    `<tr class="usage-ingredient"><td>${escapeHtml(item.name)}${ingredientIconsHtml(item.name)}` +
    (item.condition ? `<span class="usage-condition">条件: ${escapeHtml(item.condition)}</span>` : "") +
    `</td>${count(item)}</tr>`;
  const rows = [
    ...table.ingredients.flatMap((ingredient) => [
      ingredientRow(ingredient),
      ...table.products.filter((product) => product.ingredients.includes(ingredient.name)).map((product) => productRow(product, "usage-product")),
    ]),
    ...table.products.filter((product) => !product.ingredients.length).map((product) => productRow(product, "usage-product usage-alone")),
  ].join("");
  const notes = [
    ...table.ingredients.filter(over).map((item) => `${item.name}は上限に達しています。`),
    ...table.products.filter(over).map((item) => `本剤 ${item.name}は上限に達しています。`),
  ];
  const first = firstHarvestDay(logs, c.planting.id, c.planting.crop_name);
  return (
    `<section class="panel"><h2>農薬の使用回数</h2><table class="work-table usage-table"><thead><tr><th>成分・本剤</th><th>回数</th><th>上限</th></tr></thead><tbody>${rows}</tbody></table>` +
    (notes.length ? `<ul class="famic-warnings">${notes.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}</ul>` : "") +
    (first ? `<p class="muted">防除の使用時期の基準を満たす最初の収穫日: ${formatDay(first)}</p>` : "") +
    `<p class="muted"><a href="${NOTICE_URL}" target="_blank" rel="noopener">総使用回数についての注意事項（FAMIC）</a></p></section>`
  );
}

// 定植からの積算温度・積算降水量
function accumulationHtml() {
  const title = "<h2>定植からの積算温度・積算降水量</h2>";
  if (!wx?.configured) {
    return `<section class="panel">${title}<p class="muted">圃場図の「気象」の欄で、気温と雨量の観測所を選ぶと出ます。</p></section>`;
  }
  if (!wx.planted) {
    return `<section class="panel">${title}<p class="muted">定植・播種の日が決まると出ます。</p></section>`;
  }
  if (!wx.ready) {
    return `<section class="panel">${title}<p class="muted">読み込み中…</p></section>`;
  }
  const yesterday = addDays(localToday(), -1);
  if (wx.planted > yesterday) {
    return `<section class="panel">${title}<p class="muted">定植・播種の日（${formatDay(wx.planted)}）のあとから積算します。</p></section>`;
  }
  const value = wx.at(yesterday);
  const missing = [...new Set([...value.tempSum.missing, ...value.rainSum.missing])].sort();
  const name = (code) => stationNames?.get(code) || code;
  return (
    `<section class="panel">${title}<div class="wx-totals"><div><span class="muted">${formatDay(wx.planted)}から</span><strong class="wx-temp">${Math.round(value.tempSum.sum)} <small>℃日</small></strong></div>` +
    `<div><span class="muted">${formatDay(wx.planted)}から</span><strong class="wx-rain">${value.rainSum.sum.toFixed(1)} <small>mm</small></strong></div></div>` +
    `<p class="muted">気温: ${escapeHtml(name(wx.settings.temp_station))}・雨量: ${escapeHtml(name(wx.settings.rain_station))}。昨日までの合計です。</p>` +
    (missing.length
      ? `<p class="muted wx-missing">値のない日（欠測か、まだ取れていない日）: ${missing.length > 6 ? `${missing.slice(0, 6).map(shortDay).join("、")} ほか ${missing.length - 6} 日` : missing.map(shortDay).join("、")}。積算に含まれていません。</p>`
      : "") +
    '<p class="muted wx-source">気象庁のデータを加工して作成</p></section>'
  );
}

const COMPASS_ARROW = (degrees) =>
  `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="transform: rotate(${degrees}deg)" aria-hidden="true"><path d="M12 4v16M6 14l6 6 6-6"></path></svg>`;
const ICONS = {
  sun: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#d98a00" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"></path></svg>',
  suncloud:
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3" stroke="#d98a00"></circle><path d="M9 2v1.5M3 8h1.5M4.8 3.8l1 1M13.2 3.8l-1 1" stroke="#d98a00"></path><path d="M9 20h9a3.5 3.5 0 000-7 5 5 0 00-9.6 1.4A3 3 0 009 20z" stroke="#6f8083"></path></svg>',
  cloud: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#6f8083" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18h10a4 4 0 000-8 6 6 0 00-11.3 1.5A3.5 3.5 0 007 18z"></path></svg>',
  rain: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2f6fae" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 15h10a4 4 0 000-8 6 6 0 00-11.3 1.5A3.5 3.5 0 007 15z"></path><path d="M9 18l-1 3M13 18l-1 3M17 18l-1 3"></path></svg>',
  snow: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#6f8083" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"></path></svg>',
};

// これから 2 週間の予報。予報はまだ読んでいなければ読みにいく
// 予報の出典。選んだ区域と地点の名前を書く。2 週間気温予報を読めなかったときは、その知らせを先頭に出し、出典から外す
function forecastSource(settings) {
  const office = `${forecast.areaName ? `${forecast.areaName}の` : ""}府県天気予報`;
  const twoWeek = settings.twoweek && !forecast.twoWeekFailed ? `・${forecast.twoWeekName ? `${forecast.twoWeekName}の` : ""}2 週間気温予報` : "";
  const failed = forecast.twoWeekFailed ? '<span class="error">2 週間気温予報を読めませんでした。</span>' : "";
  return `<p class="muted wx-source">${failed}出典: 気象庁の予報（${escapeHtml(office + twoWeek)}）を加工して作成</p>`;
}

function forecastHtml() {
  const settings = weatherSettings();
  const title = "<h2>これから 2 週間の予報</h2>";
  if (!settings.office) {
    return `<section class="panel">${title}<p class="muted">圃場図の「気象」の欄で、府県予報区を選ぶと出ます。</p></section>`;
  }
  const today = localToday();
  const key = `${settings.office}|${settings.area}|${settings.point}|${settings.twoweek}|${today}`;
  if (forecast.key !== key && !forecast.loading) {
    forecast.loading = true;
    Promise.all([
      officeForecast(settings.office),
      // 2 週間気温予報を読めなくても、週間天気予報の分は出す（読めなかったことだけを知らせる）
      settings.twoweek ? state().store.twoWeek(settings.twoweek).catch(() => false) : null,
      // 出典に書く区域の名前（予報区の一覧は、気象の欄でも読んでいるので、手元に残っていればそれを使う）
      fetchAreas().catch(() => null),
    ])
      .then(([json, twoWeek, areas]) =>
        Object.assign(forecast, {
          key,
          days: addTwoWeek(parseForecast(json, settings, today), twoWeek || null, today),
          error: "",
          twoWeekFailed: twoWeek === false,
          areaName: areas?.class10s?.[settings.area]?.name || areas?.offices?.[settings.office]?.name || "",
          twoWeekName: twoWeek?.name || "",
        })
      )
      .catch((error) => Object.assign(forecast, { key, days: null, error: error.message }))
      .finally(() => {
        forecast.loading = false;
        renderPlantingDetail();
      });
  }
  if (forecast.key !== key) {
    return `<section class="panel">${title}<p class="muted">読み込み中…</p></section>`;
  }
  if (!forecast.days) {
    return `<section class="panel">${title}<p class="muted">予報を取れませんでした（${escapeHtml(forecast.error)}）。</p></section>`;
  }
  const rows = forecast.days
    .map((day, i) => {
      const previous = forecast.days[i - 1];
      const divider = previous && previous.source !== day.source ? " wx-divider" : "";
      const icon = day.code ? weatherIcon(day.code) : null;
      const [y, m, d] = day.date.split("-").map(Number);
      const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      const trend = day.source === "twoweek";
      return (
        `<tr class="${divider.trim()}${trend ? " wx-trend" : ""}"><td class="wx-day${weekday === 0 ? " is-sun" : weekday === 6 ? " is-sat" : ""}">${formatDay(day.date)}</td>` +
        `<td class="wx-icon">${icon ? `<span role="img" aria-label="${ICON_LABELS[icon]}">${ICONS[icon]}</span>` : ""}</td>` +
        `<td class="num wx-temps"><span class="wx-temp">${day.max === null ? "" : `${day.max}℃`}</span><br><span class="wx-rain">${day.min === null ? "" : `${day.min}℃`}</span></td>` +
        `<td class="num wx-pop">${day.pop === null ? "" : `${day.pop}%`}</td>` +
        `<td class="wx-wind">${
          day.wind
            ? `${day.wind.degrees === null ? "" : `<span role="img" aria-label="${escapeHtml(day.wind.direction)}の風">${COMPASS_ARROW(day.wind.degrees)}</span>`}<br><span class="${day.wind.level === "ふつう" ? "muted" : "wx-strong"}">${escapeHtml(day.wind.level)}</span>`
            : ""
        }</td></tr>`
      );
    })
    .join("");
  return (
    `<section class="panel">${title}<table class="wx-forecast"><thead><tr><th>日</th><th>天気</th><th>気温</th><th>降水確率</th><th>風</th></tr></thead><tbody>${rows}</tbody></table>` +
    // 出典だけを書く。2 週間気温予報を読めなかったときは、その知らせを先頭に出し、出典からも外す
    forecastSource(settings) +
    "</section>"
  );
}

// 区画の頭の、面積・畝の行。押すと、苗・肥料・収量の集計を開く
function blockInfoHtml(c) {
  const today = localToday();
  const beds = state().beds.filter((bed) => bed.block_id === c.block.id);
  const live = beds.filter((bed) => existsOn(bed.start_date, bed.removed_on, today));
  const summary = summarize({ ...state(), beds, logs: state().logs || [] });
  const text = `区画 ${polygonArea(c.block.shape).toFixed(1)} ㎡・畝 ${live.length} 本`;
  // 作業時間 = 区画全体にした作業 + 中の作付でした作業（revenue-view.js）
  const time = timeAllocation()?.blocks.get(c.block.id);
  const timeHtml = time
    ? `<span class="muted detail-info block-work-time">作業時間 ${formatMinutes(time.own + time.beds)}（区画全体 ${formatMinutes(time.own)}・畝 ${formatMinutes(time.beds)}）</span>`
    : "";
  if (!summary.crops.length) {
    return `<span class="muted detail-info">${escapeHtml(text)}</span>${timeHtml}`;
  }
  return `<button type="button" class="text-btn detail-info detail-summary-btn" data-act="summary" aria-expanded="${summaryOpen}" title="苗・肥料・収量の集計を開きます">${escapeHtml(text)} ${summaryOpen ? "▾" : "▸"}</button>${timeHtml}`;
}

// 日程の画面で「全体」を選んだときの頭。名前と、すべての区画の面積・畝の本数（押すと苗・肥料・収量の集計を出し入れする。区画の頭と同じ）、
// 入力のボタン（相手を決めずに入力の窓を開く。押したときの処理は schedule-view.js）。表示の切り替えは工程表の欄にある。
// 面積と本数は、今日ある区画と畝
export function renderWholeHead() {
  const today = localToday();
  const s = state();
  const blocks = s.blocks.filter((block) => existsOn(block.start_date, block.end_date, today));
  const live = s.beds.filter((bed) => existsOn(bed.start_date, bed.removed_on, today));
  const summary = summarize({ ...s, beds: s.beds, logs: s.logs || [] });
  const text = `区画 ${blocks.reduce((sum, block) => sum + polygonArea(block.shape), 0).toFixed(1)} ㎡・畝 ${live.length} 本`;
  const info = summary.crops.length
    ? `<button type="button" class="text-btn detail-info detail-summary-btn" data-act="summary" aria-expanded="${summaryOpen}" title="苗・肥料・収量の集計を開きます">${escapeHtml(text)} ${summaryOpen ? "▾" : "▸"}</button>`
    : `<span class="muted detail-info">${escapeHtml(text)}</span>`;
  draw(
    $("blockHead"),
    `<div class="detail-head${stacked.blockHead ? " is-stacked" : ""}"><div class="detail-side is-prev"></div>` +
      `<div class="detail-center"><div class="detail-title"><h2>全体</h2>${info}</div>` +
      '<div class="detail-actions"><button type="button" class="primary-btn" data-whole="record">＋ 作業を入力</button></div></div>' +
      '<div class="detail-side is-next"></div></div>'
  );
  $("blockSummary").hidden = !summaryOpen || !summary.crops.length;
  fitHead("blockHead");
}

function headHtml(c, active, rootId = "plantingBody") {
  const { prev, next } = neighbours(c);
  let title;
  let info = "";
  if (c.planting) {
    const many = state().plantings.filter((item) => item.bed_id === c.bed.id).length > 1;
    title = `${c.block.name} 畝${c.bed.seq} ${c.planting.crop_name || ""}${many ? `（作付 ${c.planting.seq}）` : ""}`;
    const crop = state().crops.find((item) => item.id === c.planting.crop_id);
    const mulch = c.planting.mulch ?? crop?.mulch;
    // 畝＋通路の面積。作付が始まる日に区画にある畝で分ける（収量の見込みと同じ。revenue-view.js の plantingAreaOf）
    const area = plantingAreaOf(c.planting);
    // 収穫完了予定日は、作付の収穫の計画と、区画の収穫の計画（その日に区画にある作付の分）を合わせて見る
    const end = harvestEnd(withBlockShares(state()).works.filter((work) => work.planting_id === c.planting.id));
    // 苗数は、「区画と畝」の図と同じく、畝の寸法と株間・条数から計算する。株間・条数は、定植・播種の実績があればその値
    // （品目を登録していない作付には出さない）
    const fertilizer = crop && state().fertilizers.find((item) => item.id === crop.fertilizer_id);
    const seedlings = crop ? plantingNumbers(c.bed.shape, crop, fertilizer, plantingSpec(c.planting, crop, state().logs || [])).seedlings : null;
    const time = timeAllocation()?.plantings.get(c.planting.id);
    info = [
      mulch ? "マルチ" : "裸地",
      area ? `畝＋通路 ${area.toFixed(1)} ㎡` : "",
      seedlings !== null ? `苗 ${seedlings.toLocaleString("ja-JP")}` : "",
      end ? `収穫完了予定 ${formatDay(end)}` : "",
      time ? `作業時間 ${formatMinutes(time.direct + time.fromBlock)}${time.fromBlock ? `（うち区画の作業から ${formatMinutes(time.fromBlock)}）` : ""}` : "",
    ]
      .filter(Boolean)
      .join("・");
  } else {
    title = c.block.name;
  }
  // 前後の作付（区画）へは、日記の「‹ 前の日」「次の日 ›」と同じ、文字だけのボタン
  const go = (item, arrow) =>
    item
      ? `<button type="button" class="text-btn detail-go" data-act="go" data-kind="${item.kind}" data-id="${item.id}">${arrow === "prev" ? "‹ " : ""}${escapeHtml(item.label)}${arrow === "next" ? " ›" : ""}</button>`
      : "";
  // 実際に使うプランでなくても出す（工程の計画は、どのプランでも直せる）
  const recordButton = '<button type="button" class="primary-btn" data-act="record">＋ 作業を入力</button>';
  // 作付からは「＋ 作業を入力」が実績のタブで開くので、作付そのもの（足す・消す・品目・並べ直し）を直す入口を別に置く
  const editButton = c.planting ? '<button type="button" class="chip-btn" data-act="edit-planting">作付を直す</button>' : "";
  const actions = diaryButtonHtml(c, active) + editButton + recordButton;
  // 名前を真ん中に、前後のボタンを両側に置く。入力と日記のボタンは、名前の右隣に置いて 1 行に収まればそこに、
  // 収まらなければ名前の下の行に置く（fitHead が測って is-stacked を付ける）
  return (
    `<div class="detail-head${stacked[rootId] ? " is-stacked" : ""}">` +
    `<div class="detail-side is-prev">${go(prev, "prev")}</div>` +
    `<div class="detail-center"><div class="detail-title"><h2>${escapeHtml(title)}</h2>` +
    `${c.planting ? (info ? `<span class="muted detail-info">${escapeHtml(info)}</span>` : "") : blockInfoHtml(c)}</div>` +
    (actions ? `<div class="detail-actions">${actions}</div>` : "") +
    `</div><div class="detail-side is-next">${go(next, "next")}</div></div>`
  );
}

const tableNote = (mode) =>
  ({
    plan: "計画の作業です。日付を押すと、計画を直す窓を開きます。",
    act: "実績だけです。日付を押すと、実績を直す窓を開きます。",
  })[mode];

// 作付の詳細では、作付そのもの（足す・消す・品目）を直す場所も書く。日付から開く窓は作業 1 つしか直せず、
// detour-test で、作付を消す・品目を替えるよう頼まれた Jev が日付の窓を開け閉めして止まった（2026-12-18 の g6・g8・g9）
const PLANTING_EDIT_NOTE = "作付を足す・消す、品目を替えるときは、「作付を直す」で工程の計画を開きます。";
const plantingNote = (mode) => [tableNote(mode), PLANTING_EDIT_NOTE].filter(Boolean).join("");

// 工程の小さな図。作業の種類ごとの行に、計画の帯と実績の帯を重ねる。作業のない期間は詰める
function timelineHtml(c, mode, actuals) {
  const showPlan = mode !== "act";
  const showActual = mode !== "plan";
  const today = localToday();
  const laneOf = (work) => (work.block_id ? "block" : work.work_type);
  const lanes = new Map();
  const add = (key, bar) => {
    if (!lanes.has(key)) {
      lanes.set(key, []);
    }
    lanes.get(key).push(bar);
  };
  if (showPlan) {
    c.works
      .filter((work) => work.plan_start && work.plan_end)
      .forEach((work) => add(laneOf(work), { type: work.work_type, start: work.plan_start, end: work.plan_end, plan: true, cancelled: Boolean(work.cancelled_on) }));
  }
  if (showActual) {
    const blockSpans = c.blockWorks || c.planting ? actualSpans(c.blockWorks || [], c.blockMatches, actuals) : [];
    const ownSpans = c.planting
      ? actualSpans(c.ownWorks, (item) => item.planting_id === c.planting.id, actuals)
      : actualSpans(c.works, blockTarget(c.block.id), actuals);
    blockSpans.forEach((span) => add("block", { ...span, plan: false }));
    ownSpans.forEach((span) => add(c.planting ? span.type : "block", { ...span, plan: false }));
  }
  const bars = [...lanes.values()].flat();
  const axis = compressedAxis([...bars.map((bar) => [bar.start, bar.end]), [today, today]], { minGap: MIN_GAP_DAYS });
  if (!bars.length || !axis) {
    return '<h2>工程</h2><p class="muted">日付の入った計画や実績がまだありません。</p>';
  }
  const pct = (units) => `${((units / axis.total) * 100).toFixed(3)}%`;
  const span = (start, end) => `left:${pct(axis.x(start))};width:${pct(axis.x(end) + 1 - axis.x(start))}`;
  const both = mode === "both";
  const order = (state().allWorkTypes || state().workTypes).map((type) => type.code);
  const keys = [...lanes.keys()].sort((a, b) => (a === "block" ? -1 : b === "block" ? 1 : order.indexOf(a) - order.indexOf(b)));
  const breaks = axis.breaks.map((item) => `<span class="tl-break" style="left:${pct(item.x)};width:${pct(item.width)}"></span>`).join("");
  const todayLine = `<span class="tl-today" style="left:${pct(axis.x(today))}"></span>`;
  const rows = keys
    .map((key) => {
      const content = lanes
        .get(key)
        .map((bar) => {
          const cls = bar.plan ? `tl-plan${both ? " is-both" : ""}${bar.cancelled ? " is-cancelled" : ""}` : `tl-actual${both ? " is-both" : ""}${bar.open ? " is-open" : ""}`;
          const tip = `${anyTypeLabel(bar.type)}（${bar.plan ? "計画" : "実績"}） ${rangeText(bar.start, bar.end)}`;
          return `<span class="${cls}" title="${escapeHtml(tip)}" style="${span(bar.start, bar.end)};background:${WORK_COLORS[bar.type] || "#888"}"></span>`;
        })
        .join("");
      return `<div class="tl-row"><span class="tl-label">${escapeHtml(key === "block" ? "区画の作業" : anyTypeLabel(key))}</span><div class="tl-track">${breaks}${todayLine}${content}</div></div>`;
    })
    .join("");
  const ticks = axis.ticks.map((tick) => `<span style="left:${pct(tick.x)}">${shortDay(tick.day)}</span>`).join("");
  const gapLabels = axis.breaks.map((item) => `<span style="left:${pct(item.x)};width:${pct(item.width)}">${item.days} 日</span>`).join("");
  const legend = [
    showPlan ? `<span><span class="tl-key tl-plan${both ? " is-both" : ""}"></span>計画</span>` : "",
    showActual ? `<span><span class="tl-key tl-actual${both ? " is-both" : ""}"></span>実績</span>` : "",
    '<span><span class="tl-key tl-break"></span>作業のない期間（詰めて表示）</span>',
    '<span><span class="tl-key tl-today-key"></span>今日</span>',
  ].join("");
  return (
    `<h2>工程</h2><div class="timeline"><div class="tl-row tl-axis"><span class="tl-label"></span><div class="tl-track tl-ticks">${ticks}</div></div>` +
    `${rows}<div class="tl-row tl-axis"><span class="tl-label"></span><div class="tl-track tl-gaps">${gapLabels}</div></div></div>` +
    `<div class="tl-legend">${legend}</div>`
  );
}

// 計画との差。実績に合わせて後ろを並べ直すボタン。
// 定植・播種の仕様と品目の設定値との違いは、作業の表の行に書く（cropNote）
function diffHtml(c, actuals) {
  const parts = [];
  const shift = shiftAfterActual(c.planting ? c.ownWorks : c.works, actuals);
  if (shift?.works.length) {
    const way = shift.days > 0 ? `${shift.days} 日後ろ` : `${-shift.days} 日前`;
    parts.push(
      `<p>最後に終わった作業が、計画より ${Math.abs(shift.days)} 日${shift.days > 0 ? "遅れ" : "早く"}ました。後ろの作業 ${shift.works.length} 件を ${way}へずらせます（${escapeHtml(anyTypeLabel(shift.works[0].work_type))}が ${shortDay(shift.works[0].plan_start)} から）。作業どうしの間隔は変わりません。</p>` +
        '<button type="button" class="chip-btn" data-act="reschedule">後ろを実績に合わせて並べ直す</button>'
    );
  }
  return parts.length ? `<section class="panel detail-diff"><h2>計画との差</h2>${parts.join("")}</section>` : "";
}

// 作業の表。計画の作業と、それにつながる記録を同じ行に、計画にない作業の記録は別の行に並べる
function tableHtml(c, mode, actuals, logs) {
  const today = localToday();
  const showPlan = mode !== "act";
  const showActual = mode !== "plan";
  const entries = [];
  for (const work of c.works) {
    const linked = logs.filter((log) => log.targets.some((item) => item.work_id === work.id)).sort((a, b) => a.date.localeCompare(b.date));
    const actual = actuals.get(work.id);
    if (!showPlan && !actual && !work.cancelled_on) {
      continue;
    }
    // 並べる日は、実績があれば実績の日、なければ計画の日（実績の行と、計画にない実績の行が、日付の順に並ぶように）。
    // 実績を出さない表示（計画だけ）では、計画の日
    const done = showActual ? actual : null;
    const key = done?.start || work.plan_start || "9999-12-31";
    const end = done ? done.end || done.last : work.plan_end || work.plan_start;
    entries.push({ work, linked, actual, key, end });
  }
  if (showActual) {
    for (const log of logs) {
      if (log.targets.some((item) => !item.work_id && c.matches(item))) {
        entries.push({ log, key: log.date, end: logEnd(log) });
      }
    }
  }
  entries.sort((a, b) => a.key.localeCompare(b.key));
  if (!entries.length) {
    return '<p class="muted">計画も実績もまだありません。</p>';
  }
  // 気温・降水量の列は、定植・播種の日が決まり、観測所を選んであり、実績を出しているときだけ
  const showWeather = showActual && Boolean(wx?.planted && wx.configured);
  const cols = 1 + (showPlan ? 1 : 0) + (showActual ? 1 : 0) + (mode === "both" ? 1 : 0) + (showWeather ? 1 : 0);
  const head =
    `<tr><th>作業</th>${showPlan ? "<th>計画</th>" : ""}${showActual ? "<th>実績</th>" : ""}${mode === "both" ? "<th>ずれ</th>" : ""}` +
    `${showWeather ? '<th>気温・降水量<br><span class="muted">その日／定植からの積算</span></th>' : ""}</tr>`;
  const rows = [];
  let previousEnd = null;
  let todayShown = false;
  for (const entry of entries) {
    if (!todayShown && entry.key > today && entry.key !== "9999-12-31") {
      rows.push(`<tr class="detail-gap is-today"><td colspan="${cols}">今日 ${formatDay(today)}</td></tr>`);
      todayShown = true;
    } else if (previousEnd && entry.key !== "9999-12-31" && diffDays(previousEnd, entry.key) - 1 >= MIN_GAP_DAYS) {
      rows.push(`<tr class="detail-gap"><td colspan="${cols}">作業のない期間 ${diffDays(previousEnd, entry.key) - 1} 日</td></tr>`);
    }
    if (entry.end && entry.end !== "9999-12-31" && (!previousEnd || entry.end > previousEnd)) {
      previousEnd = entry.end;
    }
    // 気温・降水量は、作業を終えた日（つながる記録が複数あれば最後の記録の終えた日）の値
    const last = entry.log || entry.linked?.at(-1);
    const date = last ? logEnd(last) : null;
    rows.push((entry.work ? workRow(c, entry, mode, today) : logRow(c, entry.log, mode)).replace("</tr>", `${showWeather ? wxCell(date) : ""}</tr>`));
  }
  return `<div class="table-scroll"><table class="work-table detail-table"><thead>${head}</thead><tbody>${rows.join("")}</tbody></table></div>`;
}

// 作業の欄。株の手入れ・その他は中身も添える（spec は実績の仕様か、計画の予定の中身）
const typeCell = (type, tag, spec) =>
  `<td><span class="swatch" style="background:${WORK_COLORS[type] || "#888"}"></span><strong>${escapeHtml(workName(anyTypeLabel(type), spec))}</strong>${tag ? `<br><span class="muted">${escapeHtml(tag)}</span>` : ""}</td>`;

// 実績の中身の行（HTML）。農薬は名前の後ろにアイコンを付ける
function logLines(log) {
  return [escapeHtml(specText(log.work_type, log.spec)), ...(log.inputs || []).map(inputHtml), escapeHtml(log.note)].filter(Boolean);
}

function logLink(log) {
  const days = logEnd(log) > log.date ? `${formatDay(log.date)}〜${formatDay(logEnd(log))}` : formatDay(log.date);
  return `<a href="#" data-log="${log.id}">${days}</a>${log.finishes ? '<span class="log-done">完了</span>' : ""}`;
}

function workRow(c, { work, linked, actual }, mode, today) {
  const showPlan = mode !== "act";
  const showActual = mode !== "plan";
  const tag = work.block_id && c.planting ? `${c.block.name}の作業` : "";
  const planLines = [work.note, work.work_type === "plant" && c.planting ? plannedSpecText(c.planting) : ""].filter(Boolean);
  const planCell = showPlan
    ? `<td class="detail-plan" data-plan="${work.id}"><a href="#" data-plan-edit="${work.id}">${work.plan_start ? rangeText(work.plan_start, work.plan_end) : "日付なし"}</a>` +
      planLines.map((line) => `<br><span class="detail-line">${escapeHtml(line)}</span>`).join("") +
      (work.work_type === "plant" && c.planting ? cropNote(c, plannedSpec(c.planting), "計画") : "") +
      "</td>"
    : "";
  let actualCell = "";
  if (showActual) {
    if (work.cancelled_on) {
      actualCell =
        `<td><button type="button" class="detail-badge is-cancelled-badge" data-uncancel="${work.id}" title="押すと、取りやめを元に戻せます">取りやめ</button>` +
        `<span class="muted"> ${formatDay(work.cancelled_on)}${work.cancel_note ? `・${escapeHtml(work.cancel_note)}` : ""}</span></td>`;
    } else if (linked.length) {
      actualCell =
        "<td>" +
        linked
          .map((log) => `${logLink(log)}${logLines(log).map((line) => `<br><span class="detail-line">${line}</span>`).join("")}${logNote(c, log)}`)
          .join("<br>") +
        (actual && !actual.end ? '<br><span class="log-going">作業中</span>' : "") +
        `<br><button type="button" class="text-btn danger detail-revert" data-revert="${work.id}" title="実績を削除して、未完了の計画に戻します">計画に戻す</button>` +
        "</td>";
    } else if (work.plan_end && work.plan_end < today) {
      actualCell = '<td><span class="detail-badge is-missing">未実施</span></td>';
    } else {
      actualCell = '<td class="muted">－</td>';
    }
  }
  const gapCell = mode === "both" ? `<td class="detail-gap-cell">${escapeHtml(work.cancelled_on ? "" : dayGap(work, actual))}</td>` : "";
  return `<tr>${typeCell(work.work_type, tag, work.detail?.spec)}${planCell}${actualCell}${gapCell}</tr>`;
}

// 定植・播種の記録の仕様が、品目の設定値と違えば、その行（HTML）
const logNote = (c, log) => (log.work_type === "plant" ? cropNote(c, log.spec, "実績") : "");

function logRow(c, log, mode) {
  const showPlan = mode !== "act";
  const lines =
    logLines(log)
      .map((line) => `<br><span class="detail-line">${line}</span>`)
      .join("") + logNote(c, log);
  return `<tr>${typeCell(log.work_type, "計画にない実績", log.spec)}${showPlan ? '<td class="muted">－</td>' : ""}<td>${logLink(log)}${lines}</td>${mode === "both" ? "<td></td>" : ""}</tr>`;
}

// ---- 操作 ----

// 計画の日付を押したとき、計画を直す窓を開く。管理作業（防除など）の計画は、実際に使うプランなら入力の窓（計画を直す）で、
// 中身や対象まで直せる。工程の作業（畝立て、定植など）は、開始日、終了日、メモを直す
function openWorkPlanEditor(work, t = target) {
  if (isManagement(work.work_type) && isActivePlan()) {
    openPlanEditor(work);
    return;
  }
  const c = context(t);
  const place = c ? `${c.block.name}${c.bed && !work.block_id ? ` 畝${c.bed.seq}` : ""}` : "";
  const name = workName(anyTypeLabel(work.work_type), work.detail?.spec);
  const box = document.createElement("dialog");
  box.className = "notice plan-edit";
  draw(
    box,
    `<h3>計画を直す</h3><p class="muted">${escapeHtml(place)}の${escapeHtml(name)}</p>` +
    `<div class="form-grid"><label>開始日<input type="date" data-k="start" value="${work.plan_start || ""}" /></label>` +
    `<label>終了日<input type="date" data-k="end" value="${work.plan_end || ""}" /></label></div>` +
    `<label>メモ<textarea data-k="note" rows="2">${escapeHtml(work.note || "")}</textarea></label>` +
    `<p class="muted">開始日を変えると、日数を保って終了日も動きます。</p>` +
    '<p class="error" data-k="error"></p>' +
    '<div class="row"><button type="button" class="text-btn" data-action="cancel">キャンセル</button><button type="button" class="primary-btn" data-action="save">直す</button></div>'
  );
  document.body.append(box);
  const field = (key) => box.querySelector(`[data-k="${key}"]`);
  // 開始日を変えたら、日数を保って終了日も動かす（日程の画面の表と同じ）
  const days = work.plan_start && work.plan_end ? diffDays(work.plan_start, work.plan_end) : 0;
  field("start").addEventListener("change", () => {
    if (field("start").value) {
      field("end").value = addDays(field("start").value, days);
    }
  });
  box.addEventListener("click", async (event) => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (action === "cancel") {
      box.close();
    } else if (action === "save") {
      // 開始日だけなら 1 日の作業にする。終了日だけと、終了日が開始日より前は保存しない（schedule.js の settleDates、dateError）
      const { plan_start: start, plan_end: end } = settleDates(field("start").value, field("end").value);
      const note = field("note").value.trim();
      const invalid = dateError(start, end);
      if (invalid) {
        field("error").textContent = invalid;
        return;
      }
      const before = { plan_start: work.plan_start, plan_end: work.plan_end, note: work.note };
      const dated = start !== work.plan_start || end !== work.plan_end;
      const noted = note !== (work.note || "");
      if (!dated && !noted) {
        box.close();
        return;
      }
      Object.assign(work, { plan_start: start, plan_end: end, note });
      try {
        await state().store.upsert("works", [work]);
        if (dated) {
          record({
            kind: "work.date",
            target: ["work", work.id],
            text: `${place}の「${name}」の日付を変更`,
            before: before.plan_start ? rangeText(before.plan_start, before.plan_end) : "日付なし",
            after: start ? rangeText(start, end) : "日付なし",
          });
        }
        if (noted) {
          record({ kind: "work.note", target: ["work", work.id], text: `${place}の「${name}」のメモを変更`, before: before.note || "空", after: note || "空" });
        }
        ctx.setStatus("計画を直しました");
        box.close();
      } catch (error) {
        Object.assign(work, before);
        field("error").textContent = `直せませんでした: ${error.message}`;
        return;
      }
      ctx.refresh();
    }
  });
  box.addEventListener("close", () => box.remove());
  box.showModal();
}

async function reschedule(t = target) {
  const c = context(t);
  if (!c) {
    return;
  }
  const shift = shiftAfterActual(c.planting ? c.ownWorks : c.works, currentActuals());
  const moved = shift?.works || [];
  if (!moved.length) {
    return;
  }
  for (const row of moved) {
    const live = state().works.find((work) => work.id === row.id);
    Object.assign(live, { plan_start: row.plan_start, plan_end: row.plan_end });
  }
  try {
    await state().store.upsert(
      "works",
      moved.map((row) => state().works.find((work) => work.id === row.id))
    );
    const name = c.planting ? `${c.block.name} 畝${c.bed.seq}（${c.planting.crop_name}）` : c.block.name;
    record({
      kind: "work.reschedule",
      target: [c.planting ? "planting" : "block", t.id],
      text: `${name}の後ろの作業 ${moved.length} 件を、実績に合わせて ${Math.abs(shift.days)} 日${shift.days > 0 ? "後ろ" : "前"}へずらした`,
    });
    ctx.setStatus("並べ直しました");
  } catch (error) {
    notify(`並べ直せませんでした: ${error.message}`);
  }
  ctx.refresh();
}

function onClick(event) {
  // 確認が必要な点の行: 日程の画面で、その区画か作付の作業を開く
  const problem = event.target.closest(".problem-list li[data-id]");
  if (problem) {
    openProblemTarget(problem.dataset.kind, problem.dataset.id);
    return;
  }
  const el = event.target.closest("[data-act], [data-log], [data-plan-edit], [data-uncancel], [data-revert], [data-gantt-mode], [data-plan]");
  if (!el) {
    return;
  }
  // 日程の画面の区画の頭と「区画の作業の計画と実績」で押したときは、その区画が相手
  const inBlock = ["blockHead", "blockRecord"].includes(event.currentTarget.id);
  const t = inBlock ? { kind: "block", id: recordBlockId } : target;
  if (el.dataset.ganttMode) {
    setGanttMode(el.dataset.ganttMode);
    // 表示は工程表と共有する。日程の画面で押したときは、工程表も描き直す
    if (inBlock) {
      ctx.refresh();
    } else {
      renderPlantingDetail();
    }
    return;
  }
  if (el.dataset.log) {
    event.preventDefault();
    const log = (state().logs || []).find((item) => item.id === el.dataset.log);
    if (log) {
      openLogEditor(log);
    }
    return;
  }
  if (el.dataset.planEdit) {
    event.preventDefault();
    const work = state().works.find((item) => item.id === el.dataset.planEdit);
    if (work) {
      openWorkPlanEditor(work, t);
    }
    return;
  }
  if (el.dataset.uncancel) {
    const work = state().works.find((item) => item.id === el.dataset.uncancel);
    if (work) {
      uncancelWork(work);
    }
    return;
  }
  if (el.dataset.revert) {
    const work = state().works.find((item) => item.id === el.dataset.revert);
    if (work) {
      revertWorks([work]);
    }
    return;
  }
  if (el.dataset.plan) {
    // 計画の欄: その作業の区画か作付の工程の計画を、窓で開く
    const work = state().works.find((item) => item.id === el.dataset.plan);
    if (work) {
      openProcessPlan(work.block_id ? "block" : "planting", work.block_id || work.planting_id);
    }
    return;
  }
  const act = el.dataset.act;
  if (act === "go" && el.dataset.kind === "block") {
    // 隣の区画へ: 日程の画面でその区画を開く（履歴は積まない）
    ctx.openInSchedule("block", el.dataset.id);
    ctx.showView("schedule", { history: "replace" });
    window.scrollTo(0, 0);
  } else if (act === "summary") {
    // 苗・肥料・収量の集計の出し入れ
    summaryOpen = !summaryOpen;
    $("blockSummary").hidden = !summaryOpen;
    // 見込みの列は、窓を出しているときだけ計算するので、出したら描き直す（schedule-view.js の renderSummary）
    if (summaryOpen) {
      renderSummary();
    }
    el.setAttribute("aria-expanded", summaryOpen);
    el.textContent = el.textContent.replace(/[▸▾]$/, summaryOpen ? "▾" : "▸");
  } else if (act === "go") {
    // 隣の作付へは、履歴を積まずに URL を置き換える（戻るボタンで、日程にすぐ戻れるように）
    history.replaceState({ fieldPlanView: "planting" }, "", `#detail/${el.dataset.kind}/${el.dataset.id}`);
    openPlantingDetail(el.dataset.kind, el.dataset.id);
    renderPlantingDetail();
    window.scrollTo(0, 0);
  } else if (act === "diary") {
    const c = context(t);
    if (c) {
      openDiary(c);
    }
  } else if (act === "forecast") {
    openLogEditor(null, { plantingId: t.id, tab: "forecast" });
  } else if (act === "record") {
    // 作付からは実績のタブで開く。区画からは、日程の表示に合わせる: 「計画」を見ているときは工程の計画のタブ、
    // 「実績」「計画と実績」を見ているときは実績のタブ（区画を対象に入れる）。実績の表示で押しても工程の計画で開き、
    // 区画の作業（畝立ての前）を直す所に迷い込んでいた（detour-test の g3。2026-12-18）
    openLogEditor(null, t.kind !== "block" ? { plantingId: t.id } : ganttMode() === "plan" ? { blockId: t.id, tab: "process" } : { blockId: t.id });
  } else if (act === "edit-planting") {
    // 作付を直すは、この作付の畝を相手に、工程の計画のタブで開く。作付の詳細の「＋ 作業を入力」は記録の入口のまま
    // （docs/decisions.md の 2026-12-20）
    openLogEditor(null, { plantingId: t.id, tab: "process" });
  } else if (act === "reschedule") {
    reschedule(t);
  }
}

export function initPlantingView(context) {
  ctx = context;
  $("plantingBody").addEventListener("click", onClick);
  $("blockRecord").addEventListener("click", onClick);
  $("blockHead").addEventListener("click", onClick);
  // 幅が変わったら（ウィンドウの大きさ、スマホの向き）、頭が 1 行に収まるかを測り直す
  for (const rootId of ["plantingBody", "blockHead"]) {
    let width = 0;
    new ResizeObserver(([entry]) => {
      if (Math.round(entry.contentRect.width) !== width) {
        width = Math.round(entry.contentRect.width);
        fitHead(rootId);
      }
    }).observe($(rootId));
  }
  // 書体を読み終えたとき（文字の幅が変わる。boot.js）も、出ている頭を測り直す。隠れている頭は測れない（出たときに上で測る）
  document.fonts?.addEventListener("loadingdone", () => {
    for (const rootId of ["plantingBody", "blockHead"]) {
      if ($(rootId).offsetParent) {
        fitHead(rootId);
      }
    }
  });
}
