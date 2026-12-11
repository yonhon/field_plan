// Jev の比べの共通の部品（tests/random/compare-core.mjs）が、手を正しく数えるかのテスト。ブラウザーも Jev も使わず、数直線の
// 作り物の見本と、記録した答え（--replay）で runCompare を流す。実行: node --test "tests/*.test.mjs"
// docs/jev-runs.md の数（届いた本数、近づかない手、手数）は、ここで確かめる部品が出す（2026-12-10 に、元に戻すの数え方と、
// 画面の文の渡し方で、道具の誤りが続いた）
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "./test-api.mjs";
import {
  cellOf,
  historyFields,
  historyLength,
  judgeChoice,
  newStats,
  optionProblems,
  optionsText,
  predict,
  runCompare,
  seenKind,
  seenTally,
  stuckWatch,
  trailKeeper,
} from "./random/compare-core.mjs";
import { parseArgs } from "./random/tools.mjs";

// 数直線の見本。状態は { x }、目的に届くのは x が同じとき。「上げる」で近づき、「下げる」で離れる
const describe = (model) => `x=${model.x}`;
const toward = (model, target) => (model.x < target.x ? { type: "inc" } : model.x > target.x ? { type: "dec" } : null);
const expect = (model, action) => (action.type === "inc" ? { x: model.x + 1 } : action.type === "dec" ? { x: model.x - 1 } : null);
const score = (model, target) => Math.abs(model.x - target.x);
// 元に戻すの見本（tools.mjs の undoModel の peek と同じ形）。打った手の前・後の状態を積む
function fakeHistory(done = []) {
  return {
    done,
    peek: () => ({ undo: done.length ? { models: done.at(-1) } : null, redo: null }),
  };
}

test("判定: 近づく手を選び、確率に自信があれば見直し候補に出さない", () => {
  const list = [
    { key: "a1", action: { type: "inc" } },
    { key: "a2", action: { type: "dec" } },
  ];
  const stats = newStats();
  const model = { x: 0 };
  const target = { x: 2 };
  const result = judgeChoice({
    list,
    chosen: list[0],
    answer: { probabilities: { a1: 0.7, a2: 0.3 } },
    rule: { type: "inc" },
    options: { a1: "上げる", a2: "下げる" },
    model,
    score: (value) => score(value, target),
    after: (action) => expect(model, action),
    stats,
  });
  assert.deepEqual(result, { progress: true, finding: null });
  assert.equal(stats.judged, 1);
  assert.equal(stats.progress, 1);
  assert.equal(stats.onRule, 1);
  assert.equal(stats.massOnProgress, 0.7);
});

test("判定: 近づかない手と、どの手の確率も 0.4 未満の近づく手は、見直し候補に出す", () => {
  const list = [
    { key: "a1", action: { type: "inc" } },
    { key: "a2", action: { type: "dec" } },
    { key: "a3", action: { type: "reload" } },
  ];
  const options = { a1: "上げる", a2: "下げる", a3: "読み直す" };
  const model = { x: 0 };
  const run = (chosen, probabilities, stats) =>
    judgeChoice({ list, chosen, answer: { probabilities }, rule: { type: "inc" }, options, model, score: (value) => score(value, { x: 2 }), after: (action) => expect(model, action), stats });
  const stats = newStats();
  const stray = run(list[1], { a1: 0.3, a2: 0.6, a3: 0.1 }, stats);
  assert.equal(stray.progress, false);
  assert.match(stray.finding, /^近づかない手を選んだ\n {6}0\.60 下げる\n {6}0\.30 上げる（近づく）\n {6}0\.10 読み直す$/);
  const unsure = run(list[0], { a1: 0.35, a2: 0.33, a3: 0.32 }, stats);
  assert.equal(unsure.progress, true);
  assert.match(unsure.finding, /^どの手にも自信がない/);
  assert.equal(stats.judged, 2);
  assert.equal(stats.progress, 1);
  assert.equal(stats.onRule, 1);
});

