// 入力の窓の工程の計画で、同じ目的の作付を、3 つの選び方で解かせて比べる（試し）。決まりの手（planting-model.mjs の toward）、
// Jev（候補ごとの確率を尋ね、いちばん高い手を選ぶ）、でたらめ（候補から等しく選ぶ）。strip-compare.mjs の工程の計画の版。
// 候補には、品目を選び直して保存する手も入れる。名前だけ替わり、作業は前の品目のまま残るので、目的には近づかない。
// 書き添えの「作業を作り直す」も押す手（2026-12-10 から）は、作業も選んだ品目のひな形になる。
// 画面の書き添え（「作業は前の品目のままです」）を Jev にも見せ、紛らわしい作りかどうかを見る。
// 「近づく」は、決まりの手で目的に届くまでの手数が減ること（並べた作付を時期の順に突き合わせるので、手数で測る）。
// 最初の作付も種から決め、決まりの手で作っておく（品目違いや日違いを直す場面を作るため）。
// 操作のたびに、planting-goal.mjs と同じく見込み・元に戻す・画面と DB の畝を確かめる。寄り道はしない。解かせるループは compare-core.mjs の runCompare。
// 作付が同じまま 5 手続くか、同じ作付に 5 回戻ったら、行き詰まりとして打ち切る（読み直しの繰り返し、同じ 2 つの日のあいだの並べ直しなど）。
// 普段の通しテストには入れない。Jev を呼ぶので、TypeSafe のキーが要る（docs/development.md の「操作を乱数で選んで流す」）。
// --view screen では、今の作付を要約の代わりに、窓に見えている文字で渡す（畝ごとに窓を開いて読み、何も変えずに閉じる）。
// 実行: TYPESAFE_API_KEY=... node tests/random/planting-compare.mjs [--seed 最初の種] [--seeds 種の数] [--steps 上限] [--view summary|screen]
//       [--drivers 決まり,Jev,でたらめ] [--history 手数] [--record ファイル] [--replay ファイル]
import { ID } from "../e2e/browser.mjs";
import { seed } from "../e2e/strip-tools.mjs";
import { CROPS, WINDOWS, addDays, compare, describe, expect, newTarget, plantingLayout, reached, toward, typesOf } from "./planting-model.mjs";
import { host } from "./compare-host.mjs";
import { ruleSteps, runCompare, seenKind } from "./compare-core.mjs";
import { checkBeds, fail, openSchedule, parseArgs, perform, randomTools, readProcessDialog, settle, snapshot, undoModel } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
// Jev に渡す今の作付。summary は DB から作った要約、screen は工程の計画の窓に見えている文字（畝ごとに窓を開いて読む）
const VIEW = args.view ?? "summary";
if (!["summary", "screen"].includes(VIEW)) {
  throw new Error("--view は summary か screen です");
}
const BEDS = [ID.bed1, ID.bed2];
const BED_NAME = Object.fromEntries(BEDS.map((bed, i) => [bed, `畝 ${i + 1}`]));
const WORK_NAMES = { ridge: "畝立て", mulch: "マルチ張り", plant: "定植・播種", harvest: "収穫", residue: "残渣処理" };

const windowOf = (iso) => (iso >= WINDOWS[1] ? 1 : 0);
// 選べる日。目的にある日と、目的にない日を時期ごとに 1 つ（目的の日を読み取れているかを見るため）
function datesOf(target) {
  const dates = new Set(Object.values(target).flatMap((list) => list.map((item) => item.plant)));
  WINDOWS.forEach((start) => dates.add(addDays(start, 14)));
  return [...dates].sort();
}

