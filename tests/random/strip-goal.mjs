// 日程の画面の畝の図で、種から決めた目的の配置（畝の本数、左から順の幅と品目のあり・なし）へ向かって操作を続けるテスト。
// 目的に届いたら、読み直しても同じかを見て、次の目的に替えて続ける（計画を練り直すのと同じ。履歴が長くなり、作付の多い状態も通る）。
// 7 割は目的へ近づく操作、3 割は寄り道（違う幅の畝を足す、消す、違う幅にする、元に戻す、やり直す、読み直す）を選ぶ。
// 操作のたびに、粗い見本（畝ごとの左端と幅の cm、品目のあり・なし）で結果を予想して DB と比べ、最後に目的の配置になったかを見る。
// strip.mjs と同じく、元に戻すと前の写しに戻ること、画面と DB の畝が同じこと、例外が出ないことも確かめる。
// 普段の通しテストには入れない。実行: node tests/random/strip-goal.mjs [--seed 数] [--goals 目的の数] [--steps 1 つの目的の上限] [--verbose] [--shrink] [--replay ファイル]
// --shrink と --replay は strip.mjs と同じ（失敗した並びを縮める。記録した並びを流す）
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DB_MODE, findChrome, openBrowser } from "../e2e/browser.mjs";
import { seed } from "../e2e/strip-tools.mjs";
import { AISLE, WIDTHS, compare, describe, expect, layout, newTarget, reached, toward } from "./bed-model.mjs";
import { Finding, checkBeds, fail, findingKind, openSchedule, parseArgs, perform, randomTools, replayActions, reportShrunk, settle, shrinkTrail, snapshot, undoModel } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const SEED = Number(args.seed ?? Date.now() % 1000000);
const STEPS = Number(args.steps ?? 80);
const GOALS = Number(args.goals ?? 5);
const VERBOSE = "verbose" in args;
const random = randomTools(SEED);
const { next, pick, pickWeighted } = random;
const log = [];
const trail = [];

const DETOUR = 0.3;
// 寄り道。目的とは関係なく、今の画面でできる操作から選ぶ
function detour(beds, now) {
  const choices = [["add", 3], ["widen", 3], ["reload", 1]];
  if (beds.length > 1) {
    choices.push(["delete", 2]);
  }
  if (now.undo) {
    choices.push(["undo", 3]);
  }
  if (now.redo) {
    choices.push(["redo", 2]);
  }
  const type = pickWeighted(choices);
  if (type === "add") {
    return { type, crop: next() < 0.5, width: pick(WIDTHS), aisle: AISLE, count: 1 };
  }
  if (type === "delete") {
    return { type, bed: pick(beds).id };
  }
  if (type === "widen") {
    return { type, key: `width:${Math.floor(next() * beds.length)}`, cm: pick([...WIDTHS, 150]) };
  }
  return { type };
}

// 1 手を行って確かめる部品（tools.mjs の「失敗した並びを縮める」）。畝は、左から何本目かで記録する
const checker = {
  async start(page, log) {
    await page.loadApp(seed(3));
    await openSchedule(page);
    const { now } = await settle(page, log, false);
    await checkBeds(page, now);
    return { now, beds: layout(await page.saved(), now.date), history: undoModel(), count: 0 };
  },
  async step(page, state, action, log, prefix = "") {
    const before = await snapshot(page);
    const { label, expectStatus } = await perform(page, action);
    log.push(`${state.count + 1}. ${prefix}${label}`);
    const settled = await settle(page, log, expectStatus);
    const { now } = settled;
    const after = await snapshot(page);
    const actual = layout(await page.saved(), now.date);
    const expected = expect(state.beds, action, settled.notice);
    if (VERBOSE) {
      log.push(`   ${describe(state.beds)} → ${describe(actual)}、知らせ「${now.status}」`);
    }
    if (expected) {
      compare(expected, actual, label);
    }
    state.history.check(action, label, before, after, now);
    await checkBeds(page, now);
    if (page.errors.length) {
      fail(`例外: ${page.errors.join(" / ")}`);
    }
    return { ...state, now, beds: actual, count: state.count + 1 };
  },
  record(state, action) {
    return action.bed ? { ...action, bed: undefined, bedAt: state.beds.findIndex((bed) => bed.id === action.bed) } : action;
  },
  resolve(state, recorded) {
    const { now, beds } = state;
    if ("bedAt" in recorded) {
      const { bedAt, ...rest } = recorded;
      return beds[bedAt] ? { ...rest, bed: beds[bedAt].id } : null;
    }
    if (recorded.type === "widen") {
      return Number(recorded.key.split(":")[1]) < beds.length && now.widths.includes(recorded.key) ? recorded : null;
    }
    if ((recorded.type === "undo" && !now.undo) || (recorded.type === "redo" && !now.redo)) {
      return null;
    }
    return recorded;
  },
  // 単純な形: 左の畝を指す、品目なしで足す
  simpler(recorded) {
    if (recorded.type === "widen" && recorded.key !== "width:0") {
      return [{ ...recorded, key: "width:0" }];
    }
    if ("bedAt" in recorded && recorded.bedAt > 0) {
      return [{ ...recorded, bedAt: 0 }];
    }
    if (recorded.type === "add" && recorded.crop) {
      return [{ ...recorded, crop: false }];
    }
    return [];
  },
};

// 1 手を行い、記録に足す。失敗したら、その操作を失敗に持たせる（縮めるときの失敗の種類）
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
    console.log(`種 ${SEED}、目的 ${GOALS} つ、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}。幅は cm、菜は作付あり`);
    let state = await checker.start(page, log);
    let detours = 0;

    for (let goal = 1; goal <= GOALS; goal += 1) {
      const target = newTarget(random);
      log.push(`== 目的 ${goal}: ${describe(target)}`);
      let steps = 0;
      while (!reached(state.beds, target)) {
        steps += 1;
        if (steps > STEPS) {
          fail(`${STEPS} 回で目的 ${goal} に届かない\n  目的: ${describe(target)}\n  今:   ${describe(state.beds)}`);
        }
        const away = next() < DETOUR;
        detours += away ? 1 : 0;
        state = await run(page, state, away ? detour(state.beds, state.now) : toward(state.beds, target), away ? "寄り道: " : "");
      }
      // 目的の配置になったら、読み直しても同じかを見る（元に戻すの履歴は消える。読み直しで DB が変わらないことは undoModel が見る）
      state = await run(page, state, { type: "reload" }, "目的に届いたので: ");
      log.push(`   目的 ${goal} に届いた（${steps} 回）`);
    }
    console.log(log.join("\n"));
    console.log(`目的 ${GOALS} つに届きました（${state.count} 回、うち寄り道 ${detours} 回、${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
  } catch (error) {
    console.log(log.join("\n"));
    console.log(`\n${error instanceof Finding ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    console.log(`同じ並びで流す: node tests/random/strip-goal.mjs --seed ${SEED} --goals ${GOALS} --steps ${STEPS}`);
    process.exitCode = 1;
    const kind = findingKind(error, error.action);
    if ("shrink" in args && kind) {
      console.log(`\n縮める（${trail.length} 手から。失敗の種類: ${kind}）…`);
      const shrunk = await shrinkTrail(page, checker, trail, kind, { progress: (length, runs) => console.log(`  ${length} 手（流し直し ${runs} 回）`) });
      console.log(await reportShrunk(page, checker, shrunk, join(tmpdir(), `field-plan-strip-goal-${SEED}.json`)));
    }
  } finally {
    await page.close();
  }
}

await main();
