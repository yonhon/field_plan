// tests/random/ の Jev の比べ（strip-compare.mjs、planting-compare.mjs、mixed-compare.mjs）が共通で使う部品。種ごとに 3 つの選び方で
// 解かせるループ（runCompare）と、Jev への問い、答えの記録・流し直し、「近づく手」の判定（元に戻す・やり直すは、見本の履歴に残した操作の
// 前・後の状態で見込む）、見直し候補の文、行き詰まりの判定、経緯、結果の出力。画面とアプリに固有の所（状態の読み取り、候補、操作と確かめ、
// Jev に見せる要約）は、比べのファイルが spec として渡す。ブラウザーと乱数と失敗の見分けは host（field_plan では compare-host.mjs）。
// field_plan の部品は読み込まない（ほかのリポジトリでも使える形にしておく）。
// テストのファイルではない（直接は流さない）。使い方は docs/development.md の「Jev に次の手を選ばせて比べる」
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { jevClient } from "./jev.mjs";

// どの候補の確率もこれより低いとき、「自信がない」として見直し候補に出す
export const UNSURE = 0.4;
// 状態が同じまま、この手数続いたら、または同じ状態に、この回数戻ったら、行き詰まりとして打ち切る
export const STUCK = 5;

export const sameAction = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const DRIVERS = ["決まり", "Jev", "でたらめ"];
// どの比べでも受け付けるオプション。value は値が要る、optional は値を省ける、flag は付けるだけ（値を付けない）
const COMMON_OPTIONS = { seed: "value", seeds: "value", steps: "value", drivers: "value", history: "optional", record: "value", replay: "value" };

// オプションを確かめ、誤りがあればその文の配列を返す（なければ空）。extra は比べのファイルごとのオプション（spec.options）。
// 知らないオプション（打ち間違い）を黙って捨てると、違う条件で流した結果を docs/jev-runs.md に残してしまうので止める（2026-12-11）
export function optionProblems(args, extra = {}) {
  const known = { ...COMMON_OPTIONS, ...extra };
  const problems = [];
  for (const [name, value] of Object.entries(args)) {
    const kind = known[name];
    if (!kind) {
      problems.push(`--${name} は知らないオプションです（使えるのは ${Object.keys(known).map((key) => `--${key}`).join(" ")}）`);
    } else if (kind === "value" && value === undefined) {
      problems.push(`--${name} には値を付けます`);
    } else if (kind === "flag" && value !== undefined) {
      problems.push(`--${name} は付けるだけで、値は付けません（「${value}」）`);
    }
  }
  const integer = (name, min) => {
    if (args[name] !== undefined && !(Number.isInteger(Number(args[name])) && Number(args[name]) >= min)) {
      problems.push(`--${name} は ${min} 以上の整数です（「${args[name]}」）`);
    }
  };
  integer("seed", 0);
  integer("seeds", 1);
  integer("steps", 1);
  if (args.drivers !== undefined) {
    const unknown = String(args.drivers).split(",").filter((driver) => !DRIVERS.includes(driver));
    if (unknown.length) {
      problems.push(`--drivers は ${DRIVERS.join("、")} をコンマでつなぎます（知らない選び方: ${unknown.join("、")}）`);
    }
  }
  return problems;
}

// 付けたオプションを、付けた形のまま並べる（結果の 1 行目の次に出す。docs/jev-runs.md の表の、比べと渡し方の欄を、ここから写せるようにする）
export const optionsText = (args) =>
  Object.entries(args)
    .map(([name, value]) => (value === undefined ? `--${name}` : `--${name} ${value}`))
    .join(" ") || "なし（どれも既定）";
const hashOf = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

