// 速さの測定の結果が、docs/perf-runs.md の測定の表に入り、後ろの「実機の起動」の表に入らないことのテスト。実行: node --test "tests/*.test.mjs"
import { test } from "./test-api.mjs";
import assert from "node:assert/strict";
import { insertPerfRows } from "../scripts/perf/record.mjs";

const DOC = [
  "# 速さの測定の記録",
  "",
  "| 日付 | 版 | データ | 起動 |",
  "|---|---|---|---|",
  "| 2026-11-15 | a | いまの量 | 1 |",
  "",
  "## 実機の起動",
  "",
  "| 日付 | 版 | 回線 |",
  "|---|---|---|",
  "| 2026-11-16 | b | 携帯 |",
  "",
].join("\n");

test("測定の行は、最初の表の最後の行の後ろに入る", () => {
  const out = insertPerfRows(DOC, ["| 2026-12-01 | c | いまの量 | 2 |", "| 2026-12-01 | c | 1 年後の量 | 3 |"]).split("\n");
  assert.deepEqual(out.slice(4, 8), [
    "| 2026-11-15 | a | いまの量 | 1 |",
    "| 2026-12-01 | c | いまの量 | 2 |",
    "| 2026-12-01 | c | 1 年後の量 | 3 |",
    "",
  ]);
  assert.equal(out.at(-2), "| 2026-11-16 | b | 携帯 |");
});

test("測定の表がなければ止める", () => {
  assert.throws(() => insertPerfRows("# 空\n", ["| x |"]), /測定の表/);
});
