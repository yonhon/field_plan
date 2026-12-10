// tests/random/ の Jev の比べ（strip-compare.mjs、planting-compare.mjs、mixed-compare.mjs）が共通で使う部品。Jev への問いと、答えの記録・
// 流し直し、「近づく手」の判定（元に戻す・やり直すは、見本の履歴に残した操作の前・後の状態で見込む）、見直し候補の文、行き詰まりの判定、結果の出力。
// テストのファイルではない（直接は流さない）。使い方は docs/development.md の「Jev に次の手を選ばせて比べる」
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { jevClient } from "./jev.mjs";

// どの候補の確率もこれより低いとき、「自信がない」として見直し候補に出す
export const UNSURE = 0.4;
// 状態が同じまま、この手数続いたら、または同じ状態に、この回数戻ったら、行き詰まりとして打ち切る
export const STUCK = 5;

export const sameAction = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hashOf = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

// Jev に尋ねる部品。--replay では記録した答えを返し（Jev は呼ばない）、--record では答えを残す。記録には候補の文と、Jev に渡した状態の
// ハッシュを残し、流し直しでどちらかが違えば止める（画面の文字や要約の作りが変わったのに、古い答えのまま流れないように）。
// ハッシュのない古い記録では、候補の文だけを照らす
export function jevAsker(args, task, { needed = true } = {}) {
  const replay = args.replay ? JSON.parse(readFileSync(args.replay, "utf8")) : null;
  const jev = replay || !needed ? null : jevClient();
  const recorded = [];
  return {
    replaying: Boolean(replay),
    async ask(state, options) {
      const stateHash = hashOf(state);
      if (replay) {
        const saved = replay.shift();
        if (!saved || JSON.stringify(saved.options) !== JSON.stringify(options)) {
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

export const newStats = () => ({ steps: 0, judged: 0, reached: false, stuck: false, progress: 0, onRule: 0, massOnProgress: 0 });

// Jev の選んだ手を判定して stats に数える。近づく手は、見込みの状態の score（目的までの遠さ）が今より小さい手。
// 返すのは、近づく手を選んだか（progress）と、見直し候補に出すときの文（出さないときは null）
export function judgeChoice({ list, chosen, answer, rule, options, model, score, after, stats }) {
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
  stats.onRule += sameAction(chosen.action, rule) ? 1 : 0;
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
// 人なら覚えている経緯を state に入れて渡すために使う（mixed-compare.mjs の --history）。結果は、状態が変わったか、変わらなかったか、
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
export const historyText = (n) => (n === Infinity ? "全部" : n === 0 ? "渡さない" : `直近の ${n} 手`);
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

// 種ごとの行の、1 つの選び方の手数。品目を選ぶだけの手と「並べ直す」を開くだけの手（mixed-compare.mjs の --split-crop、--split-arrange）は、
// 決まりの手とそろえるために手数から外して添える
export function cellOf(stats, limit) {
  const selects = stats.selects ?? 0;
  const steps = `${stats.steps - selects} 手${selects ? `（ほかに、選ぶ・開くだけの手 ${selects}）` : ""}`;
  return stats.reached ? steps : stats.stuck ? `${steps}で行き詰まり` : `${limit} 手で届かず`;
}

export const rateText = (j) =>
  `Jev が近づく手を選んだのは ${j.progress}/${j.judged}、決まりの手と同じは ${j.onRule}/${j.judged}、近づく手の確率の合計の平均 ${(j.massOnProgress / Math.max(j.judged, 1)).toFixed(2)}`;

// 最後の出力（見直し候補と費用）
export function printReport(findings, asker) {
  if (findings.length) {
    console.log(`\n見直し候補（Jev が近づかない手を選んだ所、どの手の確率も ${UNSURE} 未満だった所）:\n  ${findings.join("\n  ")}`);
  }
  const spent = asker.spentText();
  if (spent) {
    console.log(`\n${spent}`);
  }
}
