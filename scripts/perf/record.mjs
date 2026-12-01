// 速さの測定の結果の行を、docs/perf-runs.md の最初の表（測定の表）の最後の行の後ろに入れる。
// ファイルの末尾に足すと、後ろにある「実機の起動」の表に入ってしまう（2026-11-19〜24 の 6 行）。

const HEADER = "| 日付 | 版 | データ |";

// text: perf-runs.md の中身、rows: 足す行（"| ... |" の文字列）の配列。足したあとの中身を返す
export function insertPerfRows(text, rows) {
  const lines = text.split("\n");
  const head = lines.findIndex((line) => line.startsWith(HEADER));
  if (head < 0) throw new Error(`docs/perf-runs.md に測定の表（${HEADER}）が見つかりません`);
  let end = head;
  while (end + 1 < lines.length && lines[end + 1].startsWith("|")) end++;
  lines.splice(end + 1, 0, ...rows);
  return lines.join("\n");
}
