// 操作を乱数で選ぶテスト（tests/random/）のうち 2 本を、決まった種で普段の通しテストとして流す。実行: node --test "tests/e2e/*.test.mjs"
// 工程の計画と実績を混ぜる版（mixed-goal.mjs）は、作付の削除・作り直し・並べ直し、防除、計画につなぐ収穫、元に戻すを通る種 10。
// 畝の図の版（strip-goal.mjs）は種 1。どちらも 10 秒ほど。ほかの版と、種を替えて流すのは手で行う（docs/development.md の「操作を乱数で選んで流す」）。
// 落ちたら、出力の「同じ並びで流す」のコマンドに --shrink を付けて流すと、短い並びに縮めて出す
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome } from "./browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const options = { skip: findChrome() ? false : "Chrome が見つかりません" };

// 別のプロセスで流す（どの版も自分でブラウザーを開き、終わったら閉じる）。本物の DB で流すかは、環境変数をそのまま渡して決める
function runner(file, seed) {
  const result = spawnSync(process.execPath, [join(ROOT, "tests", "random", file), "--seed", String(seed)], { cwd: ROOT, encoding: "utf8", env: process.env, timeout: 90000 });
  const output = `${result.stdout || ""}${result.stderr || ""}`;
  assert.equal(result.status, 0, `${file} --seed ${seed} が落ちた\n${output.split("\n").slice(-30).join("\n")}`);
  return output;
}

test("乱数の操作: 工程の計画と実績を混ぜて、目的の作付と記録に届く（mixed-goal.mjs、種 10）", options, () => {
  assert.match(runner("mixed-goal.mjs", 10), /目的 4 つに届きました/);
});

test("乱数の操作: 畝の図で、目的の配置に届く（strip-goal.mjs、種 1）", options, () => {
  assert.match(runner("strip-goal.mjs", 1), /目的 5 つに届きました/);
});
