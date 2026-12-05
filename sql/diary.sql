-- 農作業日記のテーブルと、この画面から日記を読み書きする関数。何度実行してもよい。
-- 日記には、ほかの方の氏名や連絡先が入るので、外からは読めないようにする。
--   1. テーブルは public ではなく専用の diary スキーマに置き、API に出さない（Supabase の API は公開対象のスキーマしか見せない）
--   2. diary のテーブルは RLS を有効にして、許可（policy）を 1 つも作らない
--   3. 画面からは、後半にある field スキーマの関数だけを通す。どの関数も security definer で、
--      最初に field.is_owner() を確かめ、本人でなければ止める
-- diary-mcp（supabase/functions/diary-mcp）は、DB に直接つないで読む。
-- 先に sql/field.sql を実行してから、これを実行する（field.is_owner() と、対象の作付・区画の表を使う）。
-- 2026-12 までテーブルの定義は inoo_farm にあり、このファイルには関数だけがあった（docs/decisions.md の「農作業日記と写真」）。

create schema if not exists diary;

create table if not exists diary.sections (
  id text primary key,              -- 例: 2026-07-14-02（日付と、その日の中の順番）
  entry_date date not null,
  day_title text not null default '',
  path text[] not null default '{}',  -- 見出し。上位の見出しから順に並ぶ
  crops text[] not null default '{}',
  work text[] not null default '{}',
  body text not null default '',
  images text[] not null default '{}',
  loaded_at timestamptz not null default now()
);

create index if not exists sections_entry_date_idx on diary.sections (entry_date);

alter table diary.sections enable row level security;

-- LINE のトーク履歴のうち、文章のメッセージ（先生の作業指示や連絡、同級生とのやりとり）
create table if not exists diary.messages (
  id text primary key,              -- 例: 2026-04-15-L1a2b-03（送信日、グループの符号、その日の中の順番）
  group_name text not null,
  posted_date date not null,
  posted_time text not null,        -- HH:MM
  target_date date not null,        -- 何日の作業の話か。「明日の作業について」なら送信日の翌日
  sender text not null,
  crops text[] not null default '{}',
  work text[] not null default '{}',
  body text not null
);

create index if not exists messages_posted_date_idx on diary.messages (posted_date);

alter table diary.messages enable row level security;

-- diary-mcp への呼び出しの記録。合言葉が違う呼び出しも残るので、URL が漏れていないかを確かめられる
create table if not exists diary.access_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  method text not null,
  status int not null,
  authorized boolean not null,
  rpc_method text,
  tool text,
  accept text,
  user_agent text
);

alter table diary.access_log enable row level security;

-- ---- 日記をこのアプリの画面で書く（2026-11-07 から） ----
-- 正本は 1 日 1 行の Markdown（diary.days）。diary.sections は、保存のたびにその日の分を作り直す。
-- 画面からの読み書きは、このファイルの後半にある field スキーマの関数だけを通す（本人だけが呼べる）。

