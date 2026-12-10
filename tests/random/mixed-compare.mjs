// 工程の計画と実績を混ぜて、同じ目的（作付と記録）を、3 つの選び方で解かせて比べる（試し）。決まりの手（mixed-model.mjs の toward）、
// Jev（候補ごとの確率を尋ね、いちばん高い手を選ぶ）、でたらめ（候補から等しく選ぶ）。planting-compare.mjs の混ぜた版。
// 最初の作付と記録も種から決め、決まりの手で作っておく。「近づく」は、決まりの手で目的に届くまでの手数が減ること。
// 操作のたびの確かめは mixed-goal.mjs と同じ（mixed-checker.mjs）。寄り道はしない。作付が同じまま 5 手続くか、同じ状態に 5 回戻ったら、
// 行き詰まりとして打ち切る。
// --view summary（既定）は、今の作付と記録を DB から作った要約で、--view screen は、工程の計画の窓（畝ごと）と、今日のタブの
// 実績の一覧に見えている文字で渡す。--view list は、作付は要約、実績は一覧の文字で渡す（一覧の書き方だけの効き目を見る）。
// --split-crop は、品目を選び直す手を、人と同じく 2 手に分ける（2026-12-10）。品目を選ぶと窓は開いたままで、次の問いでは、
// その窓に見えている文字（書き添えを含む）を足して渡し、候補を窓の中でできる手（保存する、作業を作り直して保存する、作付を消して
// 保存する、キャンセル）だけにする。保存の前の書き添えを読んで決めるかを見る。決まりの手は、まとめた 1 手のまま動く
// 普段の通しテストには入れない。Jev を呼ぶので、TypeSafe のキーが要る（docs/development.md の「操作を乱数で選んで流す」）。
// 実行: TYPESAFE_API_KEY=... node tests/random/mixed-compare.mjs [--seed 最初の種] [--seeds 種の数] [--steps 上限] [--view summary|screen]
//       [--drivers 決まり,Jev,でたらめ] [--split-crop] [--record ファイル] [--replay ファイル]
import { readFileSync, writeFileSync } from "node:fs";
import { DB_MODE, findChrome, openBrowser } from "../e2e/browser.mjs";
import { mixedChecker } from "./mixed-checker.mjs";
import { BEDS, OFFSETS, describe, expect, newTarget, reached, selectable, toward } from "./mixed-model.mjs";
import { CROPS, addDays, typesOf } from "./planting-model.mjs";
import { jevClient } from "./jev.mjs";
import { Finding, fail, openRecords, parseArgs, perform, randomTools, readOpenDialog, readProcessDialog, snapshot } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const FIRST = Number(args.seed ?? 1);
const SEEDS = Number(args.seeds ?? 3);
const STEPS = Number(args.steps ?? 40);
const DRIVERS = args.drivers ? String(args.drivers).split(",") : ["決まり", "Jev", "でたらめ"];
const VIEW = args.view ?? "summary";
if (!["summary", "list", "screen"].includes(VIEW)) {
  throw new Error("--view は summary、list、screen のどれかです");
}
const SPLIT = "split-crop" in args;
const UNSURE = 0.4;
const STUCK = 5;
const WINDOWS = ["2026-03-01", "2026-08-01"];
const windowOf = (iso) => (iso >= WINDOWS[1] ? 1 : 0);
const NAMES = { weed: "除草", spray: "防除", harvest: "収穫" };
const WORK_NAMES = { ridge: "畝立て", mulch: "マルチ張り", plant: "定植・播種", harvest: "収穫", residue: "残渣処理" };
const checker = mixedChecker();
// 画面の文字で渡すとき（--view screen と list）は、実績の日を、今日のタブの実績の一覧と同じ書き方（3/16（月））にする。一覧と目的・候補の書き方が違うと、
// Jev が突き合わせきれないかを確かめるため（2026-12-10）。作付の定植日は、窓の入力欄から読む文字と同じ 2026-03-16 のまま
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const recordDay = (iso) => {
  if (VIEW === "summary") {
    return iso;
  }
  const [year, month, day] = iso.split("-").map(Number);
  return `${month}/${day}（${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]}）`;
};

const replay = args.replay ? JSON.parse(readFileSync(args.replay, "utf8")) : null;
const recorded = [];

