// Supabase Edge Function のエントリーポイント。
// 配備: main への push で .github/workflows/deploy_diary_mcp.yml が配備する（docs/diary-mcp.md）
// 接続先: https://<project-ref>.supabase.co/functions/v1/diary-mcp/<DIARY_MCP_TOKEN>
// SUPABASE_DB_URL、SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY は Edge Functions の実行環境に自動で設定される。
// diary スキーマは API に公開していないので、DB に直接つないで読む。
import postgres from "npm:postgres@3.4.5";
import { createDataSource } from "./data.js";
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
    return [...sections, ...messages];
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
