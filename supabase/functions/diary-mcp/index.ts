// Supabase Edge Function のエントリーポイント。
// 配備: main への push で .github/workflows/deploy_diary_mcp.yml が配備する（docs/diary-mcp.md）
// 接続先: https://<project-ref>.supabase.co/functions/v1/diary-mcp/<DIARY_MCP_TOKEN>
// SUPABASE_DB_URL、SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY は Edge Functions の実行環境に自動で設定される。
// diary スキーマは API に公開していないので、DB に直接つないで読む。
import postgres from "npm:postgres@3.4.5";
import { createDataSource, withTargets } from "./data.js";
import { createMcpHandler } from "./mcp.js";
import { createPhotoStore } from "./photos.js";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL") ?? "", { max: 1, prepare: false });

// 日記の節と LINE のメッセージを、同じ形の「記録」にそろえて読む
const data = createDataSource({
  query: async () => {
    const sections = await sql`
      select id, '日記' as source, to_char(entry_date, 'YYYY-MM-DD') as date, to_char(entry_date, 'YYYY-MM-DD') as target_date,
             '' as time, '' as sender, '' as group_name, day_title, path, crops, work, labels, tag_source, body, images,
             (select coalesce(jsonb_object_agg(p.name, jsonb_build_object(
                       'taken_at', to_char(p.taken_at, 'YYYY-MM-DD HH24:MI:SS'), 'original_name', p.original_name, 'tags', p.tags)), '{}')
                from diary.photos p
               where 'images/' || p.name = any(s.images)) as photo_meta
      from diary.sections s`;
    const messages = await sql`
      select id, 'LINE' as source, to_char(posted_date, 'YYYY-MM-DD') as date, to_char(target_date, 'YYYY-MM-DD') as target_date,
             posted_time as time, sender, group_name, '' as day_title, '{}'::text[] as path, crops, work,
             '{}'::jsonb as labels, null as tag_source, body, '{}'::text[] as images,
             '{}'::jsonb as photo_meta
      from diary.messages`;
    // 日記の対象の、今の名前と圃場（作付は「区画 畝 品目」。field_plan の画面と同じ形）
    const places = await sql`
      select p.id::text as id, 'planting' as kind, f.name as field, b.id::text as block_id,
             trim(b.name || ' 畝' || bd.seq || ' ' || coalesce(p.crop_name, '')) as name
      from field.plantings p
      join field.beds bd on bd.id = p.bed_id
      join field.blocks b on b.id = bd.block_id
      join field.plans pl on pl.id = p.plan_id
      join field.fields f on f.id = pl.field_id
      union all
      select b.id::text, 'block', f.name, b.id::text, b.name
      from field.blocks b
      join field.plans pl on pl.id = b.plan_id
      join field.fields f on f.id = pl.field_id`;
    // deno-lint-ignore no-explicit-any
    const byId = new Map(places.map((row: any) => [row.id, { kind: row.kind, field: row.field, name: row.name, block_id: row.block_id }]));
    return [...withTargets(sections, byId), ...messages];
  },
});

// 呼び出しの記録。応答を返した後も書き込みを続けられるよう EdgeRuntime.waitUntil を使う
// deno-lint-ignore no-explicit-any
const edgeRuntime = (globalThis as any).EdgeRuntime;
// deno-lint-ignore no-explicit-any
const logAccess = (e: any) => {
  const write = sql`insert into diary.access_log (method, status, authorized, rpc_method, tool, accept, user_agent)
                    values (${e.method}, ${e.status}, ${e.authorized}, ${e.rpc_method}, ${e.tool}, ${e.accept}, ${e.user_agent})`
    .catch((err: unknown) => console.error("access_log", err));
  if (edgeRuntime?.waitUntil) edgeRuntime.waitUntil(write);
};

const handle = createMcpHandler({
  getRecords: () => data.getRecords(),
  token: Deno.env.get("DIARY_MCP_TOKEN") ?? "",
  // 写真の置き場は非公開なので、実行環境に自動で設定される service_role キーで読む
  photos: createPhotoStore({
    supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
    serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  }),
  logAccess,
});

Deno.serve(handle);