// 今の画面でできる操作の候補。文は利用者に見える言葉で書く。アプリが断る操作（後に始まる作付より前に足す、
// 作付が重なる並べ直し）は入れない。行動の形（キーの順）は toward と同じにする（決まりの手を候補から探すため）
function candidates({ model, now }, target) {
  const list = [];
  const dates = datesOf(target);
  for (const bed of BEDS) {
    const haves = model[bed];
    const name = BED_NAME[bed];
    // 足せる時期: 作付がなければどちらも、1 作目だけなら 2 作目の時期
    const addable = haves.length === 0 ? dates : haves.length === 1 && windowOf(haves[0].plant) === 0 ? dates.filter((d) => windowOf(d) === 1) : [];
    for (const crop of CROPS) {
      for (const date of addable) {
        list.push({ action: { type: "process-add", bed, crop: crop.id, date }, text: `${name}を選び、品目「${crop.name}」、定植・播種 ${date} で作付を追加して保存する` });
      }
    }
    haves.forEach((have, i) => {
      // 番号はアプリと同じ作付の seq（工程の計画の窓の「作付 n」。作付を消しても詰めない）
      const which = `${name}の作付 ${have.seq ?? i + 1}（${have.crop}、定植 ${have.plant}）`;
      list.push({ action: { type: "process-delete", bed, planting: have.id }, text: `${which}を「この作付を削除」で消して保存する` });
      const range = haves.length === 2 ? dates.filter((d) => windowOf(d) === i) : dates;
      for (const date of range.filter((d) => d !== have.plant)) {
        list.push({ action: { type: "process-arrange", bed, planting: have.id, date }, text: `${which}を「並べ直す」で、定植・播種 ${date} を基準に並べ直して保存する` });
      }
      const other = CROPS.find((crop) => crop.name !== have.crop);
      list.push({ action: { type: "process-crop", bed, planting: have.id, crop: other.id }, text: `${which}の品目を「${other.name}」に選び直して保存する` });
      list.push({
        action: { type: "process-rebuild", bed, planting: have.id, crop: other.id },
        text: `${which}の品目を「${other.name}」に選び直し、書き添えの「作業を「${other.name}」に合わせて作り直す」を押して保存する`,
      });
    });
  }
  if (now.undo) {
    list.push({ action: { type: "undo" }, text: "「元に戻す」を押す" });
  }
  if (now.redo) {
    list.push({ action: { type: "redo" }, text: "「やり直す」を押す" });
  }
  list.push({ action: { type: "reload" }, text: "画面を読み直す" });
  return list.map((item, i) => ({ ...item, key: `a${String(i + 1).padStart(2, "0")}` }));
}

// 目的までの遠さ: 決まりの手で目的に届くまでの手数（見込みの上で数える）。足した作付は ID がないので、
// 見込みの上で仮の ID を付ける（削除や並べ直しで指せるように）
const RULE = {
  toward,
  expect,
  cap: 20,
  name: (next, steps) => {
    for (const items of Object.values(next)) {
      items.forEach((item, i) => (item.id ||= `new${steps}-${i}`));
    }
  },
};

async function jevState(page, { model, now }, target, { recent, notes, history }) {
  const dialog = VIEW === "screen" ? await readProcessDialog(page, Object.fromEntries(BEDS.map((bed) => [bed, model[bed].length]))) : null;
  const works = (types) => types.map((type) => WORK_NAMES[type] || type);
  const show = (source, withTemplate) =>
    Object.fromEntries(
      BEDS.map((bed) => [
        BED_NAME[bed],
        // 今の作付はアプリの番号（planting。作付の seq）、目的の作付は時期の順の何作目か（order）で呼ぶ
        source[bed].map((item, i) => ({
          ...(withTemplate ? { order: i + 1 } : { planting: item.seq ?? i + 1 }),
          crop: item.crop,
          plant_date: item.plant,
          works: works(withTemplate ? typesOf(item.crop) : item.types),
        })),
      ])
    );
  const now_ = dialog
    ? {
        screen:
          "畑の計画アプリの、作業を入力する窓の「工程の計画」のタブ。dialog_by_bed は、「直す相手」でその畝を選んだときに窓に見えている文字（上から順）。［ ▾］は選ぶ欄の選ばれている値、［ ］は入力欄の値、〔 〕はボタン。",
        dialog_by_bed: Object.fromEntries(BEDS.map((bed) => [BED_NAME[bed], dialog[bed]])),
      }
    : {
        screen: "畑の計画アプリの、作業を入力する窓の「工程の計画」のタブ。畝を選ぶと、その畝の作付が時期の順に並ぶ。作付ごとに品目と、作業（畝立てから残渣処理まで）がある。",
        plantings_now: show(model, false),
      };
  return {
    ...now_,
    goal: show(target, true),
    goal_note:
      "目的は、畝ごとに、作付の数と時期の順、品目、定植・播種の日が goal と同じで、作業がその品目のもの（works）と同じになること。goal の order は畝の中の時期の順の何作目かで、今の作付の番号（planting。アプリの「作付 n」で、作付を消しても詰めない）とは別。",
    notes_on_screen: notes,
    undo_available: now.undo,
    redo_available: now.redo,
    recent_actions: recent,
    ...history,
  };
}

