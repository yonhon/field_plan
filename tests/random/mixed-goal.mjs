// 工程の計画と作業の実績を混ぜて、種から決めた目的（畝ごとの作付と、作付ごとの記録）へ向かって操作を続けるテスト。
// 作付の操作（入力の窓の工程の計画）と記録の操作（今日のタブの実績と入力の窓）を混ぜ、毎回、作付の詳細も開いて確かめるので、
// 日程・今日・作付の詳細の画面をまたいで動く。7 割は目的へ近づく操作（先に作付、あとで記録）、3 割は寄り道を選ぶ。
// 目的に届いたら、読み直しても同じかを見て、次の目的に替えて続ける。
// 操作のたびに確かめること:
// - 粗い見本（mixed-model.mjs）で結果を見込み、DB の作付と記録を比べる。作付を消すと、その作付の記録も消える
// - 記録のある作付を消すときの確かめの窓が、見本の記録の件数を出す。記録のない作付では窓を出さない
// - 品目を選び直したときの「作業は前の品目のまま」の書き添え。防除を保存する前の「本剤 n 回目」
// - 作付ごとに、作付の詳細の使用回数と、収穫の計画の行（つながった実績の件数、「作業中」）が DB と合う
// - 元に戻すと前の写しに戻る。画面と DB の畝が同じ。例外が出ない
// 普段の通しテストには入れない。実行: node tests/random/mixed-goal.mjs [--seed 数] [--goals 目的の数] [--steps 1 つの目的の上限] [--verbose] [--shrink] [--replay ファイル]
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DB_MODE, findChrome, openBrowser } from "../e2e/browser.mjs";
import { BEDS, OFFSETS, PRODUCT, compareRecords, describe, expect, harvestState, layout, mixedSeed, newTarget, reached, selectable, sprayCount, toward } from "./mixed-model.mjs";
import { CROPS, addDays, compare as comparePlantings } from "./planting-model.mjs";
import { Finding, checkBeds, fail, findingKind, openSchedule, parseArgs, perform, randomTools, readDetail, replayActions, reportShrunk, screen, settle, shrinkTrail, snapshot, undoModel } from "./tools.mjs";

const args = parseArgs(process.argv.slice(2));
const SEED = Number(args.seed ?? Date.now() % 1000000);
const STEPS = Number(args.steps ?? 40);
const GOALS = Number(args.goals ?? 4);
const VERBOSE = "verbose" in args;
const random = randomTools(SEED);
const { next, pick, pickWeighted } = random;
const log = [];
const trail = [];
const DETOUR = 0.3;
const RESELECT = ["process-crop", "process-cancel", "process-rebuild"];
const windowOf = (iso) => (iso >= "2026-08-01" ? 1 : 0);
const plantingsOf = (model) => BEDS.flatMap((bed) => model.plantings[bed].map((item) => ({ bed, item })));

// 寄り道。作付の操作（違う品目を選んで保存、選んでキャンセル、違う日に並べ直す）と、記録の操作（作付に記録を足す、日を直す、消す）、
// 元に戻す、やり直す、読み直す
function detour(model, now) {
  const plantings = plantingsOf(model);
  const choices = [["reload", 1]];
  if (plantings.length) {
    choices.push(["process-crop", 2], ["process-cancel", 1], ["process-arrange", 2], ["log-add", 3]);
  }
  if (model.records.length) {
    choices.push(["log-edit", 2], ["log-delete", 2]);
  }
  if (now.undo) {
    choices.push(["undo", 3]);
  }
  if (now.redo) {
    choices.push(["redo", 2]);
  }
  const type = pickWeighted(choices);
  if (type === "process-crop" || type === "process-cancel") {
    const { bed, item } = pick(plantings);
    return { type, bed, planting: item.id, crop: CROPS.find((crop) => crop.name !== item.crop).id };
  }
  if (type === "process-arrange") {
    const { bed, item } = pick(plantings);
    return { type, bed, planting: item.id, date: addDays(item.plant, pick([-1, 1]) * (1 + Math.floor(next() * 20))) };
  }
  if (type === "log-add") {
    // 窓でその作付を選べる日と種類だけ（作付の切り替わりより前の日の収穫などは、窓に出ない）
    for (let tries = 0; tries < 5; tries += 1) {
      const { item } = pick(plantings);
      const kind = pick(Object.keys(OFFSETS));
      const date = addDays(item.plant, pick(OFFSETS[kind]));
      const link = kind === "harvest" && next() < 0.6;
      if (selectable(model, item.id, date, kind)) {
        return { type, kind, date, on: [item.id], link, finishes: link && next() < 0.5 };
      }
    }
    return { type: "reload" };
  }
  if (type === "log-edit") {
    const record = pick(model.records);
    return { type, log: record.id, date: addDays(record.date, pick([-2, -1, 1, 2])) };
  }
  if (type === "log-delete") {
    return { type, log: pick(model.records).id };
  }
  return { type };
}

