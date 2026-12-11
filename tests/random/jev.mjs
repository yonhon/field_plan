// Jev（TypeSafe）に、候補の中から 1 つを選ばせ、候補ごとの確率を受け取る小さな部品。tests/random/ の Jev の比べ（strip-compare.mjs、planting-compare.mjs、mixed-compare.mjs）が、compare-core.mjs の jevAsker を通して使う。
// npm の部品は使わず、fetch で https://api.typesafe.ai/v1/systemone を呼ぶ（jev-lint 0.10.0 の dist/jev.js と同じ形）。
// キーは環境変数 TYPESAFE_API_KEY から読む。キーを出力や記録に書かない。送るのは試しのデータの画面の要約だけにする（本物の DB の中身は送らない）。
// テストのファイルではない（直接は流さない）。使い方は docs/development.md の「操作を乱数で選んで流す」
const URL = "https://api.typesafe.ai/v1/systemone";
const MODEL = "jev-1.14.0";
const USD_PER_MTOK = 0.042; // 入力トークンの値段（jev-lint 0.10.0 の記載）。出力は数えない

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function jevClient(apiKey = process.env.TYPESAFE_API_KEY) {
  if (!apiKey) {
    throw new Error("環境変数 TYPESAFE_API_KEY がありません（docs/development.md の「操作を乱数で選んで流す」）");
  }
  // ms は、送り直しと、その前の待ちも含めた、1 つの問いに答えが返るまでの時間の合計
  const spent = { calls: 0, inputTokens: 0, ms: 0 };
  // state は画面の要約、task は問い、options は { キー: 候補の文 }。返すのは { choice, confidence, probabilities }
  async function choose(state, task, options) {
    const body = JSON.stringify({ model: MODEL, state, questions: { next: { type: "choice", instructions: { task }, criteria: options } } });
    const started = Date.now();
    for (let attempt = 0; ; attempt += 1) {
      let response;
      try {
        response = await fetch(URL, {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body,
          signal: AbortSignal.timeout(60000),
        });
      } catch (error) {
        if (attempt >= 3) {
          throw new Error(`Jev につながりませんでした: ${error.message}`);
        }
        await sleep(500 * 2 ** attempt);
        continue;
      }
      const text = await response.text();
      // 429（混んでいる）と 5xx は、少し待って送り直す。ほかの失敗（キーの誤りなど）は送り直さない
      if ((response.status === 429 || response.status >= 500) && attempt < 5) {
        await sleep(300 * 1.5 ** attempt);
        continue;
      }
      if (!response.ok) {
        throw new Error(`Jev が断りました: HTTP ${response.status} ${text.slice(0, 200)}`);
      }
      const parsed = JSON.parse(text);
      const answer = parsed.answers?.next;
      if (answer?.type !== "choice" || !(answer.choice in options)) {
        throw new Error(`Jev の答えの形が違います: ${text.slice(0, 200)}`);
      }
      spent.calls += 1;
      spent.inputTokens += parsed.usage?.input_tokens ?? 0;
      spent.ms += Date.now() - started;
      return { choice: answer.choice, confidence: answer.confidence ?? null, probabilities: answer.probabilities ?? {} };
    }
  }
  return {
    choose,
    spent: () => ({ ...spent, usd: (spent.inputTokens / 1_000_000) * USD_PER_MTOK }),
  };
}