test("判定: 選んだ手を ruleShape でそろえてから、決まりの手と同じかを数える（窓の中の手の印を外す）", () => {
  const list = [{ key: "w1", action: { type: "inc", continued: true } }];
  const model = { x: 0 };
  const judge = (ruleShape) => {
    const stats = newStats();
    judgeChoice({ list, chosen: list[0], answer: { probabilities: { w1: 1 } }, rule: { type: "inc" }, options: { w1: "上げる" }, model, score: (value) => score(value, { x: 2 }), after: () => ({ x: 1 }), stats, ruleShape });
    return stats.onRule;
  };
  assert.equal(judge(undefined), 0, "そろえなければ、印の分だけ違う手に見える");
  assert.equal(judge(({ continued, ...action }) => action), 1);
});

test("見込み: 元に戻すは見本の履歴の前の状態、読み直すは今のまま、見込めない手は null", () => {
  const history = fakeHistory([{ before: { x: 1 }, after: { x: 0 } }]);
  assert.deepEqual(predict({ x: 0 }, { type: "undo" }, history, expect), { x: 1 });
  assert.equal(predict({ x: 0 }, { type: "redo" }, history, expect), null);
  assert.deepEqual(predict({ x: 0 }, { type: "reload" }, history, expect), { x: 0 });
  assert.deepEqual(predict({ x: 0 }, { type: "inc" }, history, expect), { x: 1 });
  assert.equal(predict({ x: 0 }, { type: "open" }, history, expect), null);
});

test("行き詰まり: 同じ状態が 5 手続くか、同じ状態に 5 回戻ったら", () => {
  const same = stuckWatch(describe);
  for (let i = 0; i < 4; i += 1) {
    same.note({ x: 0 }, { x: 0 });
  }
  assert.equal(same.stuck(), false);
  same.note({ x: 0 }, { x: 0 });
  assert.equal(same.stuck(), true);

  const back = stuckWatch(describe);
  for (let i = 0; i < 4; i += 1) {
    back.note({ x: 0 }, { x: 1 });
    back.note({ x: 1 }, { x: 0 });
  }
  assert.equal(back.stuck(), false, "x=0 と x=1 に 4 回ずつ");
  back.note({ x: 0 }, { x: 1 });
  assert.equal(back.stuck(), true, "x=1 に 5 回目");
});

test("経緯: 手の結果を、変わった・変わらなかった・前と同じ状態に戻ったで書く", () => {
  const trail = trailKeeper(describe, { x: 0 });
  trail.done(1, "上げる", { x: 0 }, { x: 1 });
  trail.opened(2, "欄を開く");
  trail.done(3, "読み直す", { x: 1 }, { x: 1 });
  trail.done(4, "上げる", { x: 1 }, { x: 2 }, "書き添え");
  trail.done(5, "下げる", { x: 2 }, { x: 1 });
  trail.done(6, "下げる", { x: 1 }, { x: 0 });
  assert.deepEqual(
    trail.list().map((entry) => [entry.step, entry.result, entry.shown_on_screen ?? null]),
    [
      [1, "変わった", null],
      [2, "窓や欄を開いた（まだ何も変えていない）", null],
      [3, "何も変わらなかった", null],
      [4, "変わった", "書き添え"],
      [5, "1 手目のあとと同じ状態に戻った", null],
      [6, "始めの状態に戻った", null],
    ]
  );
  assert.deepEqual(historyFields(trail, 0), {});
  assert.deepEqual(
    historyFields(trail, 2).history.map((entry) => entry.step),
    [5, 6]
  );
  assert.equal(historyFields(trail, Infinity).history.length, 6);
});

