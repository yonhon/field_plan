// 「台帳」の画面。品目ごとの設定値、工程作業日数（作業の種類と目安の日数。描くのは schedule-view.js の renderTypes）、
// 肥料の銘柄を、サブタブに分けて登録する。どれもすべての圃場とプランで共通。品目と肥料の表は、見出しで並べ替え、行の「＋」で下に行を足す。
import { confirmDelete, notify, notifySaveFailed } from "./dialog.js";
import { record } from "./journal.js";
import { draw } from "./draw.js";
import { escapeHtml } from "./html.js";
import { CLOSE_ICON, PLUS_ICON } from "./icons.js";
import { rankMarketItems } from "./revenue.js";
import { loadMarket, marketItems } from "./revenue-view.js";
import { nextSort, orderRows } from "./table-sort.js";
import { MAX_DAYS } from "./schedule.js";

const $ = (id) => document.getElementById(id);
// [列の名前, 見出し, 入力の種類]。int は整数、number は小数、check はチェック、fertilizer は肥料の選択
const CROP_FIELDS = [
  ["name", "品目", "text"],
  ["variety", "品種", "text"],
  ["bed_width_cm", "畝幅（cm）", "int"],
  ["aisle_width_cm", "隙間（cm）", "int"],
  ["row_count", "条数", "int"],
  ["row_gap_cm", "条間（cm）", "int"],
  ["plant_gap_cm", "株間（cm）", "number"],
  ["staggered", "千鳥", "check"],
  ["mulch", "マルチ", "check"],
  ["n_kg_per_10a", "窒素（kg/10a）", "number"],
  ["fertilizer_id", "肥料", "fertilizer"],
  // "days" は日数の欄。整数で、上限は MAX_DAYS（大きすぎる日数で日付を足すと例外になる。#18）
  ["grow_days", "定植・播種から収穫開始まで（日）", "days"],
  ["harvest_days", "収穫の日数", "days"],
  // 収量と売上の見込み（revenue.js）。作付の値（「工程の計画」で入れる）があれば、そちらを使う
  ["yield_kg_per_10a", "収量（kg/10a）", "number"],
  ["yield_g_per_plant", "収量（g/株）", "number"],
  ["shippable_pct", "出荷率（%）", "pct"],
  ["price_yen_per_kg", "想定単価（円/kg・税抜き）", "number"],
  ["market_item_name", "市況での品目名", "market"],
  ["note", "メモ", "text"],
];
// 4 つ目が true の欄は、空にできない（DB の列が not null。空にしたら保存せず、元の値に戻す）
const FERTILIZER_FIELDS = [
  ["name", "銘柄", "text"],
  ["n_pct", "窒素（%）", "number", true],
  ["p_pct", "リン酸（%）", "number", true],
  ["k_pct", "カリ（%）", "number", true],
];

let ctx = null; // { state, setStatus, showView }

// 表ごとの並び。sort は見出しで選んだ並べ替え（null なら DB から読んだ名前の順）、placed は行の「＋」で足した行と、その上の行（table-sort.js）。
// 並びは DB に持たないので、開いているあいだだけ覚える。見出しを押して並べ替えると、足した行も並べ替えた場所に移る
const order = {
  crops: { sort: null, placed: [] },
  fertilizers: { sort: null, placed: [] },
};
const WHAT = { crops: "品目", fertilizers: "肥料" };

// 台帳のサブタブ。URL は #master/サブタブ。最後に開いたサブタブを、ブラウザーに覚える（台帳は圃場によらないので、圃場ごとではない）
export const MASTER_TABS = ["crops", "work-days", "fertilizers"];
const MASTER_TAB_KEY = "field_plan_master_tab";
let masterTab = (() => {
  try {
    const saved = localStorage.getItem(MASTER_TAB_KEY);
    return MASTER_TABS.includes(saved) ? saved : MASTER_TABS[0];
  } catch {
    return MASTER_TABS[0];
  }
})();

export const currentMasterTab = () => masterTab;