-- 1 日 1 行。body は Markdown で、写真は文中に ![](images/<名前>) で書く。
-- tags は、画面で直した作物と作業の種類。節の見出し（path を " > " でつないだもの。見出しのない最初の節は ""）ごとに
-- {"crops": [...], "work": [...], ...}。種類は下の「タグ」の 6 つ。直していない種類は、Claude のタグ（ai_tags）を使う
create table if not exists diary.days (
  entry_date date primary key,
  title text not null default '',
  body text not null default '',
  tags jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

alter table diary.days enable row level security;

-- 保存する前の版。消してしまった文を取り戻すために残す。写真は残さない（本文から外した写真は、保存のときに消す。
-- 消した写真は、置き場の控え（shared_db_backup）から戻す）
create table if not exists diary.day_history (
  id bigint generated always as identity primary key,
  entry_date date not null,
  title text not null,
  body text not null,
  tags jsonb not null,
  saved_at timestamptz not null default now()
);

create index if not exists day_history_date_idx on diary.day_history (entry_date, saved_at);

alter table diary.day_history enable row level security;

-- 保存していない書きかけ。端末ごと・日ごとに 1 行。画面は打つたびに端末の中に残し、数秒まとめてここにも送る。
-- 保存したときと、保存せずに「やめる」で閉じたときに消す。ほかの端末の書きかけがあることを知らせるために置く
create table if not exists diary.drafts (
  device text not null, -- 端末の ID（画面が作って端末に覚える）
  entry_date date not null,
  device_name text not null default '', -- 「Android」「Windows」など、見分けるための名前
  title text not null default '',
  body text not null default '',
  expected timestamptz, -- 書き始めたときの diary.days.updated_at。新しい日は null
  updated_at timestamptz not null default now(),
  primary key (device, entry_date)
);

alter table diary.drafts enable row level security;

-- タグの言葉の一覧（もとは config/tags.json）。sort は並びの順。種類と列の使い方は、下の「タグ」を見る
create table if not exists diary.tag_words (
  kind text not null,
  name text not null,
  words text[] not null,
  sort int not null,
  primary key (kind, name)
);

alter table diary.tag_words enable row level security;

-- 写真 1 枚 1 行。置き場（diary-photos）の <年度>/photos/<name> にある。
-- taken_at は撮影日時（カメラの時計のまま。タイムゾーンなし）、original_name は元のファイル名。
-- どちらも Google フォトで元の写真を探すために残す。取れなければ空
create table if not exists diary.photos (
  name text primary key,
  entry_date date not null,
  taken_at timestamp,
  original_name text,
  width int,
  height int,
  uploaded_at timestamptz not null default now()
);

create index if not exists photos_date_idx on diary.photos (entry_date);

alter table diary.photos enable row level security;

-- ---- タグ（docs/diary-tags.md） ----
-- 2026-11-08 から、語で自動に付けるのをやめ、Claude Code が本文の意味と写真の中身から付ける。
-- 節のタグは 6 つの種類（crops 作物、work 作業、place 場所、issues 症状・病害虫、stage 生育段階、topic 話題）。
-- 写真には、そのうち crops・issues・stage と、subject（写っているもの）、use（使い道）を付ける。
-- Claude のタグは diary.days.ai_tags に、手で直したタグ（diary.days.tags）と同じく見出しごとに持つ。
-- 節（diary.sections）は保存のたびに作り直すので、節には、両方から選んだ結果（labels）だけを持たせる。

-- 言葉の一覧。note は、その語をいつ使うか（Claude が付け方をぶれさせないため）。
-- words（見分ける語）は、LINE の取り込み（非公開のリポジトリ inoo_farm。2027-03 まで）だけが使う。日記では使わない
alter table diary.tag_words add column if not exists note text;
alter table diary.tag_words alter column words set default '{}';
alter table diary.tag_words drop constraint if exists tag_words_kind_check;
alter table diary.tag_words add constraint tag_words_kind_check
  check (kind in ('crops', 'work', 'place', 'issues', 'stage', 'topic', 'subject', 'use'));

-- ai_tags: Claude が付けたタグ。{"見出し > 小見出し": {"crops": [...], "work": [...], ...}}
-- ai_tagged_at: Claude が最後に付けた時刻。updated_at より前なら、付け直す対象
alter table diary.days add column if not exists ai_tags jsonb not null default '{}';
alter table diary.days add column if not exists ai_tagged_at timestamptz;

-- labels: 節のタグ（6 つの種類）。tag_source: manual（手で直した）、claude、null（まだ付けていない）
-- crops と work は、diary-mcp が使うので残し、labels から写す
alter table diary.sections add column if not exists labels jsonb not null default '{}';
alter table diary.sections add column if not exists tag_source text;

-- 写真のタグ。{"crops": [...], "issues": [...], "stage": [...], "subject": [...], "use": "記事向き"}。写真の中身は変わらないので、1 回付ければ済む
alter table diary.photos add column if not exists tags jsonb;
alter table diary.photos add column if not exists tagged_at timestamptz;

-- 語で付ける関数は使わない
drop function if exists diary.retag_sections();
drop function if exists diary.section_tags(text[], text);
drop function if exists diary.tag(text, text);

-- その日の節のタグを、diary.days の手直し（tags）と Claude のタグ（ai_tags）から作り直す。
-- 手で直した種類はそれを使い、直していない種類は Claude のタグを使う（種類ごとに上書き）。
-- 保存の関数（field.diary_save_day）と、Claude のタグを書いたあと（scripts/tags_apply.py）に呼ぶ
create or replace function diary.apply_labels(p_date date) returns void
language sql set search_path = ''
as $$
  update diary.sections s
  set labels = c.labels,
      crops = array(select jsonb_array_elements_text(coalesce(c.labels -> 'crops', '[]'))),
      work = array(select jsonb_array_elements_text(coalesce(c.labels -> 'work', '[]'))),
      tag_source = case when c.manual is not null then 'manual' when c.ai is not null then 'claude' end
  from (
    select s2.id, m.manual, m.ai, coalesce(m.ai, '{}') || coalesce(m.manual, '{}') as labels
    from diary.sections s2
    join diary.days d on d.entry_date = s2.entry_date
    cross join lateral (
      select d.tags -> array_to_string(s2.path, ' > ') as manual, d.ai_tags -> array_to_string(s2.path, ' > ') as ai
    ) m
    where s2.entry_date = p_date
  ) c
  where s.id = c.id;
$$;

revoke all on schema diary from public, anon, authenticated;
revoke all on all tables in schema diary from public, anon, authenticated;
alter default privileges in schema diary revoke all on tables from public, anon, authenticated;
revoke all on all functions in schema diary from public, anon, authenticated;
alter default privileges in schema diary revoke all on functions from public, anon, authenticated;

-- ---- 画面から日記を読み書きする関数（field スキーマ） ----

-- その日の日記を保存する。
--   p_sections: 本文を見出しごとに分けた節 [{path: [...], body, images: [...]}]（画面の app/diary.js の splitSections が作る）
--   p_tags: 画面で直したタグ。{"見出し > 小見出し": {crops, work, ...}}。いまの節にない見出しの分は捨てる
-- 節のタグは、手で直した種類はそれを、直していない種類は Claude のタグ（diary.days.ai_tags）を使う（diary.apply_labels）
--   p_expected: 画面が読んだときの updated_at。新しい日は null。DB の値と違えば、ほかの画面で書き換えられているので止める
-- 前の版を diary.day_history に残し、diary.days を書き、その日の diary.sections を作り直す。
-- 題も本文も空なら、その日を消す。その日の写真で、どの日の本文にも、どの端末の書きかけにも使われていないものの行を消し、その名前を返す
-- （置き場のファイルは画面が消す）。前の版に使われていても消す（docs/decisions.md の「農作業日記と写真」）
create or replace function field.diary_save_day(p_date date, p_title text, p_body text, p_tags jsonb, p_sections jsonb, p_expected timestamptz)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  old diary.days;
  had boolean;
  v_tags jsonb;
  v_renamed jsonb;
  saved timestamptz := clock_timestamp();
  removed text[];
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を書けません。' using errcode = '42501';
  end if;
  select * into old from diary.days where entry_date = p_date for update;
  had := found;
  -- 番号は 40001 にしない。PostgREST は 40001 を一時的な失敗とみなして呼び直し続け、画面は保存中のまま止まる（2026-12-05）
  if (had and p_expected is distinct from old.updated_at) or (not had and p_expected is not null) then
    raise exception 'この日の日記は、ほかの画面で書き換えられています。読み込み直してから書いてください。' using errcode = 'FP002';
  end if;

  -- 見出しの名前が変わった節（app/diary.js の renamedHeadings と同じ）。前にしかない見出しと後にしかない見出しを、
  -- 本文の上から順に組にし、組の数が同じときだけ { 前の見出し: 後の見出し } にする。数が違えば決められないので {}
  with o as (
    select k, min(n) as n
    from (select array_to_string(path, ' > ') as k, row_number() over (order by id) as n from diary.sections where entry_date = p_date) x
    group by k
  ), nw as (
    select k, min(n) as n
    from (
      select array_to_string(array(select jsonb_array_elements_text(s->'path')), ' > ') as k, n
      from jsonb_array_elements(p_sections) with ordinality as e(s, n)
    ) y
    group by k
  ), gone as (
    select k, row_number() over (order by n) as r from o where k not in (select k from nw)
  ), added as (
    select k, row_number() over (order by n) as r from nw where k not in (select k from o)
  )
  select case
    when (select count(*) from gone) > 0 and (select count(*) from gone) = (select count(*) from added)
      then (select jsonb_object_agg(g.k, a.k) from gone g join added a using (r))
    else '{}'::jsonb
  end into v_renamed;

  -- 手で直したタグは、名前が変わった見出しに引き継いでから、いまの節にある見出しの分だけ残す
  select coalesce(jsonb_object_agg(coalesce(v_renamed ->> t.key, t.key), t.value), '{}') into v_tags
  from jsonb_each(coalesce(p_tags, '{}')) t
  where coalesce(v_renamed ->> t.key, t.key) in (
    select array_to_string(array(select jsonb_array_elements_text(s->'path')), ' > ')
    from jsonb_array_elements(p_sections) s
  );

  if had and (old.title, old.body, old.tags) is distinct from (p_title, p_body, v_tags) then
    insert into diary.day_history (entry_date, title, body, tags) values (p_date, old.title, old.body, old.tags);
  end if;

  delete from diary.sections where entry_date = p_date;
  if btrim(p_title) = '' and btrim(p_body) = '' then
    delete from diary.days where entry_date = p_date;
    saved := null;
  else
    insert into diary.days (entry_date, title, body, tags, updated_at)
    values (p_date, p_title, p_body, v_tags, saved)
    on conflict (entry_date) do update
      set title = excluded.title, body = excluded.body, tags = excluded.tags, updated_at = excluded.updated_at;

    -- Claude のタグも、名前が変わった見出しに引き継ぐ（付け直すまでのつなぎ）
    if v_renamed <> '{}'::jsonb then
      update diary.days
      set ai_tags = (select coalesce(jsonb_object_agg(coalesce(v_renamed ->> a.key, a.key), a.value), '{}') from jsonb_each(ai_tags) a)
      where entry_date = p_date;
    end if;

    insert into diary.sections (id, entry_date, day_title, path, crops, work, body, images)
    select
      to_char(p_date, 'YYYY-MM-DD') || '-' || lpad(n::text, 2, '0'),
      p_date,
      p_title,
      array(select jsonb_array_elements_text(s->'path')),
      '{}',
      '{}',
      coalesce(s->>'body', ''),
      array(select jsonb_array_elements_text(coalesce(s->'images', '[]')))
    from jsonb_array_elements(p_sections) with ordinality as e(s, n);
    perform diary.apply_labels(p_date);
  end if;

  -- その日の写真で、どの日の本文にも、どの端末の書きかけにも出てこないもの
  -- （ほかの端末で書きかけている写真は残す。保存する端末は、自分の書きかけを先に消してから保存する）
  with gone as (
    delete from diary.photos p
    where p.entry_date = p_date
      and not exists (select 1 from diary.days d where strpos(d.body, 'images/' || p.name) > 0)
      and not exists (select 1 from diary.drafts r where strpos(r.body, 'images/' || p.name) > 0)
    returning p.name
  )
  select coalesce(array_agg(name), '{}') into removed from gone;

  return jsonb_build_object('updated_at', saved, 'removed', to_jsonb(removed));
end;
$$;

-- 期間内の日記を、日付の順に返す。節ごとの作物と作業の種類と、写真の撮影日時・元のファイル名も付ける
create or replace function field.diary_get_days(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を読めません。' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'date', d.entry_date,
      'title', d.title,
      'body', d.body,
      'tags', d.tags,
      'updated_at', d.updated_at,
      'sections', (
        select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'path', to_jsonb(s.path), 'crops', to_jsonb(s.crops), 'work', to_jsonb(s.work), 'labels', s.labels, 'tag_source', s.tag_source) order by s.id), '[]')
        from diary.sections s where s.entry_date = d.entry_date
      ),
      'photos', (
        select coalesce(jsonb_object_agg(p.name, jsonb_build_object('taken_at', p.taken_at, 'original_name', p.original_name, 'width', p.width, 'height', p.height, 'tags', p.tags)), '{}')
        from diary.photos p where p.entry_date = d.entry_date
      )
    ) order by d.entry_date), '[]')
    from diary.days d
    where d.entry_date between p_from and p_to
  );
