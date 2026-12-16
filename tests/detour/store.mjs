// detour-test で流す field_plan の試しの、データの置き場所。app.mjs と goals.mjs が使う。
// ふだんはブラウザーのローカルの保存（localStorage の field_plan_local）。環境変数 DETOUR_FIELD_PLAN_DB=local-supabase のときは、
// field_plan の手元の Supabase（field_plan で bun x supabase start。本番の DB ではない）を使い、表の出し入れは field_plan の
// 通しテストの部品（tests/e2e/db.mjs。DB のコンテナの psql）で行う。
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// field_plan のリポジトリの一番上
export const FIELD_PLAN = fileURLToPath(new URL("../..", import.meta.url));
export const DB = process.env.DETOUR_FIELD_PLAN_DB === "local-supabase";
if (process.env.DETOUR_FIELD_PLAN_DB && !DB) {
  throw new Error(`DETOUR_FIELD_PLAN_DB は local-supabase だけ（いまは ${process.env.DETOUR_FIELD_PLAN_DB}）`);
}
export const LOCAL_KEY = "field_plan_local";

export const db = DB ? await import("../e2e/db.mjs") : null;

// 手元の Supabase の URL と公開キー。field_plan のフォルダーの設定で CLI に尋ねる（tests/e2e/db.mjs の localSupabase は、
// 今いるフォルダーで尋ねるので、ほかのフォルダーから流すと見つからない）
let settings = null;
export function localSupabase() {
  if (!settings) {
    const result = spawnSync("bun", ["x", "supabase", "status", "-o", "json", "--workdir", FIELD_PLAN], { encoding: "utf8" });
    const status = JSON.parse(result.stdout || "{}");
    if (!status.API_URL || !status.ANON_KEY) {
      throw new Error(`field_plan の手元の Supabase が動いていません（field_plan で bun x supabase start）。${result.stderr || ""}`);
    }
    settings = { url: status.API_URL, anonKey: status.ANON_KEY };
  }
  return settings;
}

// いまのデータ（ローカルの保存と同じ形）
export const read = async (page) => (DB ? db.saved() : page.evaluate((key) => JSON.parse(localStorage.getItem(key)) ?? {}, LOCAL_KEY));
