// 入力の窓の工程の計画で、同じ目的の作付を、3 つの選び方で解かせて比べる（試し）。決まりの手（planting-model.mjs の toward）、
// Jev（候補ごとの確率を尋ね、いちばん高い手を選ぶ）、でたらめ（候補から等しく選ぶ）。strip-compare.mjs の工程の計画の版。
// 候補には、品目を選び直して保存する手も入れる。名前だけ替わり、作業は前の品目のまま残るので、目的には近づかない。
// 書き添えの「作業を作り直す」も押す手（2026-12-10 から）は、作業も選んだ品目のひな形になる。
// 画面の書き添え（「作業は前の品目のままです」）を Jev にも見せ、紛らわしい作りかどうかを見る。
// 「近づく」は、決まりの手で目的に届くまでの手数が減ること（並べた作付を時期の順に突き合わせるので、手数で測る）。
// 最初の作付も種から決め、決まりの手で作っておく（品目違いや日違いを直す場面を作るため）。
// 操作のたびに、planting-goal.mjs と同じく見込み・元に戻す・画面と DB の畝を確かめる。寄り道はしない。
// 普段の通しテストには入れない。Jev を呼ぶので、TypeSafe のキーが要る（docs/development.md の「操作を乱数で選んで流す」）。
// --view screen では、今の作付を要約の代わりに、窓に見えている文字で渡す（畝ごとに窓を開いて読み、何も変えずに閉じる）。
// 実行: TYPESAFE_API_KEY=... node tests/random/planting-compare.mjs [--seed 最初の種] [--seeds 種の数] [--steps 上限] [--view summary|screen] [--drivers 決まり,Jev,でたらめ] [--record ファイル] [--replay ファイル]
import { readFileSync, writeFileSync } from "node:fs";
import { DB_MODE, ID, findChrome, openBrowser } from "../e2e/browser.mjs";
import { seed } from "../e2e/strip-tools.mjs";
import { CROPS, WINDOWS, addDays, compare, describe, expect, newTarget, plantingLayout, reached, toward, typesOf } from "./planting-model.mjs";
import { jevClient } from "./jev.mjs";
import { Finding, checkBeds, fail, openSchedule, parseArgs, perform, randomTools, readProcessDialog, settle, snapshot, undoModel } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const FIRST = Number(args.seed ?? 1);
const SEEDS = Number(args.seeds ?? 3);
const STEPS = Number(args.steps ?? 25);
const DRIVERS = args.drivers ? String(args.drivers).split(",") : ["決まり", "Jev", "でたらめ"];
// Jev に渡す今の作付。summary は DB から作った要約、screen は工程の計画の窓に見えている文字（畝ごとに窓を開いて読む）
const VIEW = args.view ?? "summary";
if (!["summary", "screen"].includes(VIEW)) {
  throw new Error("--view は summary か screen です");
}
const UNSURE = 0.4;
// 作付が同じまま、この手数続いたら、または同じ作付に、この回数戻ったら、行き詰まりとして打ち切る（読み直しの繰り返し、同じ 2 つの日のあいだの並べ直しなど）
const STUCK = 5;
const BEDS = [ID.bed1, ID.bed2];
const BED_NAME = Object.fromEntries(BEDS.map((bed, i) => [bed, `畝 ${i + 1}`]));
const WORK_NAMES = { ridge: "畝立て", mulch: "マルチ張り", plant: "定植・播種", harvest: "収穫", residue: "残渣処理" };

const replay = args.replay ? JSON.parse(readFileSync(args.replay, "utf8")) : null;
const recorded = [];

const windowOf = (iso) => (iso >= WINDOWS[1] ? 1 : 0);
// 選べる日。目的にある日と、目的にない日を時期ごとに 1 つ（目的の日を読み取れているかを見るため）
function datesOf(target) {
  const dates = new Set(Object.values(target).flatMap((list) => list.map((item) => item.plant)));
  WINDOWS.forEach((start) => dates.add(addDays(start, 14)));
  return [...dates].sort();
}