// 最初の作付を、決まりの手で作り、読み直して元に戻すの履歴を消す（比べる手数には入れない）
async function prepare(page, start, log) {
  // 前の解き方の最後の保存で窓を閉じたとき、積んだ履歴の取り消しを待つ。待たずに読み込むと、取り消しが読み込みを止める
  await page.waitFor(`!document.querySelector("dialog.log-dialog[open]") && history.state?.fieldPlanDialog !== true`, "窓を閉じ、積んだ履歴が取り消される");
  await page.loadApp({ ...seed(2), crops: CROPS });
  await openSchedule(page);
  await settle(page, log, false);
  let model = plantingLayout(await page.saved(), BEDS);
  for (let action = toward(model, start); action; action = toward(model, start)) {
    const { expectStatus } = await perform(page, action);
    await settle(page, log, expectStatus);
    model = plantingLayout(await page.saved(), BEDS);
  }
  await perform(page, { type: "reload" });
  const { now } = await settle(page, log, false);
  return { now, model };
}

// 最初の作付を作り、元に戻すの見本を用意する
async function begin(page, start, log) {
  return { ...(await prepare(page, start, log)), history: undoModel() };
}

// 手を打ち、見込み・元に戻す・画面と DB の畝を確かめる
async function act(page, { model, history }, chosen, { log }) {
  const before = await snapshot(page);
  const { label, expectStatus, note } = await perform(page, chosen.action);
  // 品目を選び直したとき、保存の前に窓に出た書き添えを、次の 1 手だけ渡す（保存して開き直すと、もう出ない）
  const notes = chosen.action.type === "process-crop" && note ? [note] : [];
  const { now, seen } = await settle(page, log, expectStatus);
  const actual = plantingLayout(await page.saved(), BEDS);
  const expected = expect(model, chosen.action);
  if (expected) {
    compare(expected, actual, label);
  }
  history.check(chosen.action, label, before, await snapshot(page), now, { models: { before: model, after: actual } });
  await checkBeds(page, now);
  if (page.errors.length) {
    fail(`例外: ${page.errors.join(" / ")}`);
  }
  return { session: { model: actual, now, history }, shown: notes[0] ?? null, notes, seen: [...(note ? [note] : []), ...seen] };
}

await runCompare(args, {
  host,
  task: "You operate this screen for a farmer. Choose the single next action that brings the plantings on screen closer to the goal: same plantings per bed in time order, same crop, same planting date, and works that match the crop.",
  steps: 25,
  options: { view: "value" },
  seenKind: (text) => seenKind(CROPS.reduce((all, crop) => all.replaceAll(crop.name, "〈品目〉"), text)),
  settings: [`Jev に渡す今の作付は ${VIEW === "screen" ? "窓の文字" : "要約"}`],
  legend: "作付は 品目の頭 2 文字＋定植日、→ は後作、/ で畝を分ける",
  // 最初の作付と目的は、同じ種から続けて引く。同じなら引き直す
  seed: (seedValue) => {
    const draw = randomTools(seedValue);
    const start = newTarget(draw, BEDS);
    let target = newTarget(draw, BEDS);
    while (describe(target) === describe(start)) {
      target = newTarget(draw, BEDS);
    }
    return { start, target, label: `（最初 ${describe(start)}、目的 ${describe(target)}）` };
  },
  begin,
  describe,
  reached,
  toward,
  expect,
  // 目的までの遠さは、決まりの手で届くまでの手数
  score: (model, target) => ruleSteps(model, target, RULE),
  candidates,
  jevState,
  act,
  place: (model, target, notes) => `今: ${describe(model)}、目的: ${describe(target)}${notes.length ? "、書き添えあり" : ""}`,
  stats: () => ({ cropPicks: 0, rebuildPicks: 0 }),
  tally: (stats, action) => {
    stats.cropPicks += action.type === "process-crop" ? 1 : 0;
    stats.rebuildPicks += action.type === "process-rebuild" ? 1 : 0;
  },
  rowExtra: (j) => `、品目だけの選び直しは ${j.cropPicks} 回、作業も作り直すのは ${j.rebuildPicks} 回`,
});