end;
$$;

-- その日の写真の名前（本文で使っていないものも）。新しい写真の通し番号を決めるのに使う
create or replace function field.diary_photo_names(p_date date)
returns text[]
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を読めません。' using errcode = '42501';
  end if;
  return (select coalesce(array_agg(name order by name), '{}') from diary.photos where entry_date = p_date);
end;
$$;

-- 日記のある日と、その日の題、写真の枚数（カレンダーの印に使う）
create or replace function field.diary_calendar(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を読めません。' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'date', entry_date,
      'title', title,
      'photos', (length(body) - length(replace(body, '](images/', ''))) / length('](images/')
    ) order by entry_date), '[]')
    from diary.days
    where entry_date between p_from and p_to
  );
end;
$$;

-- 語をすべて含む日を、新しい日から返す（多くて 200 日）。全角・半角と大文字・小文字の違いは見ない。
-- 日本語は通常の全文検索では語に分けられないので、部分一致で探す。前後の文は画面が切り出す
create or replace function field.diary_search(p_words text[])
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を読めません。' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('date', entry_date, 'title', title, 'body', body) order by entry_date desc), '[]')
    from (
      select d.entry_date, d.title, d.body
      from diary.days d
      where not exists (
        select 1 from unnest(p_words) w
        where btrim(w) <> ''
          and strpos(lower(normalize(d.title || E'\n' || d.body, NFKC)), lower(normalize(btrim(w), NFKC))) = 0
      )
      order by d.entry_date desc
      limit 200
    ) hits
  );