// 作付の ID を、畝の位置と何作目かに。記録の ID を、見本の並びの何件目かに（縮めるときの記録の形）
function plantingAt(model, id) {
  for (const [k, bed] of BEDS.entries()) {
    const j = model.plantings[bed].findIndex((item) => item.id === id);
    if (j >= 0) {
      return [k, j];
    }
  }
  return null;
}
const plantingFrom = (model, at) => (at ? model.plantings[BEDS[at[0]]]?.[at[1]] ?? null : null);

const checker = {
  async start(page, log) {
    await page.loadApp(mixedSeed());
    await openSchedule(page);
    const { now } = await settle(page, log, false);
    return { now, model: layout(await page.saved()), history: undoModel(), count: 0 };
  },
  async step(page, state, action, log, prefix = "") {
    const { model } = state;
    const before = await snapshot(page);
    const { label, expectStatus, note, nth } = await perform(page, action);
    log.push(`${state.count + 1}. ${prefix}${label}`);
    if (RESELECT.includes(action.type)) {
      const old = model.plantings[action.bed].find((item) => item.id === action.planting).crop;
      if (!note.includes(`作業は前の品目「${old}」のままです`)) {
        fail(`品目を選び直したのに、作業は前の品目のままと書き添えていない（書き添え: 「${note}」）`);
      }
    }
    // 作付を消すときの確かめ。記録はどれも作付 1 つが対象なので、外す記録はすべて記録ごと消える
    if (action.type === "process-delete") {
      const count = model.records.filter((item) => item.on === action.planting).length;
      const want = count ? `作業の記録 ${count} 件から、この作付を外します。そのうち、ほかに対象のない記録 ${count} 件は、記録ごと消えます。` : "";
      if (count ? !note.startsWith(want) : note) {
        fail(`作付を消すときの確かめが見本と違う（窓: 「${note || "出ない"}」、見込み: 「${want || "出ない"}」）`);
      }
    }
    if (nth !== null && nth !== undefined) {
      const on = action.on ? action.on[0] : model.records.find((item) => item.id === action.log).on;
      const want = sprayCount(model.records, on, action.log ?? null) + 1;
      if (nth !== want) {
        fail(`防除の窓の「本剤 ${nth} 回目」が、見本の ${want} 回目と違う（${label}）`);
      }
    }
    const { now } = await settle(page, log, expectStatus);
    const after = await snapshot(page);
    const data = await page.saved();
    const actual = layout(data);
    if (VERBOSE) {
      log.push(`   ${describe(model)} → ${describe(actual)}、知らせ「${now.status}」`);
    }
    if (action.type === "process-cancel" && before !== after) {
      fail("キャンセルしたのに DB が変わった");
    }
    const expected = expect(model, action);
    if (expected) {
      comparePlantings(expected.plantings, actual.plantings, label);
      compareRecords(expected.records, actual.records, label);
    }
    state.history.check(action, label, before, after, now);
    // 作付ごとに、作付の詳細の使用回数と収穫の計画の行を、DB と比べる
    for (const { bed, item } of plantingsOf(actual)) {
      const harvest = data.works.find((work) => work.planting_id === item.id && work.work_type === "harvest" && !work.cancelled_on);
      const shown = await readDetail(page, item.id, PRODUCT, harvest?.id ?? "なし");
      if (shown.usage !== sprayCount(actual.records, item.id)) {
        fail(`作付の詳細の使用回数が DB と違う（${bed.slice(-4)} の作付 ${item.id.slice(0, 4)}: 画面 ${shown.usage} 回、DB の防除の記録 ${sprayCount(actual.records, item.id)} 件）`);
      }
      const plan = harvestState(actual.records, item.id);
      if (harvest && (shown.links !== plan.links || shown.going !== (plan.links > 0 && !plan.done))) {
        fail(`作付の詳細の収穫の計画の行が DB と違う（作付 ${item.id.slice(0, 4)}: 画面 実績 ${shown.links} 件${shown.going ? "・作業中" : ""}、DB ${plan.links} 件${plan.done ? "・完了" : ""}）`);
      }
    }
    // 日程の画面に戻り、画面と DB の畝を比べる
    await openSchedule(page);
    await checkBeds(page, await screen(page));
    if (page.errors.length) {
      fail(`例外: ${page.errors.join(" / ")}`);
    }
    return { ...state, now, model: actual, count: state.count + 1 };
  },
  record(state, action) {
    const { model } = state;
    const recorded = { ...action };
    if (action.planting) {
      delete recorded.planting;
      recorded.plantingAt = plantingAt(model, action.planting);
    }
    if (action.on) {
      recorded.on = action.on.map((id) => plantingAt(model, id));
    }
    if (action.log) {
      delete recorded.log;
      recorded.logAt = model.records.findIndex((item) => item.id === action.log);
    }
    return recorded;
  },
  // 今はできない操作は飛ばす。アプリが断る作付の追加（後に始まる作付より前、前の作付が続いているうち）と、今と同じ品目を選ぶ操作も
  resolve(state, recorded) {
    const { now, model } = state;
    if ((recorded.type === "undo" && !now.undo) || (recorded.type === "redo" && !now.redo)) {
      return null;
    }
    const action = { ...recorded };
    if ("plantingAt" in recorded) {
      const item = plantingFrom(model, recorded.plantingAt);
      if (!item || (RESELECT.includes(recorded.type) && CROPS.find((crop) => crop.id === recorded.crop)?.name === item.crop)) {
        return null;
      }
      delete action.plantingAt;
      action.planting = item.id;
    }
    if (recorded.on) {
      const items = recorded.on.map((at) => plantingFrom(model, at));
      if (items.some((item) => !item)) {
        return null;
      }
      action.on = items.map((item) => item.id);
    }
    if ("logAt" in recorded) {
      const item = model.records[recorded.logAt];
      if (!item) {
        return null;
      }
      delete action.logAt;
      action.log = item.id;
    }
    if (recorded.type === "process-add" && !model.plantings[recorded.bed].every((item) => item.plant < recorded.date && windowOf(item.plant) < windowOf(recorded.date))) {
      return null;
    }
    if (recorded.type === "log-add" && !selectable(model, action.on[0], recorded.date, recorded.kind)) {
      return null;
    }
    return action;
  },
  // 単純な形: 1 作目・1 件目を指す、計画につながない、除草にする
  simpler(recorded) {
    const list = [];
    if (recorded.plantingAt && recorded.plantingAt[1] > 0) {
      list.push({ ...recorded, plantingAt: [recorded.plantingAt[0], 0] });
    }
    if ("logAt" in recorded && recorded.logAt > 0) {
      list.push({ ...recorded, logAt: 0 });
    }
    if (recorded.link) {
      list.push({ ...recorded, link: false, finishes: false });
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
    console.log(`種 ${SEED}、目的 ${GOALS} つ、${DB_MODE ? "本物の DB（手元の Supabase）" : "ローカルの保存（strict）"}。作付は 品目の頭 2 文字＋定植日（/ で畝を分ける）、｜の後は記録（[畝-何作目]）`);
    let state = await checker.start(page, log);
    let detours = 0;
    for (let goal = 1; goal <= GOALS; goal += 1) {
      const target = newTarget(random);
      log.push(`== 目的 ${goal}: 作付 ${Object.values(target.plantings).map((list) => list.map((item) => `${item.crop.slice(0, 2)}${item.plant.slice(5)}`).join("→") || "なし").join(" / ")}、記録 ${target.records.length} 件`);
      let steps = 0;
      while (!reached(state.model, target)) {
        steps += 1;
        if (steps > STEPS) {
          fail(`${STEPS} 回で目的 ${goal} に届かない\n  今: ${describe(state.model)}`);
        }
        const away = next() < DETOUR;
        detours += away ? 1 : 0;
        state = await run(page, state, away ? detour(state.model, state.now) : toward(state.model, target), away ? "寄り道: " : "");
      }
      state = await run(page, state, { type: "reload" }, "目的に届いたので: ");
      log.push(`   目的 ${goal} に届いた（${steps} 回）: ${describe(state.model)}`);
    }
    console.log(log.join("\n"));
    console.log(`目的 ${GOALS} つに届きました（${state.count} 回、うち寄り道 ${detours} 回、${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
  } catch (error) {
    console.log(log.join("\n"));
    console.log(`\n${error instanceof Finding ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    console.log(`同じ並びで流す: node tests/random/mixed-goal.mjs --seed ${SEED} --goals ${GOALS} --steps ${STEPS}`);
    process.exitCode = 1;
    const kind = findingKind(error, error.action);
    if ("shrink" in args && kind) {
      console.log(`\n縮める（${trail.length} 手から。失敗の種類: ${kind}）…`);
      const shrunk = await shrinkTrail(page, checker, trail, kind, { progress: (length, runs) => console.log(`  ${length} 手（流し直し ${runs} 回）`) });
      console.log(await reportShrunk(page, checker, shrunk, join(tmpdir(), `field-plan-mixed-goal-${SEED}.json`)));
    }
  } finally {
    await page.close();
  }
}

await main();
