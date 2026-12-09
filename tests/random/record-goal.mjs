// 作業の実績で、種から決めた目的の記録の組（除草・防除・収穫の記録。日と、対象の作付か区画。収穫は計画につなぐか）へ向かって
// 操作を続けるテスト。
// 7 割は目的へ近づく操作（実績を入れる、日や対象を直す、消す）、3 割は寄り道（目的にない実績を入れる、違う日や対象に直す、
// 消す、元に戻す、やり直す、読み直す）を選ぶ。目的に届いたら、読み直しても同じかを見て、次の目的に替えて続ける。
// 操作のたびに、粗い見本（record-model.mjs）で結果を見込んで DB と比べる。防除の記録を保存する前には、窓に出る「本剤 n 回目」が、
// 見本の使用回数（対象の作付のうち多いほう）に 1 を足した数かを見る。保存したあとは、作付の詳細の「農薬の使用回数」の表を開き、
// 作付ごとの回数が、DB の防除の記録の件数と合うかを見る。同じ画面で、収穫の計画の行に出る実績の件数と「作業中」の印が、
// DB の計画につながった収穫の記録と合うかも見る。元に戻すと前の写しに戻ること、例外が出ないことも確かめる。
// 普段の通しテストには入れない。実行: node tests/random/record-goal.mjs [--seed 数] [--goals 目的の数] [--steps 1 つの目的の上限] [--verbose] [--shrink] [--replay ファイル]
// --shrink と --replay は strip.mjs と同じ（失敗した並びを縮める。記録した並びを流す）
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DB_MODE, findChrome, openBrowser } from "../e2e/browser.mjs";
import { DATES, PLANTINGS, PRODUCT, TARGET_SETS, TYPES, compare, describe, expect, harvestState, harvestWork, linkFor, newTarget, recordLayout, recordSeed, reached, sprayCount, targetSets, toward } from "./record-model.mjs";
import { Finding, fail, findingKind, openRecords, parseArgs, perform, randomTools, readDetail, replayActions, reportShrunk, settle, shrinkTrail, snapshot, undoModel } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const SEED = Number(args.seed ?? Date.now() % 1000000);
const STEPS = Number(args.steps ?? 30);
const GOALS = Number(args.goals ?? 6);
const VERBOSE = "verbose" in args;
const random = randomTools(SEED);
const { next, pick, pickWeighted } = random;
const log = [];
const trail = [];
const DETOUR = 0.3;

// 見本の対象（作付の位置、計画につなぐ作付の位置）と、操作の対象（作付の ID、計画の実績にするか）を行き来する
const toIds = (on) => (on === "block" ? on : on.map((i) => PLANTINGS[i]));
const toIndexes = (on) => (on === "block" ? on : on.map((id) => PLANTINGS.indexOf(id)));
function toModel(action) {
  if (!action.on) {
    return action;
  }
  const on = toIndexes(action.on);
  return action.type === "log-add" ? { ...action, on, linked: action.link ? on : [] } : { ...action, on };
}
function fromModel(action) {
  if (!action?.on) {
    return action;
  }
  const { linked, ...rest } = action;
  return action.type === "log-add" ? { ...rest, on: toIds(action.on), link: Boolean(linked?.length), finishes: Boolean(action.finishes) } : { ...rest, on: toIds(action.on) };
}