// 作付を、利用者に見える呼び方で（畝 1 の作付 2（別の菜、定植 2026-08-25））
function plantingNames(model) {
  return new Map(
    BEDS.flatMap((bed, k) => model.plantings[bed].map((item, j) => [item.id, `畝${k + 1}の作付 ${j + 1}（${item.crop}、定植 ${item.plant}）`]))
  );
}

// 目的の作付の日（定植日）と、目的の記録の日。候補の日に入れる
function targetDates(target) {
  const plants = Object.values(target.plantings).flatMap((list) => list.map((item) => item.plant));
  return [...new Set([...plants, ...WINDOWS.map((start) => addDays(start, 14))])].sort();
}

// 今の画面でできる操作の候補。行動の形（キーの順）は toward と同じにする（決まりの手を候補から探すため）
function candidates(model, target, now) {
  const list = [];
  const names = plantingNames(model);
  const dates = targetDates(target);
  BEDS.forEach((bed, k) => {
    const haves = model.plantings[bed];
    // 前の作付に、新しい作付が畝に入る日（定植の 10 日前とみる）より後の記録があれば、アプリは足すのを断る（logs.js の bedRemoval）
    const lastRecord = haves.length ? model.records.filter((item) => item.on === haves[0].id).map((item) => item.date).sort().at(-1) : null;
    const addable = (haves.length === 0 ? dates : haves.length === 1 && windowOf(haves[0].plant) === 0 ? dates.filter((d) => windowOf(d) === 1) : []).filter(
      (date) => !lastRecord || lastRecord < addDays(date, -10)
    );
    for (const crop of CROPS) {
      for (const date of addable) {
        list.push({ action: { type: "process-add", bed, crop: crop.id, date }, text: `畝${k + 1}を選び、品目「${crop.name}」、定植・播種 ${date} で作付を追加して保存する` });
      }
    }
    haves.forEach((have, j) => {
      const which = names.get(have.id);
      const records = model.records.filter((item) => item.on === have.id).length;
      list.push({ action: { type: "process-delete", bed, planting: have.id }, text: `${which}を「この作付を削除」で消して保存する${records ? `（実績 ${records} 件も作付から外れる）` : ""}` });
      const range = haves.length === 2 ? dates.filter((d) => windowOf(d) === j) : dates;
      for (const date of range.filter((d) => d !== have.plant)) {
        list.push({ action: { type: "process-arrange", bed, planting: have.id, date }, text: `${which}を「並べ直す」で、定植・播種 ${date} を基準に並べ直して保存する` });
      }
      const other = CROPS.find((crop) => crop.name !== have.crop);
      if (SPLIT) {
        list.push({
          action: { type: "process-select", bed, planting: have.id, crop: other.id },
          text: `工程の計画の窓で、${which}の品目の欄で「${other.name}」を選ぶ（窓は開いたまま。保存するかは、そのあとに決める）`,
        });
      } else {
        list.push({ action: { type: "process-crop", bed, planting: have.id, crop: other.id }, text: `${which}の品目を「${other.name}」に選び直して保存する` });
      }
      if (!SPLIT) {
        list.push({
          action: { type: "process-rebuild", bed, planting: have.id, crop: other.id },
          text: `${which}の品目を「${other.name}」に選び直し、書き添えの「作業を「${other.name}」に合わせて作り直す」を押して保存する`,
        });
      }
      // 記録を足す。作付ごとの決まった日のうち、窓でその作付を選べるものだけ
      for (const [kind, offsets] of Object.entries(OFFSETS)) {
        for (const offset of offsets) {
          const date = addDays(have.plant, offset);
          if (!selectable(model, have.id, date, kind)) {
            continue;
          }
          const links = kind === "harvest" ? [[false, false], [true, false], [true, true]] : [[false, false]];
          for (const [link, finishes] of links) {
            const tail = link ? `、「計画の実績にする」に印を付け${finishes ? "、「この日で終わり」のまま" : "、「この日で終わり」の印を外して"}` : "";
            list.push({ action: { type: "log-add", kind, date, on: [have.id], link, finishes }, text: `今日のタブの「＋ 入力する」で、${recordDay(date)} の${NAMES[kind]}の実績を、${which}に入れて保存する${tail}` });
          }
        }
      }
    });
  });
  for (const record of model.records) {
    const which = `${recordDay(record.date)} の${NAMES[record.type] ?? record.type}の実績（${plantingNames(model).get(record.on) ?? "作付なし"}${record.linked ? "、計画の実績" : ""}${record.finishes ? "、この日で終わり" : ""}）`;
    list.push({ action: { type: "log-delete", log: record.id }, text: `「最近の実績」で${which}を開き、「この実績を削除」で消す` });
    const planting = BEDS.flatMap((bed) => model.plantings[bed]).find((item) => item.id === record.on);
    if (planting && OFFSETS[record.type]) {
      for (const offset of OFFSETS[record.type]) {
        const date = addDays(planting.plant, offset);
        if (date !== record.date) {
          list.push({ action: { type: "log-edit", log: record.id, date }, text: `「最近の実績」で${which}を開き、作業をした日を ${recordDay(date)} に直して保存する` });
        }
      }
    }
  }
  if (now.undo) {
    list.push({ action: { type: "undo" }, text: "「元に戻す」を押す" });
  }
  if (now.redo) {
    list.push({ action: { type: "redo" }, text: "「やり直す」を押す" });
  }
  list.push({ action: { type: "reload" }, text: "画面を読み直す" });
  return list.map((item, i) => ({ ...item, key: `a${String(i + 1).padStart(3, "0")}` }));
}

