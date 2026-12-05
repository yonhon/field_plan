// Supabase の Advisors の結果（JSON）から field の分と、Auth などプロジェクト全体の指摘だけを取り出し、今あってよい指摘を除いて出す（docs/development.md の「Supabase の Advisors」）。
// 使い方: bun x supabase db advisors --remote=<ref> --level info --output-format json | node scripts/advisors.mjs
// DB はほかのプロジェクトと共有しているので、ほかのスキーマ（public、diary など）の指摘は数だけ出す。
import { readFileSync } from "node:fs";

// 方針を置かない表。sql/field.sql の最後の確かめで、方針がなくてよいとしている 4 つ
const NO_POLICY_TABLES = ["owners", "importers", "mcp_access_log", "audit_log"];

// authenticated が呼べる security definer の関数。どれも最初に field.is_owner() か field.is_importer() を確かめる
// （is_owner と is_importer は、呼んだ本人がそうかを返すだけで、方針から呼ぶので authenticated が呼べる必要がある）。
// 関数を足して、ここにないものが出たら、確かめを入れたかを見てから足す
const GUARDED_FUNCTIONS = [
  "audit_last", "famic_begin", "famic_finish", "is_importer", "is_owner", "market_items", "market_series",
  "rac_replace", "rac_unmatched", "undo_op", "weather_stations",
  "diary_add_photo", "diary_calendar", "diary_drafts", "diary_drop_draft", "diary_drop_photos", "diary_first_date", "diary_get_days", "diary_photo_names", "diary_put_draft", "diary_save_day",
  "diary_search", "diary_tag_names", "diary_tag_sections", "diary_target_sections", "diary_target_works",
];

// 持ち主と取り込み係の両方に方針を置いている表（取り込み係は外から取り込む値だけを書く）。表が小さいので、重なっていてよい
const IMPORTER_TABLES = ["famic_imports", "news", "rac_imports", "weather_daily"];

// 今あってよい指摘か。理由を返す
function expected(item) {
  const name = item.metadata?.name;
  if (item.name === "rls_enabled_no_policy" && NO_POLICY_TABLES.includes(name)) return "方針を置かない表";
  if (item.name === "authenticated_security_definer_function_executable" && GUARDED_FUNCTIONS.includes(name)) return "中で持ち主・取り込み係かを確かめる関数";
  if (item.name === "multiple_permissive_policies" && IMPORTER_TABLES.includes(name)) return "持ち主と取り込み係の方針が重なる表";
  if (item.name === "unused_index") return "使われていない索引（行が少ないうちは意味がない）";
  return null;
}

function summarize(results) {
  const others = {};
  const known = {};
  const fresh = [];
  for (const item of results) {
    const schema = item.metadata?.schema;
    if (schema && schema !== "field") {
      others[schema] = (others[schema] || 0) + 1;
      continue;
    }
    const reason = expected(item);
    if (reason) known[reason] = (known[reason] || 0) + 1;
    else fresh.push(item);
  }
  return { others, known, fresh };
}

const { results = [] } = JSON.parse(readFileSync(0, "utf8"));
const { others, known, fresh } = summarize(results);
console.log(`ほかのスキーマ（読まない）: ${Object.entries(others).map(([s, n]) => `${s} ${n}`).join("、") || "なし"}`);
console.log("今あってよい指摘:");
for (const [reason, n] of Object.entries(known)) console.log(`  ${reason}: ${n}`);
console.log(`読む指摘: ${fresh.length}`);
for (const item of fresh) console.log(`  ${item.level} ${item.name}: ${item.detail.replace(/\\`/g, "`")}`);
