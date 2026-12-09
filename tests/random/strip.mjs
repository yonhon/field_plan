// 日程の画面の畝の図で、操作を乱数で選んで続け、操作のたびに性質を確かめる（操作をでたらめに並べるテスト）。
// 普段の通しテストには入れない。実行: node tests/random/strip.mjs [--seed 数] [--steps 数] [--verbose] [--shrink] [--replay ファイル]
// 本物の DB で流すときは、通しテストと同じく FIELD_PLAN_E2E_DB=local-supabase を付ける（手元の Supabase を立てておく）。
// 落ちたら、種と操作の並びを出す。同じ種で流すと、同じ操作を同じ順に選ぶ。--shrink を付けると、同じ失敗が出るいちばん短い並びに縮め、
// 流し直せるファイルに書く（--replay で流す）。目的の配置へ向かう版は strip-goal.mjs
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { DB_MODE, findChrome, openBrowser } from "../e2e/browser.mjs";
import { seed } from "../e2e/strip-tools.mjs";
import { Finding, checkBeds, fail, findingKind, openSchedule, parseArgs, perform, randomTools, replayActions, reportShrunk, settle, short, shrinkTrail, snapshot, undoModel } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const SEED = Number(args.seed ?? Date.now() % 1000000);
const STEPS = Number(args.steps ?? 30);
const VERBOSE = "verbose" in args;
const { pick, pickWeighted } = randomTools(SEED);

// 今の画面でできる操作から、乱数で 1 つ選ぶ
function choose(now) {
  // 読み直すと元に戻すの履歴が消えるので、少なめにする
  const choices = [["add", 3], ["reload", 1]];
  if (now.beds.length) {
    choices.push(["delete", 2], ["widen", 3]);
  }
  if (now.undo) {
    choices.push(["undo", 3]);
  }
  if (now.redo) {
    choices.push(["redo", 2]);
  }
  const type = pickWeighted(choices);
  if (type === "add") {
    return { type, crop: pick([false, true]), count: pick([1, 1, 2]) };
  }
  if (type === "delete") {
    return { type, bed: pick(now.beds) };
  }
  if (type === "widen") {
    return { type, key: pick(now.widths), cm: pick([60, 80, 100, 120, 150]) };
  }
  return { type };
}

// 1 手を行って確かめる部品（tools.mjs の「失敗した並びを縮める」）。消す畝は、画面の並びの何本目かで記録する
const checker = {
  async start(page, log) {
    await page.loadApp(seed(3));
    await openSchedule(page);
    const { now } = await settle(page, log, false);
    await checkBeds(page, now);
    return { now, history: undoModel(), count: 0 };
  },
  async step(page, state, action, log) {
    const before = await snapshot(page);
    const { label, expectStatus } = await perform(page, action);
    log.push(`${state.count + 1}. ${label}`);
    const { now } = await settle(page, log, expectStatus);
    const after = await snapshot(page);
    if (VERBOSE) {
      const beds = (shot) => JSON.parse(shot).beds.map((bed) => short(bed.id)).join(",");
      log.push(`   DB の畝 ${beds(before)} → ${beds(after)}、知らせ「${now.status}」`);
    }
    // 元に戻すと前の写しに、やり直すと後の写しに戻る。画面と DB の畝が同じ。例外が出ていない
    state.history.check(action, label, before, after, now);
    await checkBeds(page, now);
    if (page.errors.length) {
      fail(`例外: ${page.errors.join(" / ")}`);
    }
    return { ...state, now, count: state.count + 1 };
  },
  record(state, action) {
    return action.type === "delete" ? { type: "delete", bedAt: state.now.beds.indexOf(action.bed) } : action;
  },
  // 単純な形: 左の畝の幅、1 本だけ足す、品目なしで足す
  simpler(recorded) {
    if (recorded.type === "widen" && recorded.key !== "width:0") {
      return [{ ...recorded, key: "width:0" }];
    }
    if (recorded.type === "delete" && recorded.bedAt > 0) {
      return [{ ...recorded, bedAt: 0 }];
    }
    if (recorded.type === "add") {
      return [recorded.count > 1 && { ...recorded, count: 1 }, recorded.crop && { ...recorded, crop: false }].filter(Boolean);
    }
    return [];
  },
  resolve(state, recorded) {
    const { now } = state;
    if (recorded.type === "delete") {
      return now.beds[recorded.bedAt] ? { type: "delete", bed: now.beds[recorded.bedAt] } : null;
    }
    if (recorded.type === "widen") {
      return now.widths.includes(recorded.key) ? recorded : null;
    }
    if ((recorded.type === "undo" && !now.undo) || (recorded.type === "redo" && !now.redo)) {
      return null;
    }
    return recorded;
  },
};

async function main() {
  if (!findChrome()) {
    console.error("Chrome が見つかりません");
    process.exit(2);
  }
  const page = await openBrowser({ uuidIds: true });
  const started = Date.now();
  const log = [];
  const trail = [];
  try {
    if (args.replay) {
      console.log(`記録した並び ${args.replay} を流す、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}`);
      const result = await replayActions(page, checker, JSON.parse(readFileSync(args.replay, "utf8")), log);
      console.log(log.join("\n"));
      if (result) {
        console.log(`\n見つかった（${result.at + 1} 手目）: ${result.error.message}`);
        process.exitCode = 1;
      } else {
        console.log("通りました");
      }
      return;
    }
    console.log(`種 ${SEED}、${STEPS} 回、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}`);
    let state = await checker.start(page, log);
    for (let step = 1; step <= STEPS; step += 1) {
      const action = choose(state.now);
      trail.push(checker.record(state, action));
      try {
        state = await checker.step(page, state, action, log);
      } catch (error) {
        error.action = action;
        throw error;
      }
    }
    console.log(log.join("\n"));
    console.log(`通りました（${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
  } catch (error) {
    console.log(log.join("\n"));
    console.log(`\n${error instanceof Finding ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    console.log(`同じ並びで流す: node tests/random/strip.mjs --seed ${SEED} --steps ${STEPS}`);
    process.exitCode = 1;
    const kind = findingKind(error, error.action);
    if ("shrink" in args && kind) {
      console.log(`\n縮める（${trail.length} 手から。失敗の種類: ${kind}）…`);
      const shrunk = await shrinkTrail(page, checker, trail, kind, { progress: (length, runs) => console.log(`  ${length} 手（流し直し ${runs} 回）`) });
      console.log(await reportShrunk(page, checker, shrunk, join(tmpdir(), `field-plan-strip-${SEED}.json`)));
    }
  } finally {
    await page.close();
  }
}

await main();