test("経緯の手数: 付けないか値なしは全部、0 は渡さない、整数でなければ止める", () => {
  assert.equal(historyLength({}), Infinity);
  assert.equal(historyLength(parseArgs(["--history"])), Infinity);
  assert.equal(historyLength(parseArgs(["--history", "0"])), 0);
  assert.equal(historyLength(parseArgs(["--history", "3"])), 3);
  assert.throws(() => historyLength(parseArgs(["--history", "-1"])), /--history/);
  assert.throws(() => historyLength(parseArgs(["--history", "all"])), /--history/);
});

test("手数の欄: 開くだけの手は手数から外して添え、届かなかったときの書き方を分ける", () => {
  assert.equal(cellOf({ ...newStats(), steps: 5, selects: 2, reached: true }, 40), "3 手（ほかに、選ぶ・開くだけの手 2）");
  assert.equal(cellOf({ ...newStats(), steps: 7, stuck: true }, 40), "7 手で行き詰まり");
  assert.equal(cellOf({ ...newStats(), steps: 40 }, 40), "40 手で届かず");
});

test("オプション: 知らないもの、値の付け方、数、選び方の名前の誤りを見つける", () => {
  const extra = { view: "value", "split-crop": "flag" };
  assert.deepEqual(optionProblems(parseArgs(["--seed", "1", "--seeds", "6", "--drivers", "決まり,Jev", "--history", "--split-crop", "--view", "screen"]), extra), []);
  assert.deepEqual(optionProblems(parseArgs(["--seed", "0", "--history", "3", "--record", "a.json"]), extra), []);
  const problems = (argv) => optionProblems(parseArgs(argv), extra);
  assert.match(problems(["--split_crop"])[0], /--split_crop は知らないオプション/);
  assert.match(problems(["--seedss", "6"])[0], /--seedss は知らないオプション/);
  assert.match(problems(["--split-crop", "1"])[0], /--split-crop は付けるだけ/);
  assert.match(problems(["--view"])[0], /--view には値を付けます/);
  assert.match(problems(["--steps", "abc"])[0], /--steps は 1 以上の整数/);
  assert.match(problems(["--seeds", "0"])[0], /--seeds は 1 以上の整数/);
  assert.match(problems(["--seed", "1.5"])[0], /--seed は 0 以上の整数/);
  assert.match(problems(["--drivers", "決まり,jev"])[0], /知らない選び方: jev/);
  assert.match(optionProblems(parseArgs(["--view", "screen"]))[0], /--view は知らないオプション/, "比べのファイルが受け付けないものは止める");
});

test("画面に出た文: 日付・数・「」と（）の中を伏せて種類にまとめ、選び方ごとに数える", () => {
  assert.equal(
    seenKind("この実績で、A 畝1 試験菜（作付 2）が畝に入る日が 3/16（月） から 4/2（木） に変わります。"),
    "この実績で、A 畝n 試験菜が畝に入る日が n/n から n/n に変わります。"
  );
  assert.equal(seenKind("次の作付（試験菜）は、実績の日（3/16（月））から畝に入る"), "次の作付は、実績の日から畝に入る");
  assert.equal(seenKind("⚠ 作業は前の品目「試験菜」のままです"), "⚠ 作業は前の品目「…」のままです");
  assert.equal(seenKind("あ".repeat(130)), `${"あ".repeat(120)}…`);
  const tally = seenTally(["決まり", "Jev"]);
  assert.deepEqual(tally.lines(), ["画面に出た文: なし（どの手でも、書き添え・確かめ・断り・知らせは出なかった）"]);
  tally.add("決まり", ["作付 1 を消します", "", null]);
  tally.add("Jev", ["作付 2 を消します", "作業は前の品目「別の菜」のままです"], ["作業は前の品目「別の菜」のままです"]);
  tally.add("Jev", undefined);
  assert.deepEqual(tally.lines().slice(1), ["  1 / 1  作付 n を消します", "  0 / 1  作業は前の品目「…」のままです  ← Jev にも渡す"]);
});