// Jev に尋ねる部品。--replay では記録した答えを返し（Jev は呼ばない）、--record では答えを残す。記録には候補の文と、Jev に渡した状態の
// ハッシュを残し、流し直しでどちらかが違えば止める（画面の文字や要約の作りが変わったのに、古い答えのまま流れないように）。
// ハッシュのない古い記録では、候補の文だけを照らす
function jevAsker(args, task, { needed = true } = {}) {
  const replay = args.replay ? JSON.parse(readFileSync(args.replay, "utf8")) : null;
  const jev = replay || !needed ? null : jevClient();
  const recorded = [];
  return {
    replaying: Boolean(replay),
    async ask(state, options) {
      const stateHash = hashOf(state);
      if (replay) {
        const saved = replay.shift();
        if (!saved) {
          throw new Error("記録した答えを使い切りました（記録より多く尋ねた。記録のあとに、手の進み方か、流す種・選び方が変わった）");
        }
        if (JSON.stringify(saved.options) !== JSON.stringify(options)) {
          throw new Error("記録の候補が、今の画面の候補と違います（記録のあとに、画面か候補の作りが変わった）");
        }
        if (saved.state && saved.state !== stateHash) {
          throw new Error("記録の状態が、今 Jev に渡す状態と違います（記録のあとに、画面の文字か要約の作りが変わった）");
        }
        recorded.push(saved);
        return saved.answer;
      }
      const answer = await jev.choose(state, task, options);
      recorded.push({ options, state: stateHash, answer });
      return answer;
    },
    save() {
      if (args.record) {
        writeFileSync(args.record, JSON.stringify(recorded, null, 1));
      }
    },
    spentText() {
      if (!jev) {
        return null;
      }
      const spent = jev.spent();
      return `Jev: ${spent.calls} 回、入力 ${spent.inputTokens} トークン、${(spent.ms / 1000).toFixed(1)} 秒、$${spent.usd.toFixed(5)}`;
    },
  };
}

// 見本の上で、手を打ったあとの状態を見込む。元に戻す・やり直すは、見本の履歴（tools.mjs の undoModel）に残した、その操作の前・後の状態
// （history.check の extra に { models: { before, after } } を渡しておく）。読み直しは今と同じ。見込めない手は null
export function predict(model, action, history, expect) {
  if (action.type === "undo") {
    return history.peek().undo?.models?.before ?? null;
  }
  if (action.type === "redo") {
    return history.peek().redo?.models?.after ?? null;
  }
  if (action.type === "reload") {
    return model;
  }
  return expect(model, action);
}

// 決まりの手で目的に届くまでの手数（見込みの上で数える）。届かないか見込めなければ cap。name は、見込みで足した行に仮の ID を付ける
export function ruleSteps(model, target, { toward, expect, name, cap }) {
  let current = model;
  for (let steps = 0; steps < cap; steps += 1) {
    const action = toward(current, target);
    if (!action) {
      return steps;
    }
    const next = expect(current, action);
    if (!next) {
      return cap;
    }
    name(next, steps);
    current = next;
  }
  return cap;
}

// selects は、窓や欄を開くだけの手（spec.isPick）の数。手数からも上限からも外す
export const newStats = () => ({ steps: 0, selects: 0, judged: 0, reached: false, stuck: false, progress: 0, onRule: 0, massOnProgress: 0 });

// Jev の選んだ手を判定して stats に数える。近づく手は、見込みの状態の score（目的までの遠さ）が今より小さい手。
// 目的までの遠さは、決まりの手で届くまでの手数か、目的との違いの数（比べのファイルが決める）。決まりの手より遠回りの手は、筋が
// 通っていても近づく手にならない（docs/ui-brushup.md の「2. 迷った所を数える」）。ruleShape は、選んだ手を決まりの手と同じ形に
// そろえる（窓の中の手の印を外すなど。決まりの手と同じかを数えるときだけ使う）。
// 返すのは、近づく手を選んだか（progress）と、見直し候補に出すときの文（出さないときは null）
export function judgeChoice({ list, chosen, answer, rule, options, model, score, after, stats, ruleShape = (action) => action }) {
  const base = score(model);
  const good = new Set(
    list
      .filter((item) => {
        const next = after(item.action);
        return Boolean(next) && score(next) < base;
      })
      .map((item) => item.key)
  );
  const values = Object.values(answer.probabilities);
  const top = values.length ? Math.max(...values) : 0;
  const progress = good.has(chosen.key);
  stats.judged += 1;
  stats.progress += progress ? 1 : 0;
  stats.onRule += sameAction(ruleShape(chosen.action), rule) ? 1 : 0;
  stats.massOnProgress += [...good].reduce((sum, key) => sum + (answer.probabilities[key] ?? 0), 0);
  if (progress && top >= UNSURE) {
    return { progress, finding: null };
  }
  const best = Object.entries(answer.probabilities)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([key, p]) => `${p.toFixed(2)} ${options[key]}${good.has(key) ? "（近づく）" : ""}`);
  return { progress, finding: `${progress ? "どの手にも自信がない" : "近づかない手を選んだ"}\n      ${best.join("\n      ")}` };
}

