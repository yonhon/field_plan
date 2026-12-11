// 工程の計画と実績を混ぜて、同じ目的（作付と記録）を、3 つの選び方で解かせて比べる（試し）。決まりの手（mixed-model.mjs の toward）、
// Jev（候補ごとの確率を尋ね、いちばん高い手を選ぶ）、でたらめ（候補から等しく選ぶ）。planting-compare.mjs の混ぜた版。
// 最初の作付と記録も種から決め、決まりの手で作っておく。「近づく」は、決まりの手で目的に届くまでの手数が減ること。
// 操作のたびの確かめは mixed-goal.mjs と同じ（mixed-checker.mjs）。寄り道はしない。解かせるループは compare-core.mjs の runCompare。作付が同じまま 5 手続くか、同じ状態に 5 回戻ったら、
// 行き詰まりとして打ち切る。
// --view summary（既定）は、今の作付と記録を DB から作った要約で、--view screen は、工程の計画の窓（畝ごと）と、今日のタブの
// 実績の一覧に見えている文字で渡す。--view list は、作付は要約、実績は一覧の文字で渡す（一覧の書き方だけの効き目を見る）。
// 窓や欄が開いている間（--split-crop、--split-arrange）は、開く前に読んだ文字を渡す。
// --split-crop は、品目を選び直す手を、人と同じく 2 手に分ける（2026-12-10）。品目を選ぶと窓は開いたままで、次の問いでは、
// その窓に見えている文字（書き添えを含む）を足して渡し、候補を窓の中でできる手（保存する、作業を作り直して保存する、作付を消して
// 保存する、キャンセル）だけにする。保存の前の書き添えを読んで決めるかを見る。決まりの手は、まとめた 1 手のまま動く
// --split-arrange は、並べ直す手を、人と同じく 2 手に分ける（2026-12-10）。1 手目で作付の「並べ直す」を開き、2 手目で基準の日を選ぶ
// （並べ直さずに閉じることもできる）。日付ごとの候補が作付 1 つに 4〜5 個あり、Jev の確率がそこに散って、1 つにまとまった実績の手や
// 元に戻すが選ばれがちだった（種 1 の行き詰まり）。開くだけの手は、品目を選ぶだけの手と同じく、判定せず、手数からも上限からも外す。
// 2 手目は本物の欄を開かず、欄の文（open_section）と日付の候補はこの道具が作り、窓の操作は日付を選んだ手でまとめて行う。測るのは
// 候補の分け方で Jev の迷いが減るかで、本物の欄が分かりやすいかではない
// --with-refused は、アプリが断る作付の追加（後に始まる作付より前に足す、前の作付に後の収穫の記録がある）も候補に入れる（2026-12-10）。試すと
// 断りの文が出て、作付や実績が変わるまで「画面に出た文」として渡し、直前の操作の欄にも断られたと添える。人と同じく、断られて決まりを知る
// 形を試したもの。候補の文はふつうの追加と同じで、断られることは知らせない。試しでは、Jev は日付や品目を替えて断られる追加をくり返し、
// 行き詰まる種が増えたので、既定では入れない（docs/jev-runs.md）
// 既定で、これまでの手と、その結果（変わった、変わらなかった、何手目のあとと同じ状態に戻った）を、古い順にすべて渡す（2026-12-10 から）。
// --history N なら直近の N 手だけ渡し（手の番号は、通しのまま）、--history 0 なら渡さない（2026-12-10 より前の既定）。Jev は前の問いを覚えていないので、人なら覚えている経緯を渡す（compare-core.mjs の trailKeeper）。直前の 3 手（recent_actions）はそのまま
// 普段の通しテストには入れない。Jev を呼ぶので、TypeSafe のキーが要る（docs/development.md の「操作を乱数で選んで流す」）。
// 実行: TYPESAFE_API_KEY=... node tests/random/mixed-compare.mjs [--seed 最初の種] [--seeds 種の数] [--steps 上限] [--view summary|screen]
//       [--drivers 決まり,Jev,でたらめ] [--split-crop] [--split-arrange] [--with-refused] [--history 手数] [--record ファイル] [--replay ファイル]
import { mixedChecker } from "./mixed-checker.mjs";
import { BEDS, OFFSETS, addable, describe, editable, expect, newTarget, reached, toward } from "./mixed-model.mjs";
import { CROPS, addDays, typesOf } from "./planting-model.mjs";
import { host } from "./compare-host.mjs";
import { ruleSteps, runCompare, seenKind } from "./compare-core.mjs";
import { fail, openRecords, parseArgs, perform, randomTools, readOpenDialog, readProcessDialog, snapshot } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const VIEW = args.view ?? "summary";
if (!["summary", "list", "screen"].includes(VIEW)) {
  throw new Error("--view は summary、list、screen のどれかです");
}
const SPLIT = "split-crop" in args;
const SPLIT_ARRANGE = "split-arrange" in args;
const WITH_REFUSED = "with-refused" in args;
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