end;
$$;

-- いちばん古い日記の日。日記がなければ null（カレンダーの年月のリストを、ここから始める）
create or replace function field.diary_first_date()
returns date
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を読めません。' using errcode = '42501';
  end if;
  return (select min(entry_date) from diary.days);
end;
$$;

-- タグの言葉の一覧（画面で種類を直すときの選択肢）。節に付ける 6 つの種類ごとに、並びの順で返す
create or replace function field.diary_tag_names()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を読めません。' using errcode = '42501';
  end if;
  return (
    select jsonb_object_agg(k.kind, (select coalesce(jsonb_agg(t.name order by t.sort), '[]') from diary.tag_words t where t.kind = k.kind))
    from unnest(array['crops', 'work', 'place', 'issues', 'stage', 'topic']) as k(kind)
  );
end;
$$;

-- タグの条件に合う日記の節を返す（日記の画面で、タグの札を押したとき）。
--   p_filters: [{kind, name}] か、対象なら [{kind: "targets", id, target_kind}]。すべてに合う節だけ（かつ）。
--     target_kind が block なら、その区画を指す節に加えて、区画の中の作付を指す節も合うとする（区画の詳細と同じ範囲）
--   p_oldest: true なら古い日から（経過を追う）、false なら新しい日から
--   p_limit, p_offset: 一度に返す数と、飛ばす数（「続きを出す」）
-- 返り値は { total, sections: [{id, date, title, path, day_body, day_tags, updated_at, labels, tag_source}], photos: {名前: {taken_at, original_name, tags}} }
-- 節の本文には写真の書き込みが入らないので、その日の本文（day_body）を返し、画面が見出しで節の部分を切り出す
create or replace function field.diary_tag_sections(p_filters jsonb, p_oldest boolean, p_limit int, p_offset int)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を読めません。' using errcode = '42501';
  end if;
  return (
    with hit as (
      select s.*, d.title, d.body as day_body, d.tags as day_tags, d.updated_at
      from diary.sections s
      join diary.days d on d.entry_date = s.entry_date
      where not exists (
        select 1 from jsonb_array_elements(coalesce(p_filters, '[]')) f
        -- 条件の値が空でも「合う」にならないよう、判断できないものは合わないとする
        where not coalesce(case
          when f ->> 'kind' = 'targets' then
            coalesce(s.labels -> 'targets', '[]') @> jsonb_build_array(jsonb_build_object('id', f ->> 'id'))
            or (coalesce(f ->> 'target_kind', '') = 'block' and exists (
              select 1
              from jsonb_array_elements(coalesce(s.labels -> 'targets', '[]')) x
              join field.plantings p on p.id::text = x ->> 'id'
              join field.beds b on b.id = p.bed_id
              where b.block_id::text = f ->> 'id'
            ))
          else coalesce(s.labels -> (f ->> 'kind'), '[]') ? (f ->> 'name')
        end, false)
      )
    ), page as (
      select * from hit
      order by case when p_oldest then entry_date end asc, case when not p_oldest then entry_date end desc, id
      limit greatest(1, least(p_limit, 100)) offset greatest(0, p_offset)
    )
    select jsonb_build_object(
      'total', (select count(*) from hit),
      'sections', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', p.id, 'date', p.entry_date, 'title', p.title, 'path', to_jsonb(p.path), 'day_body', p.day_body, 'day_tags', p.day_tags, 'updated_at', p.updated_at, 'labels', p.labels, 'tag_source', p.tag_source
        ) order by case when p_oldest then p.entry_date end asc, case when not p_oldest then p.entry_date end desc, p.id)
        from page p
      ), '[]'),
      'photos', coalesce((
        select jsonb_object_agg(ph.name, jsonb_build_object('taken_at', ph.taken_at, 'original_name', ph.original_name, 'tags', ph.tags))
        from diary.photos ph
        where exists (select 1 from page p where 'images/' || ph.name = any(p.images))
      ), '{}')
    )
  );