// 寄り道。目的とは関係なく、今できる操作から選ぶ
function detour(records, now) {
  const choices = [["log-add", 3], ["reload", 1]];
  if (records.length) {
    choices.push(["log-edit", 3], ["log-delete", 2]);
  }
  if (now.undo) {
    choices.push(["undo", 3]);
  }
  if (now.redo) {
    choices.push(["redo", 2]);
  }
  const type = pickWeighted(choices);
  if (type === "log-add") {
    const kind = pick(TYPES);
    const on = pick(targetSets(kind));
    return fromModel({ type, kind, date: pick(DATES), on, ...linkFor(kind, on, random) });
  }
  if (type === "log-edit") {
    // 対象は、畝のあいだでだけ替える（区画との行き来は、消して入れ直す）
    const item = pick(records);
    const others = TARGET_SETS.filter((on) => on !== "block" && item.on !== "block" && on.join() !== item.on.join());
    return next() < 0.5 || !others.length ? { type, log: item.id, date: pick(DATES.filter((date) => date !== item.date)) } : { type, log: item.id, on: toIds(pick(others)) };
  }
  if (type === "log-delete") {
    return { type, log: pick(records).id };
  }
  return { type };
}

// 1 手を行って確かめる部品（tools.mjs の「失敗した並びを縮める」）。実績は、見本の並び（日、種類、対象の順）で何件目かで記録する
const checker = {
  async start(page, log) {
    await page.loadApp(recordSeed());
    await openRecords(page);
    const { now } = await settle(page, log, false);
    return { now, records: recordLayout(await page.saved()), history: undoModel(), count: 0 };
  },
  async step(page, state, action, log, prefix = "") {
    const { records } = state;
    const before = await snapshot(page);
    const { label, expectStatus, nth } = await perform(page, action);
    log.push(`${state.count + 1}. ${prefix}${label}`);
    // 防除を保存する前の「本剤 n 回目」は、対象の作付の、この記録を除いた使用回数のうち多いほうに 1 を足した数
    if (nth !== null && nth !== undefined) {
      // 区画で選んだときは、区画にある畝の作付（試しでは両方）で照らす
      const on = toModel(action).on ?? records.find((item) => item.id === action.log).on;
      const want = Math.max(...(on === "block" ? [0, 1] : on).map((i) => sprayCount(records, i, action.log ?? null))) + 1;
      if (nth !== want) {
        fail(`防除の窓の「本剤 ${nth} 回目」が、見本の ${want} 回目と違う（${label}）`);
      }
    }
    const { now } = await settle(page, log, expectStatus);
    const after = await snapshot(page);
    const actual = recordLayout(await page.saved());
    const expected = expect(records, toModel(action));
    if (VERBOSE) {
      log.push(`   ${describe(records)} → ${describe(actual)}、知らせ「${now.status}」`);
    }
    if (expected) {
      compare(expected, actual, label);
    }
    state.history.check(action, label, before, after, now);
    // 作付の詳細の使用回数 ＝ DB の、その作付か区画の防除の記録の件数。収穫の計画の行 ＝ DB の、計画につながった収穫の記録
    for (const [i, id] of PLANTINGS.entries()) {
      const shown = await readDetail(page, id, PRODUCT, harvestWork(i));
      if (shown.usage !== sprayCount(actual, i)) {
        fail(`作付の詳細の使用回数が DB と違う（畝 ${i + 1}: 画面 ${shown.usage} 回、DB の防除の記録 ${sprayCount(actual, i)} 件）`);
      }
      const plan = harvestState(actual, i);
      if (shown.links !== plan.links || shown.going !== (plan.links > 0 && !plan.done)) {
        fail(
          `作付の詳細の収穫の計画の行が DB と違う（畝 ${i + 1}: 画面 実績 ${shown.links} 件${shown.going ? "・作業中" : ""}、` +
            `DB 計画につながった記録 ${plan.links} 件${plan.links ? (plan.done ? "・完了" : "・作業中") : ""}）`
        );
      }
    }
    await openRecords(page);
    if (page.errors.length) {
      fail(`例外: ${page.errors.join(" / ")}`);
    }
    return { ...state, now, records: actual, count: state.count + 1 };
  },
  record(state, action) {
    if (!action.log) {
      return action;
    }
    const { log: id, ...rest } = action;
    return { ...rest, logAt: state.records.findIndex((item) => item.id === id) };
  },
  resolve(state, recorded) {
    const { now, records } = state;
    if ((recorded.type === "undo" && !now.undo) || (recorded.type === "redo" && !now.redo)) {
      return null;
    }
    if (!("logAt" in recorded)) {
      return recorded;
    }
    const { logAt, ...rest } = recorded;
    return records[logAt] ? { ...rest, log: records[logAt].id } : null;
  },
  // 単純な形: 1 件目の実績を指す、畝 1 だけを対象にする、計画につながない、除草にする
  simpler(recorded) {
    const list = [];
    if ("logAt" in recorded && recorded.logAt > 0) {
      list.push({ ...recorded, logAt: 0 });
    }
    if (recorded.on && (recorded.on === "block" || recorded.on.length > 1)) {
      list.push({ ...recorded, on: [PLANTINGS[0]] });
    }
    if (recorded.link) {
      list.push({ ...recorded, link: false, finishes: false });
    }
    if (recorded.type === "log-add" && recorded.kind !== "weed") {
      list.push({ ...recorded, kind: "weed", link: false, finishes: false });
    }
    return list;
  },
};

