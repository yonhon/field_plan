// 本物の DB で通しテストを流すときの、手元の Supabase とのやりとり（docs/development.md の「本物の DB で通しテストを流す」）。
// 環境変数 FIELD_PLAN_E2E_DB=local-supabase のときだけ使う。手元の Supabase は supabase/config.toml の設定で、
// bun x supabase start で立てておく。本番の DB にはつながない。
// 表の中身の出し入れは、DB のコンテナの psql で、持ち主の権限で行う（本番と同じく、service_role は field の表を使えない）。
// 依存を増やさないため、Node の標準の部品だけで書く
import { spawnSync } from "node:child_process";

export const DB_MODE = process.env.FIELD_PLAN_E2E_DB === "local-supabase";

const CONTAINER = "supabase_db_field_plan";
export const USER = { email: "e2e@example.test", password: "e2e-password" };

// ローカルの保存のキーと、DB の表。並びは入れる順（親が先）。消すときは逆の順
const TABLES = [
  ["workTypes", "work_types"],
  ["fertilizers", "fertilizers"],
  ["crops", "crops"],
  ["fields", "fields"],
  ["plans", "plans"],
  ["backdrops", "backdrops"],
  ["zones", "zones"],
  ["blocks", "blocks"],
  ["beds", "beds"],
  ["plantings", "plantings"],
  ["works", "works"],
  ["planting_forecasts", "planting_forecasts"],
  ["workLogs", "work_logs"],
  ["workSessions", "work_sessions"],
  ["changes", "changes"],
  ["notes", "dev_notes"],
];
// 主キーが id でない表の主キー（読むときの並び）
const KEY = { work_types: "code", dev_notes: "day" };
// 中身を入れ替えない表。持ち主、版の決まり、作業の種類（field.sql が入れる。テストのあとに元へ戻す）
const KEPT = ["owners", "app_compat", "work_types"];