end;
$$;

-- 対象（作付か区画）の作業の記録と、まだ終わっていない計画を返す（日記のタグの一覧に、作業を差し挟むため）。
-- 作付なら、その作付と、その区画の作業（区画の作業）。区画なら、区画の作業と、区画の中の作付の作業。作付の詳細と同じ範囲。
-- どの圃場を開いていても読めるよう、圃場を問わずに引く。
--   logs: [{id, field_id, date, end_date, work_type, finishes, spec, note, block_work, inputs}]（block_work は区画の作業）
--   works: [{id, work_type, plan_start, plan_end, note, detail, block_work}]（取り消した計画と、記録で終えた計画は除く）
create or replace function field.diary_target_works(p_kind text, p_id text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_plantings text[];
  v_blocks text[];
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を読めません。' using errcode = '42501';
  end if;
  if p_kind = 'block' then
    v_blocks := array[p_id];
    v_plantings := array(select p.id::text from field.plantings p join field.beds b on b.id = p.bed_id where b.block_id::text = p_id);
  else
    v_plantings := array[p_id];
    v_blocks := array(select b.block_id::text from field.plantings p join field.beds b on b.id = p.bed_id where p.id::text = p_id);
  end if;
  return jsonb_build_object(
    'logs', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'field_id', l.field_id, 'date', l.date, 'end_date', l.end_date, 'work_type', l.work_type,
        'finishes', l.finishes, 'spec', l.spec, 'note', l.note,
        'block_work', not exists (select 1 from field.work_log_targets t where t.log_id = l.id and t.planting_id::text = any(v_plantings)),
        'inputs', (select coalesce(jsonb_agg(to_jsonb(i) - 'log_id' order by i.seq), '[]') from field.work_log_inputs i where i.log_id = l.id)
      ) order by l.date, l.created_at), '[]')
      from field.work_logs l
      where exists (
        select 1 from field.work_log_targets t
        where t.log_id = l.id and (t.planting_id::text = any(v_plantings) or (t.planting_id is null and t.block_id::text = any(v_blocks)))
      )
    ),
    'works', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', w.id, 'work_type', w.work_type, 'plan_start', w.plan_start, 'plan_end', w.plan_end, 'note', w.note, 'detail', w.detail,
        'block_work', w.planting_id is null
      ) order by w.plan_start nulls last, w.seq), '[]')
      from field.works w
      where w.cancelled_on is null
        and (w.planting_id::text = any(v_plantings) or (w.planting_id is null and w.block_id::text = any(v_blocks)))
        and not exists (select 1 from field.work_log_targets t join field.work_logs l on l.id = t.log_id where t.work_id = w.id and l.finishes)
    )
  );