export function setMasterTab(tab) {
  if (!MASTER_TABS.includes(tab)) {
    return;
  }
  masterTab = tab;
  try {
    localStorage.setItem(MASTER_TAB_KEY, tab);
  } catch {
    // 覚えられなくても、いまの表示は変わらない
  }
  document.querySelectorAll("[data-mastertab]").forEach((button) => {
    const on = button.dataset.mastertab === tab;
    button.classList.toggle("is-on", on);
    button.setAttribute("aria-selected", String(on));
  });
  document.querySelectorAll("[data-masterpanel]").forEach((panel) => {
    panel.hidden = panel.dataset.masterpanel !== tab;
  });
}

async function run(action) {
  ctx.setStatus("保存中…");
  try {
    await action();
    ctx.setStatus("保存しました");
  } catch (error) {
    ctx.setStatus(`保存に失敗しました: ${error.message}`);
    notifySaveFailed(error);
  }
  renderCrops();
}

// 文字と選ぶ欄には、値の文字（.cell-value）も添える。スマホとタブレットの縦の幅では表を見るだけにするので、入力欄の代わりにこれを出し、
// 欄の中で折り返す（入力欄は折り返せず、長い品目名や肥料の銘柄が欄の幅で切れてしまう）
function cell(row, [key, , kind]) {
  const value = row[key];
  if (kind === "check") {
    return `<input type="checkbox" data-field="${key}"${value ? " checked" : ""} />`;
  }
  if (kind === "fertilizer") {
    const options = ctx.state.fertilizers
      .map((item) => `<option value="${item.id}"${item.id === value ? " selected" : ""}>${escapeHtml(item.name)}</option>`)
      .join("");
    const chosen = ctx.state.fertilizers.find((item) => item.id === value);
    return `<select data-field="${key}"><option value="">なし</option>${options}</select><span class="cell-value">${escapeHtml(chosen?.name || "")}</span>`;
  }
  if (kind === "text") {
    return `<input type="text" data-field="${key}" value="${escapeHtml(value)}" /><span class="cell-value">${escapeHtml(value || "")}</span>`;
  }
  if (kind === "market") {
    // 市況の品目名の候補。品目名に近いもの（ひらがなとカタカナをそろえて、同じ、含む）を先に並べる。まだ読んでいなければ候補なし
    const items = marketItems();
    const list = items
      ? `<datalist id="market-${row.id}">${rankMarketItems(row.name, items)
          .map((item) => `<option value="${escapeHtml(item.item_name)}">${escapeHtml(`${item.item_name}（${item.days} 日）`)}</option>`)
          .join("")}</datalist>`
      : "";
    return (
      `<input type="text" data-field="${key}" list="market-${row.id}" value="${escapeHtml(value || "")}" placeholder="例: なす" />${list}` +
      `<span class="cell-value">${escapeHtml(value || "")}</span>`
    );
  }
  const max = kind === "pct" ? ' max="100"' : kind === "days" ? ` max="${MAX_DAYS}"` : "";
  return `<input type="number" min="0"${max} step="${kind === "int" || kind === "days" ? 1 : "any"}" data-field="${key}" value="${value ?? ""}" />`;
}

// 並べ替えに使う値。肥料の列は、選んだ肥料の銘柄で並べる
function sortValue(row, key) {
  if (key === "fertilizer_id") {
    return ctx.state.fertilizers.find((item) => item.id === row[key])?.name ?? null;
  }
  return row[key];
}

// 見出しは押すと並べ替えるボタン。行の末に、下に行を足す「＋」と、行を消す「✕」（スマホでは表を見るだけなので出さない）
function table(storeTable, fields, rows) {
  const { sort, placed } = order[storeTable];
  const what = WHAT[storeTable];
  const head = fields
    .map(([key, label]) => {
      const dir = sort?.key === key ? sort.dir : 0;
      const aria = dir ? ` aria-sort="${dir > 0 ? "ascending" : "descending"}"` : "";
      const mark = dir ? `<span class="sort-mark" aria-hidden="true">${dir > 0 ? "▲" : "▼"}</span>` : "";
      return `<th${aria}><button type="button" class="sort-btn" data-sort="${key}">${label}${mark}</button></th>`;
    })
    .join("");
  const actions =
    `<td class="row-actions edit-only"><button type="button" class="text-btn" data-action="add" title="下に${what}を追加" aria-label="下に${what}を追加">${PLUS_ICON}</button>` +
    `<button type="button" class="text-btn danger" data-action="delete" title="この${what}を削除" aria-label="この${what}を削除">${CLOSE_ICON}</button></td>`;
  const body = rows.length
    ? orderRows(rows, { sort, placed, valueFor: sortValue })
        .map((row) => `<tr data-id="${row.id}">${fields.map((field) => `<td>${cell(row, field)}</td>`).join("")}${actions}</tr>`)
        .join("")
    : `<tr><td colspan="${fields.length + 1}" class="muted">${what}がまだありません。<button type="button" class="text-btn edit-only" data-action="add">${what}を追加</button></td></tr>`;
  return `<thead><tr>${head}<th class="edit-only"></th></tr></thead><tbody>${body}</tbody>`;
}