// 品目を選んで窓が開いているときの候補（--split-crop）。窓の中でできる手だけ。どれも、まとめた手と同じ見込みで確かめる（continued）
function dialogCandidates(model, pending, buttonShown) {
  const { bed, planting, crop } = pending;
  const other = CROPS.find((item) => item.id === crop);
  const records = model.records.filter((item) => item.on === planting).length;
  const list = [{ action: { type: "process-crop", bed, planting, crop, continued: true }, text: "「保存する」を押す（品目の選び直しを保存する）" }];
  if (buttonShown) {
    list.push({ action: { type: "process-rebuild", bed, planting, crop, continued: true }, text: `書き添えの「作業を「${other.name}」に合わせて作り直す」を押してから、「保存する」を押す` });
  }
  list.push({ action: { type: "process-delete", bed, planting, continued: true }, text: `この作付の「この作付を削除」を押してから、「保存する」を押す${records ? `（実績 ${records} 件も作付から外れる）` : ""}` });
  list.push({ action: { type: "process-cancel", bed, planting, crop, continued: true }, text: "「キャンセル」を押す（選んだ品目は捨てて、窓を閉じる）" });
  return list.map((item, i) => ({ ...item, key: `w${i + 1}` }));
}

const sameAction = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Jev が近づかない手を選んだとき、その手の種類（集計に使う。docs/ui-brushup.md の「2. 迷った所を数える」）。
// 実績を入れる手は、同じ種類・同じ日・同じ作付の実績がもうあれば「同じ実績を入れ直す」に分ける
const STRAY_NAMES = {
  "process-add": "作付を足す",
  "process-delete": "作付を消す",
  "process-arrange": "並べ直す",
  "process-crop": "品目だけ選び直して保存する",
  "process-rebuild": "品目を選び直し、作業も作り直す",
  "process-cancel": "窓をキャンセルする",
  "log-edit": "実績の日を直す",
  "log-delete": "実績を消す",
  undo: "元に戻す",
  redo: "やり直す",
  reload: "読み直す",
};
function strayKind(model, action) {
  if (action.type === "log-add") {
    const on = action.on.join(",");
    return model.records.some((item) => item.type === action.kind && item.date === action.date && item.on === on) ? "同じ実績を入れ直す" : "ほかの実績を入れる";
  }
  return STRAY_NAMES[action.type] ?? action.type;
}
const strayText = (strays) =>
  [...strays.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([kind, count]) => `${kind} ${count}`)
    .join("、");
// 決まりの手で目的に届くまでの手数（見込みの上で数える）。見込みで足した作付と記録には、仮の ID を付ける
function ruleSteps(model, target) {
  let current = model;
  for (let steps = 0; steps < 30; steps += 1) {
    const action = toward(current, target);
    if (!action) {
      return steps;
    }
    const next = expect(current, action);
    if (!next) {
      return 30;
    }
    for (const items of Object.values(next.plantings)) {
      items.forEach((item, i) => (item.id ||= `新作付${steps}-${i}`));
    }
    next.records = next.records.map((item, i) => (item.id ? item : { ...item, id: `新記録${steps}-${i}` }));
    current = next;
  }
  return 30;
}
const progresses = (model, target, action) => {
  const after = expect(model, action);
  return Boolean(after) && ruleSteps(after, target) < ruleSteps(model, target);
};

