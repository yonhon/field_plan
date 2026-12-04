-- 取り込みの workflow（気象 weather.yml、ニュース news.yml、農薬の登録情報 famic.yml）を、
-- Supabase の pg_cron から GitHub の API で起動する。
-- GitHub の定時起動（schedule）は数時間遅れたり、起動されなかったりする（2026-11-30 から、ニュースが 1 日 1 回に減った）。
-- 手動実行と同じ経路（workflow_dispatch）なら、ほぼ時刻どおりに始まる。各 workflow の定時起動は 30 分後の保険として残す。
-- どれも 2 回動いても害がない（ニュースは同じ記事を足さない、気象は同じ日の値を書き直す、農薬は ZIP が同じなら取り込まない）。
--
-- field.sql とは分ける。field.sql は空の DB で最後まで流れるようにしてあるが、これは本番の Vault の token と pg_net が要るため。
-- 流す前に、GitHub の token を Vault に入れる（docs/development.md の「取り込みを Supabase から起動する」）。
-- token は、このファイルにもリポジトリのどこにも書かない。
-- 何度流してもよい（同じ名前のジョブは置き換わる）。

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- pg_cron の時刻は UTC。18:17 UTC = 日本時間 3:17
select cron.schedule(
  'field-weather-dispatch',
  '17 18 * * *',
  $job$
  select net.http_post(
    url := 'https://api.github.com/repos/yonhon/field_plan/actions/workflows/weather.yml/dispatches',
    headers := jsonb_build_object(
      'Accept', 'application/vnd.github+json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'github_field_plan_dispatch_token'
      ),
      'X-GitHub-Api-Version', '2022-11-28',
      'Content-Type', 'application/json'
    ),
    body := '{"ref": "main"}'::jsonb,
    timeout_milliseconds := 10000
  );
  $job$
);

-- 22:07 と 7:07 UTC = 日本時間 7:07 と 16:07
select cron.schedule(
  'field-news-dispatch',
  '7 22,7 * * *',
  $job$
  select net.http_post(
    url := 'https://api.github.com/repos/yonhon/field_plan/actions/workflows/news.yml/dispatches',
    headers := jsonb_build_object(
      'Accept', 'application/vnd.github+json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'github_field_plan_dispatch_token'
      ),
      'X-GitHub-Api-Version', '2022-11-28',
      'Content-Type', 'application/json'
    ),
    body := '{"ref": "main"}'::jsonb,
    timeout_milliseconds := 10000
  );
  $job$
);

-- 日曜 20:41 UTC = 日本時間の月曜 5:41
select cron.schedule(
  'field-famic-dispatch',
  '41 20 * * 0',
  $job$
  select net.http_post(
    url := 'https://api.github.com/repos/yonhon/field_plan/actions/workflows/famic.yml/dispatches',
    headers := jsonb_build_object(
      'Accept', 'application/vnd.github+json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'github_field_plan_dispatch_token'
      ),
      'X-GitHub-Api-Version', '2022-11-28',
      'Content-Type', 'application/json'
    ),
    body := '{"ref": "main"}'::jsonb,
    timeout_milliseconds := 10000
  );
  $job$
);

-- 確かめ方
--   入っているジョブ:   select jobname, schedule, active from cron.job where jobname like 'field-%-dispatch';
--   GitHub からの返事:  select status_code, content, error_msg, created
--                       from net._http_response order by created desc limit 10;
--                       （ほかのリポジトリの起動もここに書く。204 なら成功。401 は token の誤りか期限切れ、404 は権限不足）
-- 止めるとき
--   select cron.unschedule('field-weather-dispatch');
--   select cron.unschedule('field-news-dispatch');
--   select cron.unschedule('field-famic-dispatch');