export function renderCrops() {
  if (!ctx) {
    return;
  }
  draw($("cropTable"), table("crops", CROP_FIELDS, ctx.state.crops));
  draw($("fertilizerTable"), table("fertilizers", FERTILIZER_FIELDS, ctx.state.fertilizers));
}

// 入力欄の値を、列に入れる値にする。数の欄が空なら null
function parse(input, kind) {
  if (kind === "check") {
    return input.checked;
  }
  if (kind === "text" || kind === "market") {
    return input.value.trim();
  }
  if (kind === "fertilizer") {
    return input.value || null;
  }
  if (input.value.trim() === "") {
    return null;
  }
  const value = Number(input.value);
  if ((kind === "pct" && value > 100) || (kind === "days" && value > MAX_DAYS)) {
    return undefined;
  }
  return Number.isFinite(value) && value >= 0 ? (kind === "int" || kind === "days" ? Math.round(value) : value) : undefined;
}

function unusedName(rows, base) {
  let name = base;
  for (let n = 2; rows.some((row) => row.name === name); n += 1) {
    name = `${base} ${n}`;
  }
  return name;
}

// 1 つの欄の値を保存する。変更の記録には、変える前と後の値を、読める形で書く
function saveValue(storeTable, row, field, value) {
  const shown = (item) =>
    field[2] === "check"
      ? item ? "あり" : "なし"
      : field[2] === "fertilizer"
        ? ctx.state.fertilizers.find((entry) => entry.id === item)?.name || "なし"
        : item === null || item === "" ? "空" : item;
  const what = storeTable === "crops" ? "品目" : "肥料";
  record({
    kind: `${storeTable}.${field[0]}`,
    target: [storeTable === "crops" ? "crop" : "fertilizer", row.id],
    plan: false,
    text: field[0] === "name" ? `${what}の名前を変更` : `${what}「${row.name}」の${field[1]}を変更`,
    before: shown(row[field[0]]),
    after: shown(value),
  });
  row[field[0]] = value;
  run(async () => {
    await ctx.state.store.upsert(storeTable, [row]);
    // 品目の名前を変えたら、作付に写してある名前も合わせる
    if (storeTable === "crops" && field[0] === "name") {
      const plantings = ctx.state.plantings.filter((planting) => planting.crop_id === row.id);
      plantings.forEach((planting) => {
        planting.crop_name = value;
      });
      await ctx.state.store.upsert("plantings", plantings);
    }
    // 市況での品目名を変えたら、その品目名の市況を読む（読み終えたら、見込みを描き直す）
    if (storeTable === "crops" && field[0] === "market_item_name") {
      loadMarket();
    }
  });
}

function bind(tableId, storeTable, fields, rowsOf, afterDelete) {
  $(tableId).addEventListener("change", (event) => {
    const row = rowsOf().find((item) => item.id === event.target.closest("tr[data-id]")?.dataset.id);
    const field = fields.find(([key]) => key === event.target.dataset.field);
    if (!row || !field) {
      return;
    }
    const value = parse(event.target, field[2]);
    if (value === undefined || (field[0] === "name" && !value) || (field[3] && value === null)) {
      notify(field[0] === "name" ? "名前を入れてください。" : value === null ? "数を入れてください。" : field[2] === "pct" ? "0 から 100 までの数を入れてください。" : field[2] === "days" ? `0 から ${MAX_DAYS} までの日数を入れてください。` : "0 以上の数を入れてください。");
      renderCrops();
      return;
    }
    saveValue(storeTable, row, field, value);
  });
  $(tableId).addEventListener("click", (event) => {
    const sortKey = event.target.closest("[data-sort]")?.dataset.sort;
    if (sortKey) {
      order[storeTable].sort = nextSort(order[storeTable].sort, sortKey);
      order[storeTable].placed = [];
      renderCrops();
      return;
    }
    const action = event.target.closest("[data-action]")?.dataset.action;
    const id = event.target.closest("tr[data-id]")?.dataset.id ?? null;
    if (action === "add") {
      addRow(storeTable, id);
    } else if (id && action === "delete") {
      afterDelete(rowsOf().find((item) => item.id === id));
    }
  });
}