// 今の画面でできる操作の候補。文は利用者に見える言葉で書く。アプリが断る操作（後に始まる作付より前に足す、
// 作付が重なる並べ直し）は入れない。行動の形（キーの順）は toward と同じにする（決まりの手を候補から探すため）
function candidates(model, target, now) {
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
      const which = `${name}の作付 ${i + 1}（${have.crop}、定植 ${have.plant}）`;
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

const sameAction = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// 決まりの手で目的に届くまでの手数（見込みの上で数える）
function ruleSteps(model, target) {
  let current = model;
  for (let steps = 0; steps < 20; steps += 1) {
    const action = toward(current, target);
    if (!action) {
      return steps;
    }
    current = expect(current, action);
    // 足した作付は ID がないので、見込みの上で仮の ID を付ける（削除や並べ直しで指せるように）
    for (const items of Object.values(current)) {
      items.forEach((item, i) => (item.id ||= `new${steps}-${i}`));
    }
  }
  return 20;
}
const progresses = (model, target, action) => {
  const after = expect(model, action);
  return Boolean(after) && ruleSteps(after, target) < ruleSteps(model, target);
};

function jevState(model, target, now, recent, notes, dialog) {
  const works = (types) => types.map((type) => WORK_NAMES[type] || type);
  const show = (source, withTemplate) =>
    Object.fromEntries(
      BEDS.map((bed) => [
        BED_NAME[bed],
        source[bed].map((item, i) => ({ planting: i + 1, crop: item.crop, plant_date: item.plant, works: works(withTemplate ? typesOf(item.crop) : item.types) })),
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
    goal_note: "目的は、畝ごとに、作付の数と時期の順、品目、定植・播種の日が goal と同じで、作業がその品目のもの（works）と同じになること。",
    notes_on_screen: notes,
    undo_available: now.undo,
    redo_available: now.redo,
    recent_actions: recent.slice(-3),
  };
}
const TASK = "You operate this screen for a farmer. Choose the single next action that brings the plantings on screen closer to the goal: same plantings per bed in time order, same crop, same planting date, and works that match the crop.";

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

async function solve(page, driver, start, target, seedValue, jev, findings) {
  const random = randomTools(seedValue + 1000);
  const log = [];
  let { now, model } = await prepare(page, start, log);
  const history = undoModel();
  const stats = { steps: 0, reached: false, stuck: false, progress: 0, onRule: 0, massOnProgress: 0, cropPicks: 0, rebuildPicks: 0 };
  let same = 0;
  const seen = new Map();
  const recent = [];
  let notes = [];
  while (!reached(model, target)) {
    if (stats.steps >= STEPS) {
      return stats;
    }
    if (same >= STUCK || Math.max(0, ...seen.values()) >= STUCK) {
      stats.stuck = true;
      return stats;
    }
    stats.steps += 1;
    const list = candidates(model, target, now);
    const rule = toward(model, target);
    let chosen;
    if (driver === "決まり") {
      chosen = list.find((item) => sameAction(item.action, rule));
    } else if (driver === "でたらめ") {
      chosen = random.pick(list);
    } else {
      const options = Object.fromEntries(list.map((item) => [item.key, item.text]));
      const dialog = VIEW === "screen" ? await readProcessDialog(page, Object.fromEntries(BEDS.map((bed) => [bed, model[bed].length]))) : null;
      const answer = await askJev(jev, jevState(model, target, now, recent, notes, dialog), options);
      chosen = list.find((item) => item.key === answer.choice);
      const good = list.filter((item) => progresses(model, target, item.action));
      const top = Math.max(...Object.values(answer.probabilities));
      stats.progress += good.includes(chosen) ? 1 : 0;
      stats.onRule += sameAction(chosen.action, rule) ? 1 : 0;
      stats.cropPicks += chosen.action.type === "process-crop" ? 1 : 0;
      stats.rebuildPicks += chosen.action.type === "process-rebuild" ? 1 : 0;
      stats.massOnProgress += good.reduce((sum, item) => sum + (answer.probabilities[item.key] ?? 0), 0);
      if (!good.includes(chosen) || top < UNSURE) {
        const best = Object.entries(answer.probabilities)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([key, p]) => `${p.toFixed(2)} ${options[key]}${good.some((item) => item.key === key) ? "（近づく）" : ""}`);
        findings.push(
          `種 ${seedValue} の ${stats.steps} 手目（今: ${describe(model)}、目的: ${describe(target)}${notes.length ? "、書き添えあり" : ""}）: ${good.includes(chosen) ? "どの手にも自信がない" : "近づかない手を選んだ"}\n      ${best.join("\n      ")}`
        );
      }
    }
    if (!chosen) {
      throw new Error(`候補にない手: ${JSON.stringify(rule)}`);
    }
    const before = await snapshot(page);
    const { label, expectStatus, note } = await perform(page, chosen.action);
    recent.push(chosen.text);
    // 品目を選び直したとき、保存の前に窓に出た書き添えを、次の 1 手だけ渡す（保存して開き直すと、もう出ない）
    notes = chosen.action.type === "process-crop" && note ? [note] : [];
    const settled = await settle(page, log, expectStatus);
    now = settled.now;
    const actual = plantingLayout(await page.saved(), BEDS);
    const expected = expect(model, chosen.action);
    if (expected) {
      compare(expected, actual, label);
    }
    history.check(chosen.action, label, before, await snapshot(page), now);
    await checkBeds(page, now);
    if (page.errors.length) {
      fail(`例外: ${page.errors.join(" / ")}`);
    }
    same = describe(actual) === describe(model) ? same + 1 : 0;
    seen.set(describe(actual), (seen.get(describe(actual)) ?? 0) + 1);
    model = actual;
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
  console.log(`種 ${FIRST}〜${FIRST + SEEDS - 1}、上限 ${STEPS} 手、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}、Jev に渡す今の作付は ${VIEW === "screen" ? "窓の文字" : "要約"}${replay ? "、記録した Jev の答えで" : ""}。作付は 品目の頭 2 文字＋定植日、→ は後作、/ で畝を分ける`);
  const page = await openBrowser({ uuidIds: true });
  const findings = [];
  try {
    for (let seedValue = FIRST; seedValue < FIRST + SEEDS; seedValue += 1) {
      // 最初の作付と目的は、同じ種から続けて引く。同じなら引き直す
      const draw = randomTools(seedValue);
      const start = newTarget(draw, BEDS);
      let target = newTarget(draw, BEDS);
      while (describe(target) === describe(start)) {
        target = newTarget(draw, BEDS);
      }
      const result = {};
      for (const driver of DRIVERS) {
        result[driver] = await solve(page, driver, start, target, seedValue, jev, findings);
      }
      const cell = (stats) => (stats.reached ? `${stats.steps} 手` : stats.stuck ? `${stats.steps} 手で行き詰まり` : `${STEPS} 手で届かず`);
      const j = result.Jev;
      console.log(
        `種 ${seedValue}（最初 ${describe(start)}、目的 ${describe(target)}）: ${DRIVERS.map((driver) => `${driver} ${cell(result[driver])}`).join("、")}` +
          (j
            ? `。Jev が近づく手を選んだのは ${j.progress}/${j.steps}、決まりの手と同じは ${j.onRule}/${j.steps}、品目だけの選び直しは ${j.cropPicks} 回、作業も作り直すのは ${j.rebuildPicks} 回、近づく手の確率の合計の平均 ${(j.massOnProgress / Math.max(j.steps, 1)).toFixed(2)}`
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
  if (findings.length) {
    console.log(`\n見直し候補（Jev が近づかない手を選んだ所、どの手の確率も ${UNSURE} 未満だった所）:\n  ${findings.join("\n  ")}`);
  }
  if (jev) {
    const spent = jev.spent();
    console.log(`\nJev: ${spent.calls} 回、入力 ${spent.inputTokens} トークン、${(spent.ms / 1000).toFixed(1)} 秒、$${spent.usd.toFixed(5)}`);
  }
}

await main();