// 行き詰まりの見張り。手を打つたびに note(前, 後) を呼ぶ
export function stuckWatch(describe) {
  let same = 0;
  const seen = new Map();
  return {
    stuck: () => same >= STUCK || Math.max(0, ...seen.values()) >= STUCK,
    note(before, after) {
      const key = describe(after);
      same = key === describe(before) ? same + 1 : 0;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    },
  };
}

// これまでの手と、その結果（古い順）。Jev は前の問いを覚えていない（docs/development.md の「Jev に次の手を選ばせて比べる」）ので、
// 人なら覚えている経緯を state に入れて渡すために使う（--history）。結果は、状態が変わったか、変わらなかったか、
// 前と同じ状態に戻ったか（「3 手目のあとと同じ状態に戻った」）。状態は describe の文字で見分ける。読み方の手がかりは足さない
export function trailKeeper(describe, start) {
  const entries = [];
  const firstSeen = new Map([[describe(start), 0]]);
  return {
    // 窓や欄を開くだけの手（DB は変わらない）
    opened(step, text) {
      entries.push({ step, action: text, result: "窓や欄を開いた（まだ何も変えていない）" });
    },
    done(step, text, before, after, shown = null) {
      const key = describe(after);
      let result;
      if (key === describe(before)) {
        result = "何も変わらなかった";
      } else if (firstSeen.has(key)) {
        const at = firstSeen.get(key);
        result = at === 0 ? "始めの状態に戻った" : `${at} 手目のあとと同じ状態に戻った`;
      } else {
        result = "変わった";
        firstSeen.set(key, step);
      }
      entries.push({ step, action: text, result, ...(shown ? { shown_on_screen: shown } : {}) });
    },
    list: () => entries,
  };
}

// 経緯として渡す手数（--history）。付けないか --history だけなら全部（Infinity）、--history N なら直近の N 手、--history 0 で渡さない
// （2026-12-10 から既定は全部。前は渡さなかった）
export function historyLength(args) {
  const n = args.history === undefined ? Infinity : Number(args.history);
  if (!(n === Infinity || (Number.isInteger(n) && n >= 0))) {
    throw new Error("--history には、渡す手数（0 以上の整数。0 で渡さない）を付けます。付けなければ全部を渡します");
  }
  return n;
}
const historyText = (n) => (n === Infinity ? "全部" : n === 0 ? "渡さない" : `直近の ${n} 手`);
// Jev に渡す state の、経緯の欄（渡さないときは空）。trail は trailKeeper
export function historyFields(trail, n) {
  if (!n) {
    return {};
  }
  return {
    history: trail.list().slice(-n),
    history_note: `history は、${n === Infinity ? "これまでに打った手" : `直近の ${n} 手まで`}と、その結果（古い順。step は何手目か）。shown_on_screen は、その手で画面に出た文。`,
  };
}

// 種ごとの行の、1 つの選び方の手数。窓や欄を開くだけの手（mixed-compare.mjs の --split-crop、--split-arrange の、品目を選ぶだけの手と
// 「並べ直す」を開くだけの手）は、決まりの手とそろえるために手数から外して添える
export function cellOf(stats, limit) {
  const selects = stats.selects ?? 0;
  const steps = `${stats.steps - selects} 手${selects ? `（ほかに、選ぶ・開くだけの手 ${selects}）` : ""}`;
  return stats.reached ? steps : stats.stuck ? `${steps}で行き詰まり` : `${limit} 手で届かず`;
}