// 新しい行の初めの値
function newRow(storeTable) {
  const { state } = ctx;
  if (storeTable === "fertilizers") {
    return { id: crypto.randomUUID(), name: unusedName(state.fertilizers, "新しい肥料"), n_pct: 0, p_pct: 0, k_pct: 0 };
  }
  return {
    id: crypto.randomUUID(),
    name: unusedName(state.crops, "新しい品目"),
    variety: "",
    bed_width_cm: 70,
    aisle_width_cm: 60,
    row_count: null,
    row_gap_cm: null,
    plant_gap_cm: null,
    staggered: false,
    mulch: false,
    n_kg_per_10a: null,
    fertilizer_id: null,
    grow_days: null,
    harvest_days: null,
    note: "",
  };
}

// 行を足す。after の行（null なら表の末）のすぐ下に出し、名前の欄を選んでおく（そのまま名前を打てる）
async function addRow(storeTable, after) {
  const row = newRow(storeTable);
  const singular = storeTable === "crops" ? "crop" : "fertilizer";
  if (after) {
    order[storeTable].placed.push({ id: row.id, after });
  }
  await run(async () => {
    await ctx.state.store.upsert(storeTable, [row]);
    ctx.state[storeTable].push(row);
    record({ kind: `${storeTable}.add`, target: [singular, row.id], plan: false, text: `${WHAT[storeTable]}「${row.name}」を追加` });
  });
  document.querySelector(`#${storeTable === "crops" ? "cropTable" : "fertilizerTable"} tr[data-id="${row.id}"] [data-field="name"]`)?.select();
}

export function initCrops(context) {
  ctx = context;
  const { state } = ctx;

  bind("cropTable", "crops", CROP_FIELDS, () => state.crops, async (crop) => {
    const used = state.plantings.filter((planting) => planting.crop_id === crop.id);
    if (!(await confirmDelete(`この品目を削除します。${used.length ? `このプランの作付 ${used.length} 件は、名前だけが残ります。` : ""}`, `品目「${crop.name}」`))) {
      return;
    }
    run(async () => {
      used.forEach((planting) => {
        planting.crop_id = null;
      });
      await state.store.upsert("plantings", used);
      record({ kind: "crops.delete", plan: false, text: `品目「${crop.name}」を削除` });
      await state.store.remove("crops", [crop.id]);
      state.crops = state.crops.filter((item) => item.id !== crop.id);
    });
  });
  bind("fertilizerTable", "fertilizers", FERTILIZER_FIELDS, () => state.fertilizers, async (fertilizer) => {
    const used = state.crops.filter((crop) => crop.fertilizer_id === fertilizer.id);
    if (!(await confirmDelete(`この肥料を削除します。${used.length ? `これを使っている品目 ${used.length} 件は、肥料なしになります。` : ""}`, `肥料「${fertilizer.name}」`))) {
      return;
    }
    run(async () => {
      used.forEach((crop) => {
        crop.fertilizer_id = null;
      });
      await state.store.upsert("crops", used);
      record({ kind: "fertilizers.delete", plan: false, text: `肥料「${fertilizer.name}」を削除` });
      await state.store.remove("fertilizers", [fertilizer.id]);
      state.fertilizers = state.fertilizers.filter((item) => item.id !== fertilizer.id);
    });
  });

  // サブタブを押したら、そのサブタブの URL で台帳を開き直す（履歴に積む）
  document.querySelector("#masterView .master-tabs").addEventListener("click", (event) => {
    const button = event.target.closest("[data-mastertab]");
    if (button && button.dataset.mastertab !== masterTab) {
      setMasterTab(button.dataset.mastertab);
      ctx.showView("master");
    }
  });
  setMasterTab(masterTab);
  // 台帳の画面で再読み込みすると、この準備の前に画面を開く（そのときは描けない）ので、ここで描く
  renderCrops();
}