// Jev に見せる要約
function summaryOf(model, withTemplate) {
  const names = plantingNames(model);
  return {
    plantings: Object.fromEntries(
      BEDS.map((bed, k) => [
        `畝${k + 1}`,
        model.plantings[bed].map((item, j) => ({
          planting: j + 1,
          crop: item.crop,
          plant_date: item.plant,
          works: (withTemplate ? typesOf(item.crop) : item.types).map((type) => WORK_NAMES[type] || type),
        })),
      ])
    ),
    records: model.records.map((item) => ({ date: item.date, work: NAMES[item.type] ?? item.type, planting: names.get(item.on) ?? "なし", linked_to_plan: item.linked, plan_finished_by_this: item.finishes })),
  };
}
// 目的を、要約と同じ形に。目的の記録は、目的の作付の定植日から数えた日
function goalOf(target) {
  const plantings = Object.fromEntries(
    BEDS.map((bed, k) => [`畝${k + 1}`, target.plantings[bed].map((item, j) => ({ planting: j + 1, crop: item.crop, plant_date: item.plant, works: typesOf(item.crop).map((type) => WORK_NAMES[type]) }))])
  );
  const records = target.records.map((want) => {
    const planting = target.plantings[BEDS[want.at[0]]][want.at[1]];
    return { date: recordDay(addDays(planting.plant, want.offset)), work: NAMES[want.type], planting: `畝${want.at[0] + 1}の作付 ${want.at[1] + 1}`, linked_to_plan: want.link, plan_finished_by_this: want.finishes };
  });
  return { plantings, records };
}

async function listOf(page) {
  await openRecords(page);
  return page.run(`document.getElementById("logList").innerText`);
}

async function screenOf(page, model) {
  const dialog = await readProcessDialog(page, Object.fromEntries(BEDS.map((bed) => [bed, model.plantings[bed].length])));
  await openRecords(page);
  const list = await page.run(`document.getElementById("logList").innerText`);
  return {
    process_dialog_by_bed: Object.fromEntries(BEDS.map((bed, k) => [`畝${k + 1}`, dialog[bed]])),
    records_list: list,
  };
}

function jevState(model, target, now, recent, notes, shown, openDialog = null) {
  const current = shown?.records_list_only
    ? {
        screen:
          "畑の計画アプリ。now.plantings は畝ごとの作付（工程の計画。作業は畝立てから残渣処理まで）。records_list は、今日のタブの「最近の実績」の一覧の文字（日、作業、対象、農薬）。",
        now: { plantings: summaryOf(model, false).plantings },
        records_list: shown.records_list_only,
      }
    : shown
    ? {
        screen:
          "畑の計画アプリ。process_dialog_by_bed は、作業を入力する窓の「工程の計画」のタブで、畝を選んだときに見えている文字。records_list は、今日のタブの「最近の実績」の一覧の文字。［ ▾］は選ぶ欄の値、［ ］は入力欄の値、〔 〕はボタン。",
        ...shown,
      }
    : {
        screen: "畑の計画アプリ。畝ごとの作付（工程の計画。作業は畝立てから残渣処理まで）と、作付ごとの作業の実績（今日のタブの「最近の実績」から入れて直す）。",
        now: summaryOf(model, false),
      };
  return {
    ...current,
    goal: goalOf(target),
    goal_note:
      "目的は、畝ごとの作付（数と時期の順、品目、定植・播種の日、作業がその品目のもの）と、作付ごとの実績（日、作業、計画の実績にするか、この日で終わりか）が goal と同じになること。",
    ...(openDialog
      ? { open_dialog: openDialog, open_dialog_note: "工程の計画の窓が開いていて、品目を選んだところ（まだ保存していない）。open_dialog は、その窓に見えている文字。候補は、窓の中でできる手だけ。" }
      : {}),
    notes_on_screen: notes,
    undo_available: now.undo,
    redo_available: now.redo,
    recent_actions: recent.slice(-3),
  };
}
const TASK =
  "You operate this farm planning app for a farmer. Choose the single next action that brings the plantings and the work records closer to the goal: the same plantings per bed (crop, planting date, works that match the crop) and the same records for each planting.";