async function run(page, state, action, prefix = "") {
  trail.push(checker.record(state, action));
  try {
    return await checker.step(page, state, action, log, prefix);
  } catch (error) {
    error.action = action;
    throw error;
  }
}

async function main() {
  if (!findChrome()) {
    console.error("Chrome が見つかりません");
    process.exit(2);
  }
  const page = await openBrowser({ uuidIds: true });
  const started = Date.now();
  try {
    if (args.replay) {
      console.log(`記録した並び ${args.replay} を流す、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}`);
      const result = await replayActions(page, checker, JSON.parse(readFileSync(args.replay, "utf8")), log);
      console.log(log.join("\n"));
      console.log(result ? `\n見つかった（${result.at + 1} 手目）: ${result.error.message}` : "通りました");
      process.exitCode = result ? 1 : 0;
      return;
    }
    console.log(`種 ${SEED}、目的 ${GOALS} つ、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}。実績は 月-日＋種類[対象の畝]`);
    let state = await checker.start(page, log);
    let detours = 0;
    for (let goal = 1; goal <= GOALS; goal += 1) {
      const target = newTarget(random);
      log.push(`== 目的 ${goal}: ${describe(target)}`);
      let steps = 0;
      while (!reached(state.records, target)) {
        steps += 1;
        if (steps > STEPS) {
          fail(`${STEPS} 回で目的 ${goal} に届かない\n  目的: ${describe(target)}\n  今:   ${describe(state.records)}`);
        }
        const away = next() < DETOUR;
        detours += away ? 1 : 0;
        state = await run(page, state, away ? detour(state.records, state.now) : fromModel(toward(state.records, target)), away ? "寄り道: " : "");
      }
      state = await run(page, state, { type: "reload" }, "目的に届いたので: ");
      log.push(`   目的 ${goal} に届いた（${steps} 回）`);
    }
    console.log(log.join("\n"));
    console.log(`目的 ${GOALS} つに届きました（${state.count} 回、うち寄り道 ${detours} 回、${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
  } catch (error) {
    console.log(log.join("\n"));
    console.log(`\n${error instanceof Finding ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    console.log(`同じ並びで流す: node tests/random/record-goal.mjs --seed ${SEED} --goals ${GOALS} --steps ${STEPS}`);
    process.exitCode = 1;
    const kind = findingKind(error, error.action);
    if ("shrink" in args && kind) {
      console.log(`\n縮める（${trail.length} 手から。失敗の種類: ${kind}）…`);
      const shrunk = await shrinkTrail(page, checker, trail, kind, { progress: (length, runs) => console.log(`  ${length} 手（流し直し ${runs} 回）`) });
      console.log(await reportShrunk(page, checker, shrunk, join(tmpdir(), `field-plan-record-goal-${SEED}.json`)));
    }
  } finally {
    await page.close();
  }
}

await main();