function psql(sql) {
  const result = spawnSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-qAt"], {
    // 知らせ（truncate が子の表にも及ぶ、など）は出さない。誤りだけを返す
    input: `set client_min_messages = warning;\n${sql}`,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`手元の Supabase の DB で失敗しました（bun x supabase start で立てましたか）:\n${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

// SQL の文字の中に置く。$e2e$ で囲む（中身に $e2e$ は出ない）
const literal = (value) => `$e2e$${typeof value === "string" ? value : JSON.stringify(value)}$e2e$`;

let settings = null;
// 手元の Supabase の URL と公開キー。CLI に尋ねる（固定の値を書き写さない）
export function localSupabase() {
  if (!settings) {
    const result = spawnSync("bun", ["x", "supabase", "status", "-o", "json"], { encoding: "utf8", shell: process.platform === "win32" });
    const status = JSON.parse(result.stdout || "{}");
    if (!status.API_URL || !status.ANON_KEY) {
      throw new Error(`手元の Supabase が動いていません（bun x supabase start）。${result.stderr || ""}`);
    }
    settings = { url: status.API_URL, anonKey: status.ANON_KEY };
  }
  return settings;
}

let columns = null;
function tableColumns() {
  if (!columns) {
    const rows = JSON.parse(
      psql(`select json_object_agg(table_name, cols) from (
        select table_name, json_agg(column_name order by ordinal_position) cols
        from information_schema.columns where table_schema = 'field' and is_generated = 'NEVER' group by table_name) c;`)
    );
    columns = new Map(Object.entries(rows).map(([table, cols]) => [table, new Set(cols)]));
  }
  return columns;
}

// 試しのユーザーを作り、持ち主にする。作業の種類の元の中身を控える。何度呼んでもよい
export function prepare() {
  psql(`
    create schema if not exists e2e;
    create table if not exists e2e.work_types as select * from field.work_types;
    do $$ begin
      if not exists (select 1 from auth.users where email = ${literal(USER.email)}) then
        insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
          raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change_token_new, email_change)
        values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', ${literal(USER.email)},
          extensions.crypt(${literal(USER.password)}, extensions.gen_salt('bf')), now(), now(), now(),
          '{"provider":"email","providers":["email"]}', '{}', '', '', '', '');
        insert into auth.identities (id, user_id, provider_id, identity_data, provider, created_at, updated_at)
        select gen_random_uuid(), id, id::text, json_build_object('sub', id::text, 'email', email), 'email', now(), now()
        from auth.users where email = ${literal(USER.email)};
      end if;
    end $$;
    insert into field.owners select id from auth.users where email = ${literal(USER.email)} on conflict do nothing;
  `);
}

// 行の列のうち、表にある列だけを入れる（ローカルの保存だけの値は捨てる）。ない列は DB の既定値になる
function insertRows(table, rows) {
  const known = tableColumns().get(table);
  return rows
    .map((row) => {
      const keys = Object.keys(row).filter((key) => known.has(key));
      const list = keys.map((key) => `"${key}"`).join(", ");
      // 使用基準の id は DB が振る列（generated always）。テストの値をそのまま入れる
      return `insert into field.${table} (${list}) overriding system value select ${list} from jsonb_populate_record(null::field.${table}, ${literal(row)}::jsonb);`;
    })
    .join("\n");
}

// DB の field と diary の表を空にし（持ち主、版の決まり、作業の種類は残す）、data（ローカルの保存と同じ形）を入れる
export function seed(data) {
  const known = new Set([...TABLES.map(([key]) => key), "audit", "famic"]);
  const unknown = Object.keys(data).filter((key) => !known.has(key) && data[key] != null);
  if (unknown.length) {
    throw new Error(`本物の DB の通しテストでは、まだ入れられない値があります: ${unknown.join(", ")}（tests/e2e/db.mjs の TABLES）`);
  }
  const fields = (data.fields || []).map(({ active_plan_id, ...field }) => field);
  const parts = [
    `do $$ declare t text; begin
      for t in select format('%I.%I', schemaname, tablename) from pg_tables
        where schemaname in ('field', 'diary') and tablename <> all (${literal(`{${KEPT.join(",")}}`)}::text[]) loop
        execute 'truncate ' || t || ' restart identity cascade';
      end loop;
    end $$;`,
    "delete from field.work_types; insert into field.work_types select * from e2e.work_types;",
  ];
  for (const [key, table] of TABLES) {
    if (key === "workTypes") {
      // 作業の種類は、元の中身に足すか置き換える
      parts.push(
        ...(data.workTypes || []).map(
          (row) => `${insertRows(table, [row]).slice(0, -1)} on conflict (code) do update set ${Object.keys(row)
            .filter((col) => col !== "code" && tableColumns().get(table).has(col))
            .map((col) => `"${col}" = excluded."${col}"`)
            .join(", ") || "code = excluded.code"};`
        )
      );
    } else if (key === "fields") {
      parts.push(insertRows(table, fields));
    } else if (key === "workLogs") {
      const logs = data.workLogs || [];
      parts.push(insertRows("work_logs", logs.map(({ targets, inputs, ...log }) => log)));
      // 対象と資材に log_id がなければ、入れ物の実績の ID を付ける（ローカルの保存は入れ子なので、省いたテストがある）
      const children = (log, key) => (log[key] || []).map((row) => ({ log_id: log.id, ...row }));
      parts.push(insertRows("work_log_targets", logs.flatMap((log) => children(log, "targets"))));
      parts.push(insertRows("work_log_inputs", logs.flatMap((log) => children(log, "inputs"))));
    } else {
      parts.push(insertRows(table, data[key] || []));
    }
    if (key === "plans") {
      // 圃場と実際に使うプランは、互いを指すので、プランを入れてから圃場に付ける
      parts.push(
        ...(data.fields || [])
          .filter((field) => field.active_plan_id)
          .map((field) => `update field.fields set active_plan_id = ${literal(field.active_plan_id)} where id = ${literal(field.id)};`)
      );
    }
  }
  // 農薬の使用基準（ローカルの保存では famic: { products, uses, rac }）。RAC の出どころは、手で足した扱いにする
  const { products = [], uses = [], rac = [] } = data.famic || {};
  parts.push(insertRows("famic_products", products));
  parts.push(insertRows("famic_uses", uses));
  parts.push(insertRows("rac_codes", rac.map((row) => ({ source: "manual", ...row }))));
  psql(`begin;\n${parts.join("\n")}\ncommit;`);
}

// DB の中身を、ローカルの保存と同じ形で返す（実績は、対象と資材を中に入れる）。
// 行は主キーの順に並べる（Postgres は行を直すと中の並びが変わる。テストの ID は名前の順になり、画面が作った行はその後ろ）
export function saved() {
  const rows = (table) => `coalesce((select json_agg(t order by t.${KEY[table] || "id"}) from field.${table} t), '[]'::json)`;
  const tables = TABLES.map(([key, table]) => `'${key}', ${rows(table)}`).join(", ");
  const data = JSON.parse(
    psql(`select json_build_object(${tables},
      'workLogTargets', ${rows("work_log_targets")},
      'workLogInputs', ${rows("work_log_inputs")});`)
  );
  const { workLogTargets, workLogInputs, ...rest } = data;
  rest.workLogs = rest.workLogs.map((log) => ({
    ...log,
    targets: workLogTargets.filter((target) => target.log_id === log.id),
    inputs: workLogInputs.filter((input) => input.log_id === log.id).sort((a, b) => a.seq - b.seq),
  }));
  return rest;
}

// ほかの端末が行を足したように、DB に直接入れる。table は field の表、rows はローカルの保存と同じ形
export function insertInDb(table, rows) {
  psql(insertRows(table, rows));
}

// ほかの端末の変更のように、DB を直接変える（持ち主の権限。変更の記録のトリガーは動く）。
// 「ほかの画面や端末で変わった」ときの動きを試すテストで使う
export function changeInDb(sql) {
  psql(sql);
}