async function askJev(jev, state, options) {
  if (replay) {
    const saved = replay.shift();
    if (!saved || JSON.stringify(saved.options) !== JSON.stringify(options)) {
      throw new Error("記録の候補が、今の画面の候補と違います（記録のあとに、画面か候補の作りが変わった）");
    }
    recorded.push(saved);
    return saved.answer;
  }
  const answer = await jev.choose(state, TASK, options);
  recorded.push({ options, answer });
  return answer;
}

// 最初の作付と記録を決まりの手で作り、読み直して元に戻すの履歴を消す（比べる手数には入れない）
async function prepare(page, start, log) {
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]") && history.state?.fieldPlanDialog !== true`, "窓を閉じ、積んだ履歴が取り消される");
  let state = await checker.start(page, log);
  for (let action = toward(state.model, start); action; action = toward(state.model, start)) {
    state = await checker.step(page, state, action, log);
  }
  state = await checker.step(page, state, { type: "reload" }, log);
  return { ...state, count: 0 };
}

async function solve(page, driver, start, target, seedValue, jev, findings) {
  const random = randomTools(seedValue + 1000);
  const log = [];
  let state = await prepare(page, start, log);
  const stats = { steps: 0, reached: false, stuck: false, progress: 0, onRule: 0, massOnProgress: 0, cropOnly: 0, strays: new Map() };
  const recent = [];
  let notes = [];
  let same = 0;
  const seen = new Map();
  let pending = null; // 品目を選んで開いている窓（--split-crop）{ bed, planting, crop, text, button }
  stats.dialogSteps = 0;
  while (!reached(state.model, target)) {
    if (stats.steps >= STEPS) {
      return stats;
    }
    if (same >= STUCK || Math.max(0, ...seen.values()) >= STUCK) {
      stats.stuck = true;
      return stats;
    }
    stats.steps += 1;
    const { model, now } = state;
    const list = pending ? dialogCandidates(model, pending, pending.button) : candidates(model, target, now);
    const rule = toward(model, target);
    let chosen;
    if (driver === "決まり") {
      // 決まりの手は、まとめた 1 手で動く（--split-crop でも）。候補にない手（作り直すなど）もそのまま使う
      chosen = list.find((item) => sameAction(item.action, rule)) || (SPLIT ? { action: rule, text: "決まりの手" } : null);
    } else if (driver === "でたらめ") {
      chosen = random.pick(list);
    } else {
      const options = Object.fromEntries(list.map((item) => [item.key, item.text]));
      const shown = pending ? null : VIEW === "screen" ? await screenOf(page, model) : VIEW === "list" ? { records_list_only: await listOf(page) } : null;
      const answer = await askJev(jev, jevState(model, target, now, recent, notes, shown, pending?.text), options);
      chosen = list.find((item) => item.key === answer.choice);
      const good = list.filter((item) => progresses(model, target, item.action));
      const top = Math.max(...Object.values(answer.probabilities));
      stats.progress += good.includes(chosen) ? 1 : 0;
      stats.onRule += sameAction(chosen.action, rule) ? 1 : 0;
      stats.cropOnly += chosen.action.type === "process-crop" ? 1 : 0;
      // 近づかない手を、種類ごとに数える。品目を選んで窓を開くだけの手（--split-crop）は、それ自体では近づきも離れもしないので数えない
      if (!good.includes(chosen) && chosen.action.type !== "process-select") {
        const kind = strayKind(model, chosen.action);
        stats.strays.set(kind, (stats.strays.get(kind) ?? 0) + 1);
      }
      stats.massOnProgress += good.reduce((sum, item) => sum + (answer.probabilities[item.key] ?? 0), 0);
      if (!good.includes(chosen) || top < UNSURE) {
        const best = Object.entries(answer.probabilities)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([key, p]) => `${p.toFixed(2)} ${options[key]}${good.some((item) => item.key === key) ? "（近づく）" : ""}`);
        findings.push(`種 ${seedValue} の ${stats.steps} 手目（今: ${describe(model)}）: ${good.includes(chosen) ? "どの手にも自信がない" : "近づかない手を選んだ"}\n      ${best.join("\n      ")}`);
      }
    }
    if (!chosen) {
      throw new Error(`候補にない手: ${JSON.stringify(rule)}`);
    }
    // 品目を選ぶだけの手（--split-crop）。DB は変わらない。窓は開いたままにし、その文字を次の問いで渡す
    if (chosen.action.type === "process-select") {
      const before = await snapshot(page);
      const { label } = await perform(page, chosen.action);
      log.push(`${state.count + 1}. ${label}`);
      if ((await snapshot(page)) !== before) {
        fail(`品目を選んだだけで DB が変わった（${label}）`);
      }
      const text = await readOpenDialog(page);
      pending = { ...chosen.action, text, button: text.includes("作り直す〕") };
      recent.push(chosen.text);
      stats.dialogSteps += 1;
      continue;
    }
    if (pending) {
      stats.dialogSteps += 1;
    }
    pending = null;
    let next;
    try {
      next = await checker.step(page, state, chosen.action, log);
    } catch (error) {
      error.message = `${driver}、種 ${seedValue} の ${stats.steps} 手目で: ${error.message}\n  直前の操作:\n  ${log.slice(-10).join("\n  ")}`;
      throw error;
    }
    recent.push(chosen.text);
    // 品目を選び直したときの書き添えと、作付を消すときの確かめの文を、次の 1 手だけ渡す
    notes = log.filter((line) => line.startsWith("    （")).slice(-1);
    same = describe(next.model) === describe(model) ? same + 1 : 0;
    seen.set(describe(next.model), (seen.get(describe(next.model)) ?? 0) + 1);
    state = next;
  }
  stats.reached = true;
  return stats;
}