end;
$$;

-- 対象（field_plan の作付か区画）に付いた日記の節を、新しい日から順に返す。p_ids は作付か区画の ID
create or replace function field.diary_target_sections(p_ids text[])
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を読めません。' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'date', s.entry_date, 'title', s.day_title, 'heading', array_to_string(s.path, ' > '), 'body', s.body
    ) order by s.entry_date desc, s.id), '[]')
    from diary.sections s
    where exists (select 1 from jsonb_array_elements(coalesce(s.labels -> 'targets', '[]')) t where t ->> 'id' = any(p_ids))
  );
end;
$$;

-- 保存せずに閉じた書きかけの写真の行を消し、消した名前を返す（置き場のファイルは画面が消す）。
-- p_names は、書きかけに入れたか、書いているあいだに上げた写真。保存した本文（どの日でも）と、
-- 残っている書きかけ（ほかの端末の分。この端末の分は、画面が先に消す）に使われている写真は消さない
create or replace function field.diary_drop_photos(p_date date, p_names text[])
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  removed text[];
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を書けません。' using errcode = '42501';
  end if;
  with gone as (
    delete from diary.photos p
    where p.entry_date = p_date
      and p.name = any(p_names)
      and not exists (select 1 from diary.days d where strpos(d.body, 'images/' || p.name) > 0)
      and not exists (select 1 from diary.drafts r where strpos(r.body, 'images/' || p.name) > 0)
    returning p.name
  )
  select coalesce(array_agg(name order by name), '{}') into removed from gone;
  return removed;
