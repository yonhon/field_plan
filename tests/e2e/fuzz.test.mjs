// detour-test の fuzz（目的なしに、でたらめな手を押し続けて壊れを探す。Jev は呼ばない）を、20 秒ほど、普段の通しテストとして流す。
// 実行: node --test "tests/e2e/*.test.mjs"。部品は tests/detour/（docs/development.md の「detour-test で流す」）。
// 種は決めずに、流すたびに選ぶ（毎回違う並びを通り、少し前の直しで入った不具合に当たる見込みを上げる）。種と、同じ種で流し直す
// コマンドを出す。落ちたら、同じ種で流し直す。また落ちれば不具合、落ちなければ時期の揺れとして docs/e2e-runs.md に残す。
// 2026-12 までは、操作を乱数で選ぶテスト（工程の計画と実績を混ぜる版と、畝の図の版を決まった種で）を流していた
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome } from "./browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DETOUR = join(ROOT, "tests", "detour", "node_modules", "detour-test", "detour.mjs");
const options = {
  skip: !findChrome() ? "Chrome が見つかりません" : !existsSync(DETOUR) ? "detour-test が入っていません（npm install --prefix tests/detour）" : false,
};
// 速い区切り（例外・5xx などだけを見る）と、画面が落ち着くのを待つ区切り（読み直し・元に戻す・キャンセルの確かめも）を少しずつ。
// 縮めるのは、落ちたときに手で流し直すときだけ（--shrink を付ける）
const ARGS = ["fuzz", "--app", "tests/detour/app.mjs", "--minutes", "0.1", "--settled-minutes", "0.2", "--shrink", "0"];

test("でたらめな手を押し続けても壊れない（detour-test の fuzz、20 秒ほど。種は流すたびに選ぶ）", options, () => {
  const seed = 1 + Math.floor(Math.random() * 1e6);
  const again = `node tests/detour/node_modules/detour-test/detour.mjs ${ARGS.join(" ")} --seed ${seed}`;
  console.log(`種 ${seed}。同じ種で流し直す: ${again}（縮めるなら --shrink 20）`);
  // 本物の DB にはつながない（tests/detour/app.mjs はローカルの保存で開く。手元の Supabase は DETOUR_FIELD_PLAN_DB のときだけ）
  const env = { ...process.env };
  delete env.DETOUR_FIELD_PLAN_DB;
  const result = spawnSync(process.execPath, [DETOUR, ...ARGS, "--seed", String(seed)], { cwd: ROOT, encoding: "utf8", env, timeout: 90000 });
  const output = `${result.stdout || ""}${result.stderr || ""}`;
  assert.equal(result.status, 0, `fuzz の種 ${seed} で壊れが出た。流し直す: ${again}\n${output.split("\n").slice(-40).join("\n")}`);
});