// 作付を、利用者に見える呼び方で（畝 1 の作付 2（別の菜、定植 2026-08-25））。番号はアプリと同じ作付の seq（工程の計画の窓の見出しの
// 「作付 n」。作付を消しても、残りの番号は詰めない）。見込みで足した作付で seq が分からなければ、畝の中の順
const plantingNumber = (item, j) => item.seq ?? j + 1;
function plantingNames(model) {
  return new Map(
    BEDS.flatMap((bed, k) => model.plantings[bed].map((item, j) => [item.id, `畝${k + 1}の作付 ${plantingNumber(item, j)}（${item.crop}、定植 ${item.plant}）`]))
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
    // 前の作付に、新しい作付が畝に入る日（定植の 10 日前とみる）より後の収穫の記録があれば、アプリは足すのを断る（logs.js の bedRemoval）
    const lastRecord = haves.length ? model.records.filter((item) => item.on === haves[0].id && item.type === "harvest").map((item) => item.date).sort().at(-1) : null;
    const addDates = (haves.length === 0 ? dates : haves.length === 1 && windowOf(haves[0].plant) === 0 ? dates.filter((d) => windowOf(d) === 1) : []).filter(
      (date) => !lastRecord || lastRecord < addDays(date, -10)
    );
    for (const crop of CROPS) {
      for (const date of addDates) {
        list.push({ action: { type: "process-add", bed, crop: crop.id, date }, text: `畝${k + 1}を選び、品目「${crop.name}」、定植・播種 ${date} で作付を追加して保存する` });
      }
    }
    // アプリが確実に断る追加。後に始まる作付がある日か、前の作付の収穫の記録が新しい作付の畝に入る日より後になる日（logs.js の bedRemoval。
    // 除草・防除の記録は、前の作付の記録として残るので断らない。版 5）
    const refusedDates = (WITH_REFUSED ? dates : []).filter(
      (date) =>
        haves.some((have) => have.plant > date) ||
        (haves.length === 1 && windowOf(haves[0].plant) === 0 && windowOf(date) === 1 && lastRecord && lastRecord >= addDays(date, -10))
    );
    for (const crop of CROPS) {
      for (const date of refusedDates) {
        list.push({ action: { type: "process-add", bed, crop: crop.id, date, refused: true }, text: `畝${k + 1}を選び、品目「${crop.name}」、定植・播種 ${date} で作付を追加して保存する` });
      }
    }
    haves.forEach((have, j) => {
      const which = names.get(have.id);
      const records = model.records.filter((item) => item.on === have.id).length;
      list.push({ action: { type: "process-delete", bed, planting: have.id }, text: `${which}を「この作付を削除」で消して保存する${records ? `（実績 ${records} 件も作付から外れる）` : ""}` });
      const range = (haves.length === 2 ? dates.filter((d) => windowOf(d) === j) : dates).filter((d) => d !== have.plant);
      if (SPLIT_ARRANGE && range.length) {
        list.push({
          action: { type: "arrange-pick", bed, planting: have.id, dates: range },
          text: `工程の計画の窓で、${which}の「並べ直す」を開く（基準にする定植・播種の日は、そのあとに選ぶ）`,
        });
      }
      for (const date of SPLIT_ARRANGE ? [] : range) {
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
          if (!addable(model, have.id, date, kind)) {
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
      // アプリが直せる日だけ（mixed-model.mjs の editable）。前は絞らず、アプリが断る手を出して止まった（種 19。2026-12-10）
      for (const offset of OFFSETS[record.type]) {
        const date = addDays(planting.plant, offset);
        if (date !== record.date && editable(model, record, date)) {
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

// 作付の「並べ直す」を開いているときの候補（--split-arrange）。基準の日を選んで並べ直すか、並べ直さずに閉じる
function arrangeCandidates(pending) {
  const list = pending.dates.map((date) => ({
    action: { type: "process-arrange", bed: pending.bed, planting: pending.planting, date },
    text: `定植・播種 ${date} を基準に並べ直して保存する`,
  }));
  list.push({ action: { type: "arrange-cancel" }, text: "並べ直さずに閉じる" });
  return list.map((item, i) => ({ ...item, key: `r${i + 1}` }));
}

// Jev が近づかない手を選んだとき、その手の種類（集計に使う。docs/ui-brushup.md の「2. 迷った所を数える」）。
// 実績を入れる手は、同じ種類・同じ日・同じ作付の実績がもうあれば「同じ実績を入れ直す」に分ける
const STRAY_NAMES = {
  "process-add": "作付を足す",
  "process-delete": "作付を消す",
  "process-arrange": "並べ直す",
  "process-crop": "品目だけ選び直して保存する",
  "process-rebuild": "品目を選び直し、作業も作り直す",
  "process-cancel": "窓をキャンセルする",
  "arrange-cancel": "並べ直さずに閉じる",
  "log-edit": "実績の日を直す",
  "log-delete": "実績を消す",
  undo: "元に戻す",
  redo: "やり直す",
  reload: "読み直す",
};
function strayKind(model, action) {
  if (action.refused) {
    return "断られる作付を足す";
  }
  if (action.type === "log-add") {
    const on = action.on.join(",");
    return model.records.some((item) => item.type === action.kind && item.date === action.date && item.on === on) ? "同じ実績を入れ直す" : "ほかの実績を入れる";
  }
  return STRAY_NAMES[action.type] ?? action.type;
}
// 目的までの遠さ: 決まりの手で目的に届くまでの手数（見込みの上で数える）。見込みで足した作付と記録には、仮の ID を付ける
const RULE = {
  toward,
  expect,
  cap: 30,
  name: (next, steps) => {
    for (const items of Object.values(next.plantings)) {
      items.forEach((item, i) => (item.id ||= `新作付${steps}-${i}`));
    }
    next.records = next.records.map((item, i) => (item.id ? item : { ...item, id: `新記録${steps}-${i}` }));
  },
};

// Jev に見せる要約
function summaryOf(model, withTemplate) {
  const names = plantingNames(model);
  return {
    plantings: Object.fromEntries(
      BEDS.map((bed, k) => [
        `畝${k + 1}`,
        model.plantings[bed].map((item, j) => ({
          planting: plantingNumber(item, j),
          crop: item.crop,
          plant_date: item.plant,
          works: (withTemplate ? typesOf(item.crop) : item.types).map((type) => WORK_NAMES[type] || type),
        })),
      ])
    ),
    records: model.records.map((item) => ({ date: item.date, work: NAMES[item.type] ?? item.type, planting: names.get(item.on) ?? "なし", linked_to_plan: item.linked, plan_finished_by_this: item.finishes })),
  };
}
// 目的を、要約と同じ形に。目的の記録は、目的の作付の定植日から数えた日。目的の作付にはアプリの番号がないので、時期の順の何作目か
// （order。「畝1の 2 作目」）で呼び、今の作付の番号（planting。アプリの「作付 n」）と取り違えないようにする。記録の作付には、今の記録と
// 同じく品目と定植日を添える（「畝1の 2 作目（試験菜、定植 2026-08-12）」。2026-12-10 から）
function goalOf(target) {
  const plantings = Object.fromEntries(
    BEDS.map((bed, k) => [`畝${k + 1}`, target.plantings[bed].map((item, j) => ({ order: j + 1, crop: item.crop, plant_date: item.plant, works: typesOf(item.crop).map((type) => WORK_NAMES[type]) }))])
  );
  const records = target.records.map((want) => {
    const planting = target.plantings[BEDS[want.at[0]]][want.at[1]];
    return { date: recordDay(addDays(planting.plant, want.offset)), work: NAMES[want.type], planting: `畝${want.at[0] + 1}の ${want.at[1] + 1} 作目（${planting.crop}、定植 ${planting.plant}）`, linked_to_plan: want.link, plan_finished_by_this: want.finishes };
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

// 画面の文字で渡すとき（--view screen と list）は、問いのたびに読む。窓や欄が開いている間は読み直せない（読むには窓を開き直す）ので、
// 最後に読んだ文字（session.lastShown）を渡す。品目を選ぶ手と「並べ直す」を開く手は DB を変えないので、窓の後ろの画面は読んだときのまま
async function jevState(page, session, target, { recent, notes, history }) {
  const { model, now, pending, arranging } = session;
  if (!pending && !arranging) {
    session.lastShown = VIEW === "screen" ? await screenOf(page, model) : VIEW === "list" ? { records_list_only: await listOf(page) } : null;
  }
  const shown = session.lastShown;
  const openDialog = pending?.text;
  const openArrange = arranging?.which;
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
      "目的は、畝ごとの作付（数と時期の順、品目、定植・播種の日、作業がその品目のもの）と、作付ごとの実績（日、作業、計画の実績にするか、この日で終わりか）が goal と同じになること。goal の order は畝の中の時期の順の何作目かで、今の作付の番号（planting。アプリの「作付 n」で、作付を消しても詰めない）とは別。",
    ...(openDialog
      ? { open_dialog: openDialog, open_dialog_note: "工程の計画の窓が開いていて、品目を選んだところ（まだ保存していない）。open_dialog は、その窓に見えている文字。候補は、窓の中でできる手だけ。" }
      : {}),
    ...(openArrange ? { open_section: `工程の計画の窓で、${openArrange}の「並べ直す」の欄を開いたところ。基準にする定植・播種の日を選ぶか、並べ直さずに閉じる。候補は、この欄でできる手だけ。` } : {}),
    notes_on_screen: notes,
    undo_available: now.undo,
    redo_available: now.redo,
    recent_actions: recent,
    ...history,
  };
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

// 最初の作付と記録を作り、開いている窓・欄、最後に読んだ画面の文字、アプリの断りの文の置き場を用意する
async function begin(page, start, log) {
  // pending は品目を選んで開いている窓（--split-crop）{ bed, planting, crop, text, button }、arranging は開いている「並べ直す」の欄
  // （--split-arrange）{ bed, planting, dates, which }、refusals はアプリの断りの文（作付や実績が変わるまで、画面に出た文として渡し続ける）
  return { ...(await prepare(page, start, log)), pending: null, arranging: null, lastShown: null, refusals: [] };
}

function candidatesNow(session, target) {
  const { model, now, pending, arranging } = session;
  return pending ? dialogCandidates(model, pending, pending.button) : arranging ? arrangeCandidates(arranging) : candidates(model, target, now);
}

// 手を打って確かめる（mixed-checker.mjs）。窓や欄を開くだけの手は、DB を変えずに開いたことだけ残す
async function act(page, session, chosen, { log, stats }) {
  const { model, pending } = session;
  // 品目を選ぶだけの手（--split-crop）。DB は変わらない。窓は開いたままにし、その文字を次の問いで渡す
  if (chosen.action.type === "process-select") {
    const before = await snapshot(page);
    const { label, note } = await perform(page, chosen.action);
    log.push(`${session.count + 1}. ${label}`);
    if ((await snapshot(page)) !== before) {
      fail(`品目を選んだだけで DB が変わった（${label}）`);
    }
    const text = await readOpenDialog(page);
    stats.dialogSteps += 1;
    // 開くだけの手のあとも、アプリの断りの文だけは渡し続ける（作付や実績はまだ変わっていない）。前の手の書き添えは渡さない
    return { session: { ...session, pending: { ...chosen.action, text, button: text.includes("作り直す〕") } }, opened: true, notes: session.refusals, seen: note ? [note] : [] };
  }
  // 「並べ直す」を開くだけの手（--split-arrange）。窓の操作は、日付を選んだ次の手でまとめて行う（DB はそれまで変わらない）
  if (chosen.action.type === "arrange-pick") {
    const arranging = { ...chosen.action, which: plantingNames(model).get(chosen.action.planting) };
    log.push(`${session.count + 1}. ${arranging.which}の「並べ直す」を開く`);
    return { session: { ...session, arranging }, opened: true, notes: session.refusals };
  }
  // 並べ直さずに閉じる手は、何も変えない（判定では、近づかない手に数える）。渡し続けるのは、アプリの断りの文だけ
  if (chosen.action.type === "arrange-cancel") {
    log.push(`${session.count + 1}. 並べ直さずに閉じる`);
    return { session: { ...session, arranging: null }, notes: session.refusals };
  }
  if (pending) {
    stats.dialogSteps += 1;
  }
  const next = await checker.step(page, session, chosen.action, log);
  // この手で窓に出た文だけ（mixed-checker.mjs の step が返す。実績の操作では、保存の前に対象の欄に出た書き添えも。2026-12-11 から）。前はログの「    （」の行の最後を拾っていて、文の出ない手のあとも
  // 前の手（最初の作付を作るときを含む）の文や、窓を閉じた知らせ（tools.mjs の settle）を渡していた（2026-12-10 に直した）。
  // 作業を作り直した手とキャンセルした手の書き添え（「作業は前の品目のままです」）は、その手で答えたあとの文で、保存した結果とは
  // 違う（作り直した、または何も保存していない）ので渡さない（planting-compare.mjs と同じく、品目だけ選び直して保存した手でだけ渡す）。
  // 前は渡していて、経緯（--history）にも残り続け、作り直した作付の作業が前の品目のままと読める形だった（2026-12-10 に直した）
  const shown = next.note && !["process-rebuild", "process-cancel"].includes(chosen.action.type) ? next.note : null;
  // 品目を選び直したときの書き添えと、作付を消すときの確かめの文は、次の 1 手だけ渡す。アプリの断りの文は、作付や実績が変わるまで渡し続ける
  const latest = shown ? [shown] : [];
  const changed = describe(next.model) !== describe(model);
  const refusals = changed ? [] : chosen.action.refused ? [...new Set([...session.refusals, ...latest])] : session.refusals;
  return {
    session: { ...next, pending: null, arranging: null, lastShown: session.lastShown, refusals },
    // 断られた手は、直前の操作の欄と経緯にそう添える（人は、断られたことを覚えている）
    text: chosen.action.refused ? `${chosen.text}（アプリが断った）` : chosen.text,
    shown,
    notes: chosen.action.refused ? refusals : [...new Set([...refusals, ...latest])],
    seen: next.seen,
  };
}

await runCompare(args, {
  host,
  task: "You operate this farm planning app for a farmer. Choose the single next action that brings the plantings and the work records closer to the goal: the same plantings per bed (crop, planting date, works that match the crop) and the same records for each planting.",
  steps: 40,
  options: { view: "value", "split-crop": "flag", "split-arrange": "flag", "with-refused": "flag" },
  settings: [`Jev に渡す今の状態は ${{ summary: "要約", list: "作付は要約、実績は一覧の文字", screen: "画面の文字" }[VIEW]}`],
  seed: (seedValue) => {
    const draw = randomTools(seedValue);
    const start = newTarget(draw);
    return { start, target: newTarget(draw) };
  },
  begin,
  describe,
  reached,
  toward,
  expect,
  // 目的までの遠さは、決まりの手で届くまでの手数
  score: (model, target) => ruleSteps(model, target, RULE),
  candidates: candidatesNow,
  jevState,
  act,
  // 品目を選ぶだけの手（--split-crop）と「並べ直す」を開くだけの手（--split-arrange）。決まりの手とそろえるため、判定せず、手数からも
  // 上限（--steps）からも外し、手数には添える
  isPick: (action) => action.type === "process-select" || action.type === "arrange-pick",
  // 窓の中の手（--split-crop）は continued の印を外して、決まりの手（まとめた 1 手）と比べる。前は印のせいで、窓の中で決まりの手と
  // 同じ手を選んでも数えなかった（2026-12-11 に直した）
  ruleShape: ({ continued, ...action }) => action,
  seenKind: (text) => seenKind(CROPS.reduce((all, crop) => all.replaceAll(crop.name, "〈品目〉"), text)),
  // 決まりの手は、まとめた 1 手で動く（--split-crop、--split-arrange でも）。候補にない手（作り直す、日付を決めた並べ直しなど）もそのまま使う
  ruleOutside: SPLIT || SPLIT_ARRANGE,
  place: (model) => `今: ${describe(model)}`,
  stats: () => ({ cropOnly: 0, dialogSteps: 0 }),
  tally: (stats, action) => {
    stats.cropOnly += action.type === "process-crop" ? 1 : 0;
  },
  strayKind,
  rowExtra: (j) => `、品目だけの選び直しは ${j.cropOnly} 回${SPLIT ? `、窓の中の手は ${j.dialogSteps} 回` : ""}`,
});