const rateText = (j) =>
  `Jev が近づく手を選んだのは ${j.progress}/${j.judged}、決まりの手と同じは ${j.onRule}/${j.judged}、近づく手の確率の合計の平均 ${(j.massOnProgress / Math.max(j.judged, 1)).toFixed(2)}`;

// 最後の出力（見直し候補と費用）
function printReport(findings, asker) {
  if (findings.length) {
    console.log(`\n見直し候補（Jev が近づかない手を選んだ所、どの手の確率も ${UNSURE} 未満だった所）:\n  ${findings.join("\n  ")}`);
  }
  const spent = asker.spentText();
  if (spent) {
    console.log(`\n${spent}`);
  }
}

// 画面に出た文の種類。日付・数・「」の中・（）の中は替わるので、まとめて数えるために伏せる。長い文は頭だけ
export function seenKind(text) {
  let kind = String(text).replace(/\s+/g, " ").trim().replace(/「[^」]*」/g, "「…」");
  // （）は入れ子になる（「実績の日（3/16（月））」）ので、内側から外す
  for (let before = ""; before !== kind; ) {
    before = kind;
    kind = kind.replace(/（[^（）]*）/g, "");
  }
  kind = kind.replace(/\d+/g, "n");
  return kind.length > 120 ? `${kind.slice(0, 120)}…` : kind;
}

// 画面に出た文（書き添え、確かめ、断り、知らせ）を、種類ごと・選び方ごとに数える。passed は、そのうち Jev に渡す文（次の問いの
// notes か、経緯の shown_on_screen）で、その種類に「Jev にも渡す」の印を付ける。変えた文が比べの中で一度も出ないか、出ても
// Jev に渡していなければ、その変更の効き目はこの比べでは測れない（AGENTS.md の「Checks」。2026-12-11）
export function seenTally(drivers, kindOf = seenKind) {
  const counts = new Map();
  const passedKinds = new Set();
  return {
    add(driver, texts, passed = []) {
      for (const text of texts ?? []) {
        if (!text) {
          continue;
        }
        const kind = kindOf(text);
        const row = counts.get(kind) ?? Object.fromEntries(drivers.map((name) => [name, 0]));
        row[driver] += 1;
        counts.set(kind, row);
        // Jev に渡す文は、1 手の文をつないだものもある（実績の窓の書き添えなど）ので、含まれていれば渡したとみる
        if (passed.some((one) => one.includes(text))) {
          passedKinds.add(kind);
        }
      }
    },
    lines() {
      if (!counts.size) {
        return ["画面に出た文: なし（どの手でも、書き添え・確かめ・断り・知らせは出なかった）"];
      }
      const total = (row) => drivers.reduce((sum, name) => sum + row[name], 0);
      return [
        `画面に出た文（流した種すべて。種類ごとの回数を ${drivers.join(" / ")} の順に。日付・数・「」と（）の中は伏せた）:`,
        ...[...counts.entries()]
          .sort((a, b) => total(b[1]) - total(a[1]))
          .map(([kind, row]) => `  ${drivers.map((name) => row[name]).join(" / ")}  ${kind}${passedKinds.has(kind) ? "  ← Jev にも渡す" : ""}`),
      ];
    },
  };
}

const strayText = (strays) =>
  [...strays.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([kind, count]) => `${kind} ${count}`)
    .join("、");