test("付けたオプションを、付けた形のまま並べる", () => {
  assert.equal(optionsText(parseArgs(["--seed", "1", "--split-crop", "--history"])), "--seed 1 --split-crop --history");
  assert.equal(optionsText({}), "なし（どれも既定）");
});

// 数直線の見本で、runCompare を記録した答えで流す。候補は「上げる」「下げる」「欄を開く」（開くだけの手）「読み直す」と、
// 打った手があれば「元に戻す」。「下げる」を選ぶと、画面に出た文（notes）が 1 つ出る
function fakeSpec(states) {
  const candidates = (session) => {
    const list = [
      { action: { type: "inc" }, text: "上げる" },
      { action: { type: "dec" }, text: "下げる" },
      { action: { type: "open" }, text: "欄を開く" },
      { action: { type: "reload" }, text: "読み直す" },
    ];
    if (session.history.done.length) {
      list.push({ action: { type: "undo" }, text: "元に戻す" });
    }
    return list.map((item, i) => ({ ...item, key: `a${i + 1}` }));
  };
  return {
    host: {
      ready: () => null,
      open: async () => ({ close: async () => {} }),
      store: "作り物",
      random: () => ({ pick: (list) => list[0] }),
      isFinding: () => false,
    },
    task: "test",
    steps: 10,
    seed: () => ({ target: { x: 2 } }),
    begin: async () => ({ model: { x: 0 }, history: fakeHistory() }),
    describe,
    reached: (model, target) => model.x === target.x,
    toward,
    expect,
    score,
    candidates,
    // Jev に渡す状態を残す（notes と経緯を確かめる）
    jevState: async (page, session, target, { notes, history }) => {
      const state = { x: session.model.x, notes, history };
      states.push(state);
      return state;
    },
    act: async (page, session, chosen) => {
      const { action } = chosen;
      if (action.type === "open") {
        return { session, opened: true };
      }
      const { model, history } = session;
      if (action.type === "undo") {
        const done = history.done.slice(0, -1);
        return { session: { model: history.done.at(-1).before, history: fakeHistory(done) } };
      }
      const next = expect(model, action) ?? model;
      const done = action.type === "reload" ? history.done : [...history.done, { before: model, after: next }];
      return { session: { model: next, history: fakeHistory(done) }, ...(action.type === "dec" ? { shown: "下げました", notes: ["下げました"] } : {}) };
    },
    isPick: (action) => action.type === "open",
    strayKind: (model, action) => ({ dec: "下げる", reload: "読み直す", undo: "元に戻す" })[action.type] ?? action.type,
  };
}

// runCompare の出力を受け取る。process.exitCode も元に戻す
async function runQuietly(args, spec) {
  const lines = [];
  const original = console.log;
  const exitCode = process.exitCode;
  console.log = (...parts) => lines.push(parts.join(" "));
  try {
    await runCompare(args, spec);
    return { lines, exitCode: process.exitCode };
  } finally {
    console.log = original;
    process.exitCode = exitCode;
  }
}