end;
$$;

-- 書きかけを置く（同じ端末・同じ日の書きかけは置き換える）
create or replace function field.diary_put_draft(p_device text, p_device_name text, p_date date, p_title text, p_body text, p_expected timestamptz)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を書けません。' using errcode = '42501';
  end if;
  insert into diary.drafts (device, entry_date, device_name, title, body, expected, updated_at)
  values (p_device, p_date, coalesce(p_device_name, ''), coalesce(p_title, ''), coalesce(p_body, ''), p_expected, now())
  on conflict (device, entry_date) do update
    set device_name = excluded.device_name, title = excluded.title, body = excluded.body,
        expected = excluded.expected, updated_at = excluded.updated_at;
end;
$$;

-- 書きかけを消す（保存したとき、保存せずに閉じたとき）
create or replace function field.diary_drop_draft(p_device text, p_date date)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を書けません。' using errcode = '42501';
  end if;
  delete from diary.drafts where device = p_device and entry_date = p_date;
end;
$$;

-- 期間内の書きかけを、日付と端末の順に返す。保存した日記と題も本文も同じ書きかけは、書きかけがないのと同じなので除く
create or replace function field.diary_drafts(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を読めません。' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'device', r.device,
      'device_name', r.device_name,
      'date', r.entry_date,
      'title', r.title,
      'body', r.body,
      'expected', r.expected,
      'updated_at', r.updated_at) order by r.entry_date, r.updated_at), '[]')
    from diary.drafts r
    left join diary.days d on d.entry_date = r.entry_date
    where r.entry_date between p_from and p_to
      and (d.entry_date is null or d.title <> r.title or d.body <> r.body)
      and (d.entry_date is not null or r.title <> '' or r.body <> '')
  );
end;
$$;