async function main() {
  if (!findChrome()) {
    console.error("Chrome が見つかりません");
    process.exit(2);
  }
  const jev = replay || !DRIVERS.includes("Jev") ? null : jevClient();
  console.log(`種 ${FIRST}〜${FIRST + SEEDS - 1}、上限 ${STEPS} 手、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}、Jev に渡す今の状態は ${{ summary: "要約", list: "作付は要約、実績は一覧の文字", screen: "画面の文字" }[VIEW]}${replay ? "、記録した Jev の答えで" : ""}`);
  const page = await openBrowser({ uuidIds: true });
  const findings = [];
  const strays = new Map(); // 全部の種の、Jev の近づかない手の種類ごとの回数
  try {
    for (let seedValue = FIRST; seedValue < FIRST + SEEDS; seedValue += 1) {
      const draw = randomTools(seedValue);
      const start = newTarget(draw);
      const target = newTarget(draw);
      const result = {};
      for (const driver of DRIVERS) {
        result[driver] = await solve(page, driver, start, target, seedValue, jev, findings);
      }
      const cell = (stats) => (stats.reached ? `${stats.steps} 手` : stats.stuck ? `${stats.steps} 手で行き詰まり` : `${STEPS} 手で届かず`);
      const j = result.Jev;
      j?.strays.forEach((count, kind) => strays.set(kind, (strays.get(kind) ?? 0) + count));
      const strayCount = j ? [...j.strays.values()].reduce((sum, count) => sum + count, 0) : 0;
      console.log(
        `種 ${seedValue}: ${DRIVERS.map((driver) => `${driver} ${cell(result[driver])}`).join("、")}` +
          (j
            ? `。Jev が近づく手を選んだのは ${j.progress}/${j.steps}、決まりの手と同じは ${j.onRule}/${j.steps}、品目だけの選び直しは ${j.cropOnly} 回${SPLIT ? `、窓の中の手は ${j.dialogSteps} 回` : ""}、近づく手の確率の合計の平均 ${(j.massOnProgress / Math.max(j.steps, 1)).toFixed(2)}` +
              (strayCount ? `。近づかない手 ${strayCount} 回（${strayText(j.strays)}）` : "")
            : "")
      );
    }
  } catch (error) {
    console.log(`\n${error instanceof Finding ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await page.close();
    if (args.record) {
      writeFileSync(args.record, JSON.stringify(recorded, null, 1));
    }
  }
  if (strays.size) {
    const total = [...strays.values()].reduce((sum, count) => sum + count, 0);
    console.log(`\nJev の近づかない手の内訳（流した種すべて。品目を選んで窓を開くだけの手は数えない）: 計 ${total} 回。${strayText(strays)}`);
  }
  if (findings.length) {
    console.log(`\n見直し候補（Jev が近づかない手を選んだ所、どの手の確率も ${UNSURE} 未満だった所）:\n  ${findings.join("\n  ")}`);
  }
  if (jev) {
    const spent = jev.spent();
    console.log(`\nJev: ${spent.calls} 回、入力 ${spent.inputTokens} トークン、${(spent.ms / 1000).toFixed(1)} 秒、$${spent.usd.toFixed(5)}`);
  }
}

await main();