// 種ごとに、決まりの手・Jev・でたらめで同じ目的を解かせて比べる。args は parseArgs の結果（--seed --seeds --steps --drivers --history
// --record --replay）。spec の中身:
//   host: { ready() → 流せないときの文か null, open() → page（close() を持つ）, store: 保存先の文, random(種) → { pick }, isFinding(誤り) }
//   task: Jev に頼む文。steps: 上限の既定。settings: 起動の 1 行目に足す文の配列。legend: 1 行目の終わりに足す読み方
//   seed(種) → { start, target, label }。start は begin に渡す最初の状態（なくてもよい）、label は結果の行の種の後ろに付ける文
//   begin(page, start, log) → session。session は { model, now, history（tools.mjs の undoModel の形）} と、比べのファイルが持つもの
//   describe(model)、reached(model, target)、toward(model, target)、expect(model, action)、score(model, target)（目的までの遠さ）
//   candidates(session, target) → [{ key, action, text }]
//   jevState(page, session, target, { recent, notes, history }) → Jev に渡す状態。recent は直前の 3 手の文、notes は画面に出た文、
//     history は経緯の欄（渡さないときは空のオブジェクト）
//   act(page, session, chosen, { log, stats }) → { session, text?, opened?, shown?, notes? }。手を打って確かめる。text は経緯と
//     直前の手に残す文（既定は chosen.text）、opened は窓や欄を開いただけ（DB は変わらない）、shown はその手で画面に出た文、
//     notes は次の問いで渡す画面の文（付けなければ空。前の手の文を残すときは、act が自分で返す。2026-12-11 までは、付けないと
//     前のままで、窓や欄を開くだけの手のあとも前の手の書き添えが渡り続けた）
//   act の結果の seen は、その手で画面に出た文すべて（Jev に渡すかどうかによらない。付けなければ shown だけ）。seenTally で数える。
//   任意: seenKind(text)（画面に出た文の種類。既定は seenKind）、options（{ 名前: "value" | "optional" | "flag" }。この比べのファイルだけのオプション）、ruleShape(action)（選んだ手を、
//     決まりの手と比べる形にする。judgeChoice）、isPick(action)（判定しない、開くだけの手）、ruleOutside（決まりの手が候補になければ、そのまま打つ）、stuck（false なら
//     行き詰まりで打ち切らない）、place(model, target, notes)（見直し候補の「今: …」の文）、stats()（足す数）、tally(stats, action)
//     （Jev の選んだ手を数える）、strayKind(model, action)（近づかない手の種類）、rowExtra(stats)（結果の行に足す文）
export async function runCompare(args, spec) {
  const { host } = spec;
  const problems = optionProblems(args, spec.options);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(2);
  }
  const first = Number(args.seed ?? 1);
  const seeds = Number(args.seeds ?? 3);
  const limit = Number(args.steps ?? spec.steps ?? 25);
  const drivers = args.drivers ? String(args.drivers).split(",") : DRIVERS;
  const historyN = historyLength(args);
  const asker = jevAsker(args, spec.task, { needed: drivers.includes("Jev") });
  const place = spec.place ?? ((model, target) => `今: ${spec.describe(model)}、目的: ${spec.describe(target)}`);

  const seen = seenTally(drivers, spec.seenKind);

  async function solve(page, driver, seedValue, start, target, findings) {
    const random = host.random(seedValue + 1000);
    const log = [];
    let session = await spec.begin(page, start, log);
    const stats = { ...newStats(), strays: new Map(), ...(spec.stats?.() ?? {}) };
    const watch = stuckWatch(spec.describe);
    const trail = trailKeeper(spec.describe, session.model); // これまでの手と結果（既定で Jev に渡す。--history で手数を決める）
    const recent = [];
    let notes = [];
    while (!spec.reached(session.model, target)) {
      if (stats.steps - stats.selects >= limit) {
        return stats;
      }
      if (spec.stuck !== false && watch.stuck()) {
        stats.stuck = true;
        return stats;
      }
      stats.steps += 1;
      const { model } = session;
      const list = spec.candidates(session, target);
      const rule = spec.toward(model, target);
      let chosen;
      if (driver === "決まり") {
        chosen = list.find((item) => sameAction(item.action, rule)) || (spec.ruleOutside ? { action: rule, text: "決まりの手" } : null);
      } else if (driver === "でたらめ") {
        chosen = random.pick(list);
      } else {
        const options = Object.fromEntries(list.map((item) => [item.key, item.text]));
        const state = await spec.jevState(page, session, target, { recent: recent.slice(-3), notes, history: historyFields(trail, historyN) });
        const answer = await asker.ask(state, options);
        chosen = list.find((item) => item.key === answer.choice);
        spec.tally?.(stats, chosen.action);
        // 窓や欄を開くだけの手は、それ自体では近づきも離れもしないので、判定せず、近づく手の割合にも見直し候補にも入れない
        if (!spec.isPick?.(chosen.action)) {
          // 近づく手は、目的までの遠さ（score）が減る手。元に戻す・やり直すは、見本の履歴に残した操作の前・後の状態で見込む
          const { progress, finding } = judgeChoice({
            list,
            chosen,
            answer,
            rule,
            options,
            model,
            score: (value) => spec.score(value, target),
            after: (action) => predict(model, action, session.history, spec.expect),
            stats,
            ruleShape: spec.ruleShape,
          });
          if (!progress && spec.strayKind) {
            const kind = spec.strayKind(model, chosen.action);
            stats.strays.set(kind, (stats.strays.get(kind) ?? 0) + 1);
          }
          if (finding) {
            findings.push(`種 ${seedValue} の ${stats.steps} 手目（${place(model, target, notes)}）: ${finding}`);
          }
        }
      }
      if (!chosen) {
        throw new Error(`候補にない手: ${JSON.stringify(rule)}`);
      }
      let result;
      try {
        result = await spec.act(page, session, chosen, { log, stats });
      } catch (error) {
        error.message = `${driver}、種 ${seedValue} の ${stats.steps} 手目（${chosen.text}）で: ${error.message}\n  直前の操作:\n  ${log.slice(-10).join("\n  ")}`;
        throw error;
      }
      const text = result.text ?? chosen.text;
      recent.push(text);
      seen.add(driver, result.seen ?? (result.shown ? [result.shown] : []), [...(result.notes ?? []), ...(result.shown ? [result.shown] : [])]);
      // 次の問いで渡す画面の文は、この手の結果が返したものだけ（窓や欄を開くだけの手でも同じ）
      notes = result.notes ?? [];
      if (result.opened) {
        trail.opened(stats.steps, text);
        stats.selects += 1;
        session = result.session;
        continue;
      }
      trail.done(stats.steps, text, model, result.session.model, result.shown ?? null);
      watch.note(model, result.session.model);
      session = result.session;
    }
    stats.reached = true;
    return stats;
  }

  const notReady = host.ready();
  if (notReady) {
    console.error(notReady);
    process.exit(2);
  }
  console.log(
    `種 ${first}〜${first + seeds - 1}、上限 ${limit} 手、${[host.store, ...(spec.settings ?? [])].join("、")}、経緯は ${historyText(historyN)}` +
      `${asker.replaying ? "、記録した Jev の答えで" : ""}${spec.legend ? `。${spec.legend}` : ""}`
  );
  console.log(`付けたオプション: ${optionsText(args)}`);
  const page = await host.open();
  const findings = [];
  const strays = new Map(); // 全部の種の、Jev の近づかない手の種類ごとの回数
  try {
    for (let seedValue = first; seedValue < first + seeds; seedValue += 1) {
      const { start, target, label = "" } = spec.seed(seedValue);
      const result = {};
      for (const driver of drivers) {
        result[driver] = await solve(page, driver, seedValue, start, target, findings);
      }
      const j = result.Jev;
      j?.strays.forEach((count, kind) => strays.set(kind, (strays.get(kind) ?? 0) + count));
      const strayCount = j ? [...j.strays.values()].reduce((sum, count) => sum + count, 0) : 0;
      console.log(
        `種 ${seedValue}${label}: ${drivers.map((driver) => `${driver} ${cellOf(result[driver], limit)}`).join("、")}` +
          (j ? `。${rateText(j)}${spec.rowExtra?.(j) ?? ""}${strayCount ? `。近づかない手 ${strayCount} 回（${strayText(j.strays)}）` : ""}` : "")
      );
    }
  } catch (error) {
    console.log(`\n${host.isFinding(error) ? "見つかった" : "テストの道具で失敗"}: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await page.close();
    asker.save();
  }
  if (strays.size) {
    const total = [...strays.values()].reduce((sum, count) => sum + count, 0);
    console.log(`\nJev の近づかない手の内訳（流した種すべて。窓や欄を開くだけの手は数えない）: 計 ${total} 回。${strayText(strays)}`);
  }
  console.log(`\n${seen.lines().join("\n")}`);
  printReport(findings, asker);
}