-- 置き場に上げた写真を 1 枚記録する。撮影日時と元のファイル名は、取れなければ null
create or replace function field.diary_add_photo(p_name text, p_date date, p_taken_at timestamp, p_original_name text, p_width int, p_height int)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not field.is_owner() then
    raise exception 'この利用者は日記を書けません。' using errcode = '42501';
  end if;
  insert into diary.photos (name, entry_date, taken_at, original_name, width, height)
  values (p_name, p_date, p_taken_at, nullif(p_original_name, ''), p_width, p_height)
  on conflict (name) do update
    set entry_date = excluded.entry_date, taken_at = excluded.taken_at, original_name = excluded.original_name,
        width = excluded.width, height = excluded.height, uploaded_at = now();
end;
$$;

revoke all on function field.diary_save_day(date, text, text, jsonb, jsonb, timestamptz) from public, anon;
revoke all on function field.diary_get_days(date, date) from public, anon;
revoke all on function field.diary_photo_names(date) from public, anon;
revoke all on function field.diary_calendar(date, date) from public, anon;
revoke all on function field.diary_search(text[]) from public, anon;
revoke all on function field.diary_tag_names() from public, anon;
revoke all on function field.diary_target_sections(text[]) from public, anon;
revoke all on function field.diary_target_works(text, text) from public, anon;
revoke all on function field.diary_tag_sections(jsonb, boolean, int, int) from public, anon;
revoke all on function field.diary_first_date() from public, anon;
revoke all on function field.diary_add_photo(text, date, timestamp, text, int, int) from public, anon;
revoke all on function field.diary_drop_photos(date, text[]) from public, anon;
revoke all on function field.diary_put_draft(text, text, date, text, text, timestamptz) from public, anon;
revoke all on function field.diary_drop_draft(text, date) from public, anon;
revoke all on function field.diary_drafts(date, date) from public, anon;
grant execute on function field.diary_save_day(date, text, text, jsonb, jsonb, timestamptz) to authenticated;
grant execute on function field.diary_get_days(date, date) to authenticated;
grant execute on function field.diary_photo_names(date) to authenticated;
grant execute on function field.diary_calendar(date, date) to authenticated;
grant execute on function field.diary_search(text[]) to authenticated;
grant execute on function field.diary_tag_names() to authenticated;
grant execute on function field.diary_target_sections(text[]) to authenticated;
grant execute on function field.diary_target_works(text, text) to authenticated;
grant execute on function field.diary_tag_sections(jsonb, boolean, int, int) to authenticated;
grant execute on function field.diary_first_date() to authenticated;
grant execute on function field.diary_add_photo(text, date, timestamp, text, int, int) to authenticated;
grant execute on function field.diary_drop_photos(date, text[]) to authenticated;
grant execute on function field.diary_put_draft(text, text, date, text, text, timestamptz) to authenticated;
grant execute on function field.diary_drop_draft(text, date) to authenticated;
grant execute on function field.diary_drafts(date, date) to authenticated;

-- 日記の写真の置き場。非公開のまま、本人だけが上げて読めるようにする（公開キーでは一覧も取り出しもできない）
drop policy if exists diary_photos_owner_all on storage.objects;
create policy diary_photos_owner_all on storage.objects for all to authenticated
  using (bucket_id = 'diary-photos' and (select field.is_owner()))
  with check (bucket_id = 'diary-photos' and (select field.is_owner()));

-- 確かめ。search_path を決めていない関数があれば、失敗させる（sql/field.sql の最後の確かめと同じ）。
-- ここの関数はどれも security definer なので、決めていないと、呼んだ側の search_path で名前を探し、
-- ほかのスキーマに置かれた同じ名前の表や関数を、持ち主の権限で使ってしまう。
-- このファイルだけを直して流したときにも止まるように、ここにも置く。対象は field の関数全部
do $$
declare
  missing text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into missing
  from pg_proc p
  where p.pronamespace = 'field'::regnamespace and p.prokind in ('f', 'p')
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e');
  if missing is not null then
    raise exception 'search_path を決めていない関数があります。set search_path = '''' を付けてください: %', missing;
  end if;
end $$;
