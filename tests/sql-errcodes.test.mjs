// DB の関数が、PostgREST が呼び直し続けるエラーの番号（40001、40P01）を返していないかを確かめる（AGENTS.md）
import { test } from "./test-api.mjs";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

test("SQL の関数は、エラーの番号に 40001 と 40P01 を使わない", () => {
  const found = readdirSync(new URL("../sql/", import.meta.url))
    .filter((name) => name.endsWith(".sql"))
    .flatMap((name) =>
      readFileSync(new URL(`../sql/${name}`, import.meta.url), "utf8")
        .split("\n")
        .map((line, i) => [`${name}:${i + 1}`, line])
        .filter(([, line]) => /errcode\s*=\s*'(40001|40P01)'|serialization_failure|deadlock_detected/i.test(line) && !line.trim().startsWith("--"))
    )
    .map(([where]) => where);
  assert.deepEqual(found, []);
});