function replayFile(choices) {
  const dir = mkdtempSync(join(tmpdir(), "compare-core-"));
  const file = join(dir, "answers.json");
  // 候補の文は、その時点の候補（打った手があれば「元に戻す」が足される）
  const saved = choices.map(({ choice, undo }) => ({
    options: { a1: "上げる", a2: "下げる", a3: "欄を開く", a4: "読み直す", ...(undo ? { a5: "元に戻す" } : {}) },
    answer: { choice, confidence: null, probabilities: { [choice]: 0.9 } },
  }));
  writeFileSync(file, JSON.stringify(saved));
  return { file, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("runCompare: 近づかない手のあとの元に戻すは近づく手、開くだけの手は手数から外し、画面の文は次の 1 手だけ渡す", async () => {
  // 下げる（離れる。文が出る）→ 欄を開く（開くだけ）→ 元に戻す（近づく）→ 上げる → 上げる（届く）
  const { file, cleanup } = replayFile([
    { choice: "a2" },
    { choice: "a3", undo: true },
    { choice: "a5", undo: true },
    { choice: "a1" },
    { choice: "a1", undo: true },
  ]);
  const states = [];
  try {
    const { lines, exitCode } = await runQuietly({ seed: "1", seeds: "1", drivers: "Jev", replay: file }, fakeSpec(states));
    assert.equal(exitCode, undefined, lines.join("\n"));
    assert.equal(lines[1], `付けたオプション: --seed 1 --seeds 1 --drivers Jev --replay ${file}`);
    const row = lines.find((line) => line.startsWith("種 1:"));
    assert.match(row, /^種 1: Jev 4 手（ほかに、選ぶ・開くだけの手 1）。/);
    assert.match(row, /Jev が近づく手を選んだのは 3\/4、決まりの手と同じは 2\/4/);
    assert.match(row, /近づかない手 1 回（下げる 1）/);
    // 画面に出た文は、結果の seen がなければ shown を数える
    assert.equal(lines.find((line) => line.includes("画面に出た文")), "\n画面に出た文（流した種すべて。種類ごとの回数を Jev の順に。日付・数・「」と（）の中は伏せた）:\n  1  下げました  ← Jev にも渡す");
    // 画面の文は、下げた次の問い（欄を開く手を選ぶとき）だけ。欄を開いたあとは渡さない
    assert.deepEqual(
      states.map((state) => state.notes),
      [[], ["下げました"], [], [], []]
    );
    // 経緯: 開くだけの手も手の番号に入り、元に戻すは始めの状態に戻る
    assert.deepEqual(
      states.at(-1).history.history.map((entry) => [entry.step, entry.action, entry.result]),
      [
        [1, "下げる", "変わった"],
        [2, "欄を開く", "窓や欄を開いた（まだ何も変えていない）"],
        [3, "元に戻す", "始めの状態に戻った"],
        [4, "上げる", "変わった"],
      ]
    );
  } finally {
    cleanup();
  }
});

test("runCompare: 同じ状態が続けば行き詰まりとして打ち切る", async () => {
  const { file, cleanup } = replayFile(Array.from({ length: 5 }, () => ({ choice: "a4" })));
  try {
    const { lines } = await runQuietly({ seeds: "1", drivers: "Jev", replay: file }, fakeSpec([]));
    assert.match(lines.find((line) => line.startsWith("種 1:")), /^種 1: Jev 5 手で行き詰まり。.*近づかない手 5 回（読み直す 5）/);
  } finally {
    cleanup();
  }
});

test("runCompare: 記録の候補が今の候補と違えば、道具の失敗として止める", async () => {
  const { file, cleanup } = replayFile([{ choice: "a1", undo: true }]);
  try {
    const { lines, exitCode } = await runQuietly({ seeds: "1", drivers: "Jev", replay: file }, fakeSpec([]));
    assert.equal(exitCode, 1);
    assert.match(lines.join("\n"), /テストの道具で失敗: .*記録の候補が、今の画面の候補と違います/);
  } finally {
    cleanup();
  }
});

test("runCompare: 記録した答えを使い切ったら、使い切ったと言って止める", async () => {
  const { file, cleanup } = replayFile([{ choice: "a1" }]);
  try {
    const { lines, exitCode } = await runQuietly({ seeds: "1", drivers: "Jev", replay: file }, fakeSpec([]));
    assert.equal(exitCode, 1);
    assert.match(lines.join("\n"), /テストの道具で失敗: .*記録した答えを使い切りました/);
  } finally {
    cleanup();
  }
});

test("runCompare: 決まりの手は Jev を呼ばずに目的まで進む", async () => {
  const { lines } = await runQuietly({ seeds: "2", drivers: "決まり" }, fakeSpec([]));
  assert.deepEqual(
    lines.filter((line) => line.startsWith("種 ")).slice(1),
    ["種 1: 決まり 2 手", "種 2: 決まり 2 手"]
  );
});
