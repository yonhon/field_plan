# field.sql と、同じフォルダーの diary.sql を、空の DB（手元の Docker の Postgres）で流す。Supabase が持っているもの（auth、cron、storage、役割）は、代わりを先に作る。
# 使い方（docs/development.md の「field.sql を空の DB で確かめる」）:
#   docker run -d --rm --name fp-empty -e POSTGRES_PASSWORD=local -p 127.0.0.1:55432:5432 postgres:17-alpine
#   python scripts/check_field_sql.py sql/field.sql [--times N] [--whole] [--dump out.txt]
# 文ごとに流して失敗した文を出す。--whole は、SQL Editor と同じにファイル全体を 1 回で流す。--dump は、できた定義を書き出す
import json, re, shutil, subprocess, sys
from pathlib import Path
import psycopg

ADMIN = "postgresql://postgres:local@127.0.0.1:55432/postgres"
DB = "postgresql://postgres:local@127.0.0.1:55432/empty_test"

STUBS = """
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select case when current_setting('test.uid', true) <> '' then 'authenticated' end $$;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(name text, sched text, cmd text) returns bigint language sql as $$
  insert into cron.job values (name, sched, cmd) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
"""


def statements(text):
    """文に分ける。$$ … $$ の中、文字列の中、注釈の中の ; では切らない"""
    out, start, i, dollar, quote = [], 0, 0, None, False
    n = len(text)
    while i < n:
        if dollar:
            if text.startswith(dollar, i):
                i += len(dollar)
                dollar = None
                continue
        elif quote:
            if text[i] == "'":
                quote = False
        elif text.startswith("--", i):
            j = text.find("\n", i)
            if j < 0:
                break
            i = j
            continue
        elif text[i] == "'":
            quote = True
        elif text[i] == "$":
            m = re.match(r"\$[A-Za-z_]*\$", text[i : i + 40])
            if m:
                dollar = m.group(0)
                i += len(dollar)
                continue
        elif text[i] == ";":
            body = text[start : i + 1]
            lead = len(body) - len(body.lstrip())
            line = text.count("\n", 0, start + lead) + 1
            if re.sub(r"--.*", "", body).strip(" \n\t;"):
                out.append((line, body))
            start = i + 1
        i += 1
    return out


def run_file(c, label, text, times):
    """ファイルを文ごとに times 回流し、失敗した文を出す。label は出力の頭に付ける名前。失敗した文の数を返す"""
    items = statements(text)
    print(f"{label}{len(items)} statements")
    total = 0
    for run in range(1, times + 1):
        failed = 0
        for line, body in items:
            try:
                c.execute(body)
            except Exception as e:
                failed += 1
                first = re.sub(r"--.*", "", body).strip().split("\n")[0][:100]
                print(f"{label}run {run} line {line}: {str(e).splitlines()[0]}\n    {first}")
        print(f"{label}run {run}: {failed} failed")
        total += failed
    return total


def main():
    path = sys.argv[1]
    times = int(sys.argv[sys.argv.index("--times") + 1]) if "--times" in sys.argv else 1
    sql = open(path, encoding="utf-8").read()
    # 日記のテーブルと関数（sql/diary.sql）は field.sql の表と関数を使うので、そのあとに流す
    diary_path = Path(path).with_name("diary.sql")
    diary = diary_path.read_text(encoding="utf-8") if diary_path.exists() else None
    with psycopg.connect(ADMIN, autocommit=True) as c:
        c.execute("drop database if exists empty_test")
        c.execute("create database empty_test")
    with psycopg.connect(DB, autocommit=True) as c:
        c.execute(STUBS)
        # どこかで失敗したら、最後に失敗で終える（CI の .github/workflows/check_sql.yml が止まるように）
        failures = run_file(c, "", sql, times)
        if diary:
            failures += run_file(c, f"{diary_path.name} ", diary, times)
        row = c.execute(
            """select (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='field' and c.relkind='r'),
          (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='field' and c.relkind='r' and c.relrowsecurity),
          (select count(*) from pg_policies where schemaname='field'),
          (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='field'),
          (select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='field' and not t.tgisinternal),
          (select count(*) from pg_indexes where schemaname='field'),
          (select count(*) from information_schema.columns where table_schema='field')"""
        ).fetchone()
        print("tables, rls, policies, functions, triggers, indexes, columns:", row)
        if "--dump" in sys.argv:
            out = sys.argv[sys.argv.index("--dump") + 1]
            dump(c, out)
        failures += not check_not_null(c)
        failures += not check_copy_plan(c)
        failures += not check_undo_op(c)
        if diary:
            failures += not check_diary(c)
    if "--whole" in sys.argv:
        # SQL Editor と同じに、ファイルを 1 つの問い合わせとして流す
        with psycopg.connect(ADMIN, autocommit=True) as c:
            c.execute("drop database if exists empty_test")
            c.execute("create database empty_test")
        with psycopg.connect(DB, autocommit=True) as c:
            c.execute(STUBS)
            for run in (1, 2):
                try:
                    c.execute(sql)
                    if diary:
                        c.execute(diary)
                    print(f"whole file, run {run}: ok")
                except Exception as e:
                    print(f"whole file, run {run}: FAILED: {str(e).splitlines()[0]}")
                    failures += 1
                    break
    if failures:
        sys.exit(f"失敗: {failures}")


OWNER = "00000000-0000-4000-8000-000000000001"
OTHER = "00000000-0000-4000-8000-000000000002"
SHAPE = "[[0, 0], [1, 0], [1, 1], [0, 1]]"

# 元のプランと写しを、ID を除いて比べるための形。行は、親の並び順でたどって番号に直す
PLAN_SHAPE = """
with z as (select *, row_number() over (order by name, id) n from field.zones where plan_id = %(p)s),
     b as (select b.*, z.n zn, row_number() over (order by b.name, b.id) n from field.blocks b join z on z.id = b.zone_id where b.plan_id = %(p)s),
     d as (select d.*, b.n bn, row_number() over (order by b.n, d.seq) n from field.beds d join b on b.id = d.block_id where d.plan_id = %(p)s),
     g as (select g.*, d.n dn, row_number() over (order by d.n, g.seq) n from field.plantings g join d on d.id = g.bed_id where g.plan_id = %(p)s),
     w as (select w.*, b.n bn, g.n gn from field.works w left join b on b.id = w.block_id left join g on g.id = w.planting_id where w.plan_id = %(p)s),
     f as (select f.*, g.n gn from field.planting_forecasts f join g on g.id = f.planting_id where f.plan_id = %(p)s)
select jsonb_build_object(
  'zones', (select jsonb_agg(to_jsonb(z) - 'id' - 'plan_id' order by n) from z),
  'blocks', (select jsonb_agg(to_jsonb(b) - 'id' - 'plan_id' - 'zone_id' order by n) from b),
  'beds', (select jsonb_agg(to_jsonb(d) - 'id' - 'plan_id' - 'block_id' order by n) from d),
  'plantings', (select jsonb_agg(to_jsonb(g) - 'id' - 'plan_id' - 'bed_id' order by n) from g),
  'works', (select jsonb_agg(to_jsonb(w) - 'id' - 'plan_id' - 'block_id' - 'planting_id' order by bn nulls last, gn nulls last, seq) from w),
  'planting_forecasts', (select jsonb_agg(to_jsonb(f) - 'id' - 'plan_id' - 'planting_id' order by gn, set_on, created_at) from f))
"""
COUNTS = "select (select count(*) from field.plans), (select count(*) from field.zones), (select count(*) from field.blocks), (select count(*) from field.beds), (select count(*) from field.plantings), (select count(*) from field.works), (select count(*) from field.planting_forecasts)"


def check_not_null(c):
    """app/store.js の NOT_NULL（strict のローカルの保存がまねる not null の列）が、DB と同じかを確かめる。Node が要る"""
    node = shutil.which("node")
    if not node:
        print("not_null: FAIL Node が見つかりません（app/store.js の NOT_NULL を読むのに使う）")
        return False
    store = (Path(__file__).resolve().parent.parent / "app" / "store.js").as_uri()
    out = subprocess.run(
        [node, "--input-type=module", "-e", f"const m = await import({json.dumps(store)}); console.log(JSON.stringify(m.NOT_NULL));"],
        capture_output=True, text=True, encoding="utf-8",
    )
    if out.returncode != 0:
        print("not_null: FAIL app/store.js を読めませんでした:", out.stderr.strip())
        return False
    expected = json.loads(out.stdout)
    ok = True
    for table, columns in expected.items():
        rows = c.execute(
            """select column_name, column_default is not null or is_identity = 'YES' from information_schema.columns
            where table_schema = 'field' and table_name = %s and is_nullable = 'NO' and is_generated = 'NEVER'""",
            (table,),
        ).fetchall()
        actual = dict(rows)
        if not actual:
            print(f"not_null: FAIL field.{table} がありません")
            ok = False
        elif actual != columns:
            missing = sorted(set(actual) - set(columns))
            extra = sorted(set(columns) - set(actual))
            wrong = sorted(k for k in set(actual) & set(columns) if actual[k] != columns[k])
            print(f"not_null: FAIL field.{table}: NOT_NULL にない列 {missing}、DB では not null でない列 {extra}、既定値の有無が違う列 {wrong}")
            ok = False
    print("not_null:", f"ok   app/store.js の NOT_NULL（{len(expected)} 表）が DB と同じ" if ok else "FAILED（app/store.js の NOT_NULL を直す）")
    return ok


def check_copy_plan(c):
    """field.copy_plan() を、本人（field.owners にいる利用者）と他人の両方で呼んで確かめる"""
    c.execute("insert into auth.users (id) values (%s), (%s) on conflict do nothing", (OWNER, OTHER))
    c.execute("insert into field.owners (user_id) values (%s) on conflict do nothing", (OWNER,))
    field = c.execute("insert into field.fields (name) values ('試験の圃場') returning id").fetchone()[0]
    plan = c.execute("insert into field.plans (field_id, name, note) values (%s, '元のプラン', 'メモ') returning id", (field,)).fetchone()[0]
    zones = [c.execute("insert into field.zones (plan_id, kind, name, shape) values (%s, 'tillable', %s, %s) returning id", (plan, name, SHAPE)).fetchone()[0] for name in ("z1", "z2")]
    blocks = [c.execute("insert into field.blocks (plan_id, zone_id, name, shape) values (%s, %s, %s, %s) returning id", (plan, zone, name, SHAPE)).fetchone()[0] for zone, name in ((zones[0], "A"), (zones[0], "B"), (zones[1], "C"))]
    beds = [c.execute("insert into field.beds (plan_id, block_id, seq, shape) values (%s, %s, %s, %s) returning id", (plan, block, seq, SHAPE)).fetchone()[0] for block, seq in ((blocks[0], 1), (blocks[0], 2), (blocks[2], 1))]
    plantings = [c.execute("insert into field.plantings (plan_id, bed_id, seq, crop_name) values (%s, %s, %s, %s) returning id", (plan, bed, seq, name)).fetchone()[0] for bed, seq, name in ((beds[0], 1, "葉もの"), (beds[0], 2, "根もの"), (beds[2], 1, "豆"))]
    kind = c.execute("select code from field.work_types order by sort limit 1").fetchone()[0]
    for block, planting, seq in ((blocks[0], None, 1), (None, plantings[0], 1), (None, plantings[0], 2), (None, plantings[2], 1), (blocks[2], None, 1)):
        c.execute("insert into field.works (plan_id, block_id, planting_id, work_type, seq, plan_start, plan_end) values (%s, %s, %s, %s, %s, '2026-04-01', '2026-04-02')", (plan, block, planting, kind, seq))
    # 作付の収量と単価の見込みの履歴も、作付につないで写る
    for planting, day, pct, note in ((plantings[0], "2026-04-01", 90, "初め"), (plantings[0], "2026-05-01", 70, "発芽が 7 割"), (plantings[2], "2026-04-10", 80, "")):
        c.execute("insert into field.planting_forecasts (plan_id, planting_id, set_on, shippable_pct, note) values (%s, %s, %s, %s, %s)", (plan, planting, day, pct, note))
    before = c.execute(COUNTS).fetchone()
    source = c.execute(PLAN_SHAPE, {"p": plan}).fetchone()[0]

    def as_user(uid, sql, args=()):
        # 画面と同じに、ログインした利用者の役割で呼ぶ（RLS が効く）。失敗したら、その文を取り消す
        with c.transaction():
            c.execute("select set_config('test.uid', %s, true)", (uid,))
            c.execute("set local role authenticated")
            return c.execute(sql, args).fetchone()

    ok = True

    def expect(label, passed):
        nonlocal ok
        ok = ok and passed
        print(f"copy_plan: {'ok  ' if passed else 'FAIL'} {label}")

    copy = as_user(OWNER, "select (field.copy_plan(%s, '写し')).id", (plan,))[0]
    after = c.execute(COUNTS).fetchone()
    expect("行の数が、プラン 1 つ分だけ増える", after == tuple(n * 2 if i else n + 1 for i, n in enumerate(before)))
    expect("中身が、ID を除いて元と同じ（親子のつながりも同じ）", c.execute(PLAN_SHAPE, {"p": copy}).fetchone()[0] == source)
    expect("元のプランは変わらない", c.execute(PLAN_SHAPE, {"p": plan}).fetchone()[0] == source)
    row = c.execute("select name, field_id = %s from field.plans where id = %s", (field, copy)).fetchone()
    expect("名前と圃場が合う", row == ("写し", True))
    shared = c.execute(
        "select count(*) from (select id from field.zones union all select id from field.blocks union all select id from field.beds union all select id from field.plantings union all select id from field.works union all select id from field.planting_forecasts) t group by id having count(*) > 1"
    ).fetchall()
    expect("ID は、どの行も新しい", not shared)

    # 途中で失敗したら、何も残らない。作業の写しで失敗させる（プランの行も、区域から作付までも、取り消される）
    c.execute("create function field.zz_fail() returns trigger language plpgsql as $$ begin raise exception '保存の失敗'; end $$")
    c.execute("create trigger zz_fail before insert on field.works for each row execute function field.zz_fail()")
    try:
        as_user(OWNER, "select (field.copy_plan(%s, '失敗する写し')).id", (plan,))
        failed = False
    except Exception:
        failed = True
    c.execute("drop trigger zz_fail on field.works")
    c.execute("drop function field.zz_fail()")
    expect("途中で失敗したら、何も残らない", failed and c.execute(COUNTS).fetchone() == after)

    for label, uid, args in (("他人は、コピーできない", OTHER, (plan, "他人の写し")), ("名前が空なら断る", OWNER, (plan, " ")), ("ないプランは断る", OWNER, (OTHER, "写し"))):
        try:
            as_user(uid, "select (field.copy_plan(%s, %s)).id", args)
            refused = False
        except Exception:
            refused = True
        expect(label, refused and c.execute(COUNTS).fetchone() == after)
    print("copy_plan:", "all ok" if ok else "FAILED")
    return ok


UNDO_TABLES = (
    "fields", "backdrops", "plans", "work_types", "fertilizers", "crops", "zones", "blocks", "beds", "plantings", "works",
    "planting_forecasts", "work_logs", "work_log_targets", "work_log_inputs",
)


def check_undo_op(c):
    """field.undo_op() を確かめる。画面と同じに、操作の ID（x-op-id）を付けて、ログインした利用者の役割で書く"""
    import json
    import uuid

    ok = True

    def expect(label, passed):
        nonlocal ok
        ok = ok and passed
        print(f"undo_op: {'ok  ' if passed else 'FAIL'} {label}")

    def snapshot():
        # 戻す対象の表の、すべての行
        return {t: c.execute(f"select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text), '[]') from field.{t} x").fetchone()[0] for t in UNDO_TABLES}

    def audit_count():
        return c.execute("select count(*) from field.audit_log").fetchone()[0]

    def run(uid, op, statements):
        # 1 回の操作。statements は (SQL, 引数) の並び。最後の文の 1 行目を返す
        with c.transaction():
            c.execute("select set_config('test.uid', %s, true)", (uid,))
            c.execute("select set_config('request.headers', %s, true)", (json.dumps({"x-op-id": op}) if op else "",))
            c.execute("set local role authenticated")
            row = None
            for sql, args in statements:
                cur = c.execute(sql, args)
                row = cur.fetchone() if cur.description else None
            return row

    def operation(statements):
        op = str(uuid.uuid4())
        run(OWNER, op, statements)
        return op

    def undo(op, header=None, uid=OWNER):
        return run(uid, header, [("select field.undo_op(%s)", (op,))])[0]

    # 試験の圃場。品目は、2 つのプランの作付から指す
    field = c.execute("insert into field.fields (name) values ('戻す試験の圃場') returning id").fetchone()[0]
    plan = c.execute("insert into field.plans (field_id, name) values (%s, 'プラン1') returning id", (field,)).fetchone()[0]
    plan2 = c.execute("insert into field.plans (field_id, name) values (%s, 'プラン2') returning id", (field,)).fetchone()[0]
    crop = c.execute("insert into field.crops (name) values ('戻す試験の品目') returning id").fetchone()[0]
    kind = c.execute("select code from field.work_types order by sort limit 1").fetchone()[0]

    def build(p):
        zone = c.execute("insert into field.zones (plan_id, kind, name, shape) values (%s, 'tillable', 'z', %s) returning id", (p, SHAPE)).fetchone()[0]
        block = c.execute("insert into field.blocks (plan_id, zone_id, name, shape) values (%s, %s, 'A', %s) returning id", (p, zone, SHAPE)).fetchone()[0]
        bed = c.execute("insert into field.beds (plan_id, block_id, seq, shape) values (%s, %s, 1, %s) returning id", (p, block, SHAPE)).fetchone()[0]
        planting = c.execute("insert into field.plantings (plan_id, bed_id, seq, crop_id, crop_name) values (%s, %s, 1, %s, '戻す試験の品目') returning id", (p, bed, crop)).fetchone()[0]
        work = c.execute("insert into field.works (plan_id, planting_id, work_type, seq, plan_start, plan_end) values (%s, %s, %s, 1, '2026-04-01', '2026-04-02') returning id", (p, planting, kind)).fetchone()[0]
        # 作付の見込みの記録（作付を消すと一緒に消え、戻すと一緒に戻る）
        c.execute("insert into field.planting_forecasts (plan_id, planting_id, set_on, shippable_pct, note) values (%s, %s, '2026-04-01', 80, '戻す試験')", (p, planting))
        return zone, block, bed, planting, work

    zone, block, bed, planting, work = build(plan)
    build(plan2)
    log = c.execute("insert into field.work_logs (field_id, date, work_type) values (%s, '2026-04-01', %s) returning id", (field, kind)).fetchone()[0]
    c.execute("insert into field.work_log_targets (log_id, planting_id, bed_id, block_id, work_id) values (%s, %s, %s, %s, %s)", (log, planting, bed, block, work))

    start = snapshot()

    # 親子の行を足す操作を戻し、やり直し、もう一度戻す（繰り返しても同じ中身）
    new_block, new_bed, new_planting = (str(uuid.uuid4()) for _ in range(3))
    added = operation([
        ("insert into field.blocks (id, plan_id, zone_id, name, shape) values (%s, %s, %s, 'B', %s)", (new_block, plan, zone, SHAPE)),
        ("insert into field.beds (id, plan_id, block_id, seq, shape) values (%s, %s, %s, 1, %s)", (new_bed, plan, new_block, SHAPE)),
        ("insert into field.plantings (id, plan_id, bed_id, seq, crop_name) values (%s, %s, %s, 1, '足した作付')", (new_planting, plan, new_bed)),
        ("insert into field.works (plan_id, planting_id, work_type, seq, plan_start, plan_end) values (%s, %s, %s, 1, '2026-05-01', '2026-05-02')", (plan, new_planting, kind)),
    ])
    with_added = snapshot()
    result = undo(added)
    expect("足した親子の行（区画、畝、作付、作業）を戻すと、すべて消える", result["status"] == "done" and result["rows"] == 4 and snapshot() == start)
    same = True
    for _ in range(3):
        redo = undo(result["op_id"])
        same = same and redo["status"] == "done" and snapshot() == with_added
        result = undo(redo["op_id"])
        same = same and result["status"] == "done" and snapshot() == start
    expect("戻す、やり直す、を 3 回繰り返しても、同じ中身になる", same)

    # 区画を消す（畝、作付、作業は CASCADE、実績の対象は SET NULL で変わる）操作を戻す
    removed = operation([("delete from field.blocks where id = %s", (block,))])
    changed = c.execute("select count(*) from field.audit_log where op_id = %s", (removed,)).fetchone()[0]
    result = undo(removed)
    expect(f"区画を消した操作（連鎖で {changed} 行）を戻すと、畝、作付、作業、実績の対象のつながりが戻る", changed >= 5 and result["status"] == "done" and snapshot() == start)

    # 同じ行を 1 回の操作で何度も変える
    edited = operation([
        ("update field.beds set shape = %s where id = %s", ("[[0, 0], [2, 0], [2, 2], [0, 2]]", bed)),
        ("update field.beds set seq = 5 where id = %s", (bed,)),
        ("update field.beds set shape = %s where id = %s", ("[[0, 0], [3, 0], [3, 3], [0, 3]]", bed)),
    ])
    result = undo(edited)
    expect("同じ行を 1 回の操作で何度も変えても、操作の前の中身に戻る", result["status"] == "done" and result["rows"] == 1 and snapshot() == start)

    # 2 つのプランの作付が指す品目を消す（どちらの作付も SET NULL）
    dropped = operation([("delete from field.crops where id = %s", (crop,))])
    nulled = c.execute("select count(*) from field.plantings where crop_id is null and crop_name = '戻す試験の品目'").fetchone()[0]
    result = undo(dropped)
    expect("2 つのプランの作付が指す品目を消した操作を戻すと、どちらの作付も品目を指し直す", nulled == 2 and result["status"] == "done" and snapshot() == start)

    # 実際に使うプラン（fields.active_plan_id）を消す。圃場の行は、プランを入れ直したあとでないと戻せない
    c.execute("update field.fields set active_plan_id = %s where id = %s", (plan2, field))
    start = snapshot()
    plan_gone = operation([("delete from field.plans where id = %s", (plan2,))])
    result = undo(plan_gone)
    expect("実際に使うプランを消した操作を戻すと、プランと、圃場が指すプランが戻る", result["status"] == "done" and snapshot() == start)

    # その操作のあとに変わった行があれば、戻さない
    first = operation([("update field.beds set seq = 7 where id = %s", (bed,))])
    later = operation([("update field.beds set seq = 8 where id = %s", (bed,))])
    before, count = snapshot(), audit_count()
    result = undo(first)
    expect("戻す行が、そのあとの操作で変わっていたら、戻さずに知らせる", result["status"] == "conflict" and result["rows"] == [{"table": "beds", "row_id": str(bed)}] and snapshot() == before and audit_count() == count)
    undo(later)
    undo(first)

    # 作付と作業を足した操作のあとに、その作業を動かした。新しい順に戻せば、どちらも戻る（あとの操作を戻した記録で止まらない）
    start = snapshot()
    new_planting, new_work = str(uuid.uuid4()), str(uuid.uuid4())
    planted = operation([
        ("insert into field.plantings (id, plan_id, bed_id, seq, crop_name) values (%s, %s, %s, 2, '足した作付')", (new_planting, plan, bed)),
        ("insert into field.works (id, plan_id, planting_id, work_type, seq, plan_start, plan_end) values (%s, %s, %s, %s, 1, '2026-06-01', '2026-06-02')", (new_work, plan, new_planting, kind)),
    ])
    shifted = operation([("update field.works set plan_start = '2026-06-08', plan_end = '2026-06-09' where id = %s", (new_work,))])
    a, b = undo(shifted), undo(planted)
    expect("同じ行を続けて変えた 2 つの操作を、新しい順に戻せば、どちらも戻る", a["status"] == "done" and b["status"] == "done" and snapshot() == start)

    # 戻すと、操作に入っていない行まで変わる（あとで足した作付が、連鎖で消える）
    other_bed = str(uuid.uuid4())
    made = operation([("insert into field.beds (id, plan_id, block_id, seq, shape) values (%s, %s, %s, 9, %s)", (other_bed, plan, block, SHAPE))])
    child = operation([("insert into field.plantings (plan_id, bed_id, seq, crop_name) values (%s, %s, 1, 'あとの作付')", (plan, other_bed))])
    before, count = snapshot(), audit_count()
    result = undo(made)
    expect("戻すと、操作に入っていない行まで変わるなら、戻さずに知らせる", result["status"] == "conflict" and snapshot() == before and audit_count() == count)
    undo(child)
    undo(made)

    # 1 つの操作の ID に、2 つの操作の変更が入っている（保存に失敗しているあいだに、予約の ID が書き換わった形）。
    # 前の操作は区画だけ、あとの操作は、前の操作の分も含めて畝を書いた
    start = snapshot()
    earlier = operation([("update field.blocks set name = '前の操作' where id = %s", (block,))])
    merged = operation([("update field.beds set seq = 3 where id = %s", (bed,)), ("update field.beds set seq = 4 where id = %s", (bed,))])
    a, b = undo(merged), undo(earlier)
    expect("2 つの操作の変更が 1 つの ID に入っていても、新しい順に戻せば、両方の前に戻る", a["status"] == "done" and b["status"] == "done" and snapshot() == start)
    expect("記録のない操作の ID は、戻すものがないと返す", undo(str(uuid.uuid4()))["status"] == "empty")

    # 画面が送る操作の ID を、戻す処理の ID に使う
    renamed = operation([("update field.blocks set name = 'ID の試験' where id = %s", (block,))])
    header = str(uuid.uuid4())
    result = undo(renamed, header=header)
    tagged = c.execute("select count(*) from field.audit_log where op_id = %s", (header,)).fetchone()[0]
    expect("画面が送る操作の ID で、戻す処理を記録する", result["status"] == "done" and result["op_id"] == header and tagged == 1)

    # 途中で失敗したら、何も変わらない
    removed = operation([("delete from field.beds where id = %s", (bed,))])
    before, count = snapshot(), audit_count()
    c.execute("create function field.zz_fail() returns trigger language plpgsql as $$ begin raise exception '保存の失敗'; end $$")
    c.execute("create trigger zz_fail before insert on field.plantings for each row execute function field.zz_fail()")
    try:
        undo(removed)
        failed = False
    except Exception:
        failed = True
    c.execute("drop trigger zz_fail on field.plantings")
    c.execute("drop function field.zz_fail()")
    expect("途中で失敗したら、何も変わらない（戻す処理の記録も残らない）", failed and snapshot() == before and audit_count() == count)
    undo(removed)

    # 戻した行の今の中身を返す（画面は、これを当てて読み直さない）
    start = snapshot()
    new_bed = str(uuid.uuid4())
    added = operation([
        ("insert into field.beds (id, plan_id, block_id, seq, shape) values (%s, %s, %s, 6, %s)", (new_bed, plan, block, SHAPE)),
        ("update field.blocks set name = '返す行の試験' where id = %s", (block,)),
    ])
    result = undo(added)
    changes = {(item["table"], item["id"]): item["row"] for item in result.get("changes", [])}
    now_block = c.execute("select to_jsonb(b) from field.blocks b where id = %s", (block,)).fetchone()[0]
    expect("戻した行の今の中身を返す（消えた行は null）", changes == {("beds", new_bed): None, ("blocks", str(block)): now_block} and result["logs"] == [] and snapshot() == start)

    # 作業の記録の表は、記録・対象・資材の形で返す
    edited = operation([
        ("update field.work_logs set note = '記録の試験' where id = %s", (log,)),
        ("update field.work_log_targets set label = '対象の試験' where log_id = %s", (log,)),
    ])
    result = undo(edited)
    shaped = c.execute(
        """select to_jsonb(x) from (select l.*, coalesce((select jsonb_agg(t) from field.work_log_targets t where t.log_id = l.id), '[]'::jsonb) as targets,
             coalesce((select jsonb_agg(i) from field.work_log_inputs i where i.log_id = l.id), '[]'::jsonb) as inputs from field.work_logs l where l.id = %s) x""",
        (log,),
    ).fetchone()[0]
    expect("作業の記録は、記録・対象・資材の形で、記録ごとに 1 件返す", result["changes"] == [] and result["logs"] == [{"id": str(log), "row": shaped}])
    removed_log = operation([("delete from field.work_logs where id = %s", (log,))])
    restored = undo(undo(removed_log)["op_id"])
    expect("消えた記録は row が null", restored["logs"] == [{"id": str(log), "row": None}])
    undo(restored["op_id"])

    # 消える行が上限以上なら、戻さずに数を返す
    beds2 = [str(uuid.uuid4()) for _ in range(2)]
    many = operation([("insert into field.beds (id, plan_id, block_id, seq, shape) values (%s, %s, %s, %s, %s)", (b, plan, block, 10 + i, SHAPE)) for i, b in enumerate(beds2)])
    before, count = snapshot(), audit_count()
    limited = run(OWNER, None, [("select field.undo_op(%s, %s)", (many, json.dumps({"beds": 2, "logs": 2})))])[0]
    expect("消える行が上限以上なら、戻さずに数を返す", limited == {"status": "confirm", "removed": {"beds": 2}} and snapshot() == before and audit_count() == count)
    loose = run(OWNER, None, [("select field.undo_op(%s, %s)", (many, json.dumps({"beds": 3})))])[0]
    expect("上限より少なければ、そのまま戻す", loose["status"] == "done" and snapshot() == start)

    # プランを消した操作を戻すと、区域から作業まで中身ごと戻り、実績の対象の空になった欄も戻る
    c.execute("insert into field.work_log_targets (log_id, planting_id, bed_id, block_id) select %s, p.id, p.bed_id, d.block_id from field.plantings p join field.beds d on d.id = p.bed_id where p.plan_id = %s limit 1", (log, plan2))
    start = snapshot()
    gone = operation([("delete from field.plans where id = %s", (plan2,))])
    nulled = c.execute("select count(*) from field.audit_log where op_id = %s and table_name = 'work_log_targets' and op = 'update'", (gone,)).fetchone()[0]
    result = undo(gone)
    expect(f"プランを消した操作を戻すと、中身ごと戻り、実績の対象の空になった欄（{nulled} 件）も戻る", nulled >= 1 and result["status"] == "done" and snapshot() == start)

    # プランのコピーを戻すと、写したプランが消える。プランが消えるので、上限を渡すと確かめる
    copied = str(uuid.uuid4())
    run(OWNER, copied, [("select (field.copy_plan(%s, '戻す試験の写し')).id", (plan,))])
    limited = run(OWNER, None, [("select field.undo_op(%s, %s)", (copied, json.dumps({"plans": 1})))])[0]
    result = undo(copied)
    expect("プランのコピーを戻すと、写したプランが消える（上限を渡すと、先に数を返す）", limited["status"] == "confirm" and limited["removed"].get("plans") == 1 and result["status"] == "done" and snapshot() == start)

    # 操作のあとに表の列が変わったら（not null の列を足した）、消した操作も直した操作も戻さない。列を戻せば、戻せる
    spare = str(uuid.uuid4())
    run(OWNER, None, [("insert into field.beds (id, plan_id, block_id, seq, shape) values (%s, %s, %s, 9, %s)", (spare, plan, block, SHAPE))])
    start = snapshot()
    removed_bed = operation([("delete from field.beds where id = %s", (spare,))])
    moved_bed = operation([("update field.beds set seq = 5 where id = %s", (bed,))])
    c.execute("alter table field.beds add column check_extra text not null default ''")
    before, count = snapshot(), audit_count()
    a, b = undo(moved_bed), undo(removed_bed)
    expect(
        "操作のあとに表の列が変わったら、直した操作も消した操作も戻さずに知らせる",
        a["status"] == "schema" and a["tables"] == ["beds"] and b["status"] == "schema" and snapshot() == before and audit_count() == count,
    )
    c.execute("alter table field.beds drop column check_extra")
    a, b = undo(moved_bed), undo(removed_bed)
    expect("列を元に戻せば、戻せる", a["status"] == "done" and b["status"] == "done" and snapshot() == start)

    # 他人は戻せない
    try:
        undo(renamed, uid=OTHER)
        refused = False
    except Exception:
        refused = True
    expect("他人は、戻せない", refused)
    print("undo_op:", "all ok" if ok else "FAILED")
    return ok


SCHEMA_SQL = """
select 'column', table_name || '.' || column_name, data_type || ' null=' || is_nullable || ' default=' || coalesce(column_default, '') from information_schema.columns where table_schema = 'field'
union all select 'constraint', c.relname || '.' || con.conname, pg_get_constraintdef(con.oid) from pg_constraint con join pg_class c on c.oid = con.conrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'field'
union all select 'index', tablename || '.' || indexname, indexdef from pg_indexes where schemaname = 'field'
union all select 'policy', tablename || '.' || policyname, cmd || ' ' || roles::text || ' using=' || coalesce(qual, '') || ' check=' || coalesce(with_check, '') from pg_policies where schemaname = 'field'
union all select 'function', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', md5(pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'field'
union all select 'trigger', c.relname || '.' || t.tgname, pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'field' and not t.tgisinternal
union all select 'rls', c.relname, c.relrowsecurity::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'field' and c.relkind = 'r'
union all select 'grant', table_name || '.' || grantee, string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_schema = 'field' and grantee in ('anon', 'authenticated', 'PUBLIC') group by table_name, grantee
order by 1, 2
"""


def check_diary(c):
    """sql/diary.sql の関数を、本人と他人で呼んで確かめる。日記の画面の JS（app/diary.js の renamedHeadings、pickLabels）と
    同じ決まりを、DB の側（field.diary_save_day、diary.apply_labels）でも守っているか。本物の日記は使わず、ここで作る"""
    c.execute("insert into auth.users (id) values (%s), (%s) on conflict do nothing", (OWNER, OTHER))
    c.execute("insert into field.owners (user_id) values (%s) on conflict do nothing", (OWNER,))
    day = "2026-05-01"
    ok = True

    def expect(label, passed):
        nonlocal ok
        ok = ok and passed
        print(f"diary: {'ok  ' if passed else 'FAIL'} {label}")

    def as_user(uid, sql, args=()):
        with c.transaction():
            c.execute("select set_config('test.uid', %s, true)", (uid,))
            c.execute("set local role authenticated")
            return c.execute(sql, args).fetchone()

    def error_code(uid, sql, args=()):
        try:
            as_user(uid, sql, args)
        except psycopg.Error as e:
            return e.sqlstate
        return None

    def save(title, body, sections, tags=None, expected=None):
        # 画面と同じく、節は [{path, body, images}]、手で直したタグは {見出し: {種類: [...]}}
        sql = "select field.diary_save_day(%s, %s, %s, %s::jsonb, %s::jsonb, %s::timestamptz)"
        return as_user(OWNER, sql, (day, title, body, json.dumps(tags or {}), json.dumps(sections), expected))[0]

    def section(heading, text="", images=()):
        return {"path": [heading] if heading else [], "body": text, "images": list(images)}

    def labels():
        rows = c.execute("select array_to_string(path, ' > '), labels, tag_source, crops, work from diary.sections where entry_date = %s order by id", (day,))
        return {k: (lab, src, crops, work) for k, lab, src, crops, work in rows.fetchall()}

    # 本人のほかは、読むことも書くこともできない。表にも直接は届かない
    expect("他人は読めない", error_code(OTHER, "select field.diary_get_days('2026-01-01', '2026-12-31')") == "42501")
    expect("他人は書けない", error_code(OTHER, "select field.diary_save_day(%s, 't', 'b', '{}', '[]', null)", (day,)) == "42501")
    expect("本人も、表を直接は読めない", error_code(OWNER, "select count(*) from diary.days") == "42501")

    # 新しい日を保存すると、節ができる
    as_user(OWNER, "select field.diary_add_photo(%s, %s, null, null, 10, 10)", ("2026-05-01_01.jpg", day))
    body ="## トマト\n収穫した。\n\n## イチゴ\n![](images/2026-05-01_01.jpg)"
    first = save("題", body, [section("トマト", "収穫した。"), section("イチゴ", "", ["images/2026-05-01_01.jpg"])])
    ids = [r[0] for r in c.execute("select id from diary.sections where entry_date = %s order by id", (day,)).fetchall()]
    expect("保存すると、節が見出しの順にできる", ids == ["2026-05-01-01", "2026-05-01-02"])
    expect("新しい日なのに、前に読んだ日時を付けると止まる", error_code(OWNER, "select field.diary_save_day(%s, 't', 'b', '{}', '[]', now())", (day,)) == "FP002")
    expect("ほかの画面が先に保存していたら止まる", error_code(OWNER, "select field.diary_save_day(%s, 't', 'b', '{}', '[]', null)", (day,)) == "FP002")

    # Claude のタグを書いて節に写す（scripts/tags_apply.py と同じ流れ）
    ai = {"トマト": {"crops": ["トマト"], "work": ["収穫"]}, "イチゴ": {"crops": ["イチゴ"]}}
    c.execute("update diary.days set ai_tags = %s::jsonb where entry_date = %s", (json.dumps(ai), day))
    c.execute("select diary.apply_labels(%s)", (day,))
    got = labels()
    expect("Claude のタグが節に入り、印は claude", got["トマト"][:2] == (ai["トマト"], "claude"))
    expect("作物と作業は、diary-mcp が読む列にも写る", got["トマト"][2:] == (["トマト"], ["収穫"]))

    # 手で直した種類だけが Claude のタグに勝つ（app/diary.js の pickLabels と同じ）
    second = save("題", body, [section("トマト", "収穫した。"), section("イチゴ", "", ["images/2026-05-01_01.jpg"])],
                  tags={"トマト": {"work": ["除草"]}}, expected=first["updated_at"])
    got = labels()
    expect("手で直した種類はそれを、直していない種類は Claude のタグを使う", got["トマト"][:2] == ({"crops": ["トマト"], "work": ["除草"]}, "manual"))
    expect("手で直していない節は、Claude のタグのまま", got["イチゴ"][1] == "claude")
    expect("前の版が残る", c.execute("select count(*) from diary.day_history where entry_date = %s", (day,)).fetchone()[0] == 1)

    # 見出しの名前を 1 つ変えたら、手で直したタグも Claude のタグも引き継ぐ（app/diary.js の renamedHeadings と同じ）
    body = "## トマトの畝\n収穫した。\n\n## イチゴ\n![](images/2026-05-01_01.jpg)"
    third = save("題", body, [section("トマトの畝", "収穫した。"), section("イチゴ", "", ["images/2026-05-01_01.jpg"])],
                 tags={"トマト": {"work": ["除草"]}}, expected=second["updated_at"])
    got = labels()
    expect("名前を変えた見出しに、タグを引き継ぐ", got.get("トマトの畝", (None,))[:2] == ({"crops": ["トマト"], "work": ["除草"]}, "manual"))
    tags = c.execute("select tags, ai_tags from diary.days where entry_date = %s", (day,)).fetchone()
    expect("手で直したタグと Claude のタグの鍵も、新しい見出しに替わる", "トマトの畝" in tags[0] and "トマトの畝" in tags[1] and "トマト" not in tags[0])

    # 消えた見出し（2 つ）と増えた見出し（3 つ）の数が違えば、どれがどれか決められないので、引き継がない
    body = "## ジャガイモ\n植えた。\n\n## セロリ\n植えた。\n\n## ゴボウ\n植えた。"
    later = [section("ジャガイモ", "植えた。"), section("セロリ", "植えた。"), section("ゴボウ", "植えた。")]
    fourth = save("題", body, later,
                  tags={"トマトの畝": {"work": ["除草"]}}, expected=third["updated_at"])
    expect("見出しの数が合わないときは、なくなった見出しのタグを捨てる",
           c.execute("select tags from diary.days where entry_date = %s", (day,)).fetchone()[0] == {})
    expect("前の版でしか使っていない写真も消す", fourth["removed"] == ["2026-05-01_01.jpg"])

    # どこにも出てこない写真は、保存のときに消す
    as_user(OWNER, "select field.diary_add_photo(%s, %s, null, null, 10, 10)", ("2026-05-01_02.jpg", day))
    fifth = save("題", body, later, expected=fourth["updated_at"])
    expect("どこにも出てこない写真の名前を返して、行を消す", fifth["removed"] == ["2026-05-01_02.jpg"]
           and c.execute("select count(*) from diary.photos where name = '2026-05-01_02.jpg'").fetchone()[0] == 0)

    # 保存せずに閉じた書きかけの写真は消す。保存した本文に使われている写真と、ほかの日の写真は残す
    c.execute("update diary.days set body = body || %s where entry_date = %s", ("\n![](images/2026-05-01_03.jpg)", day))
    for name, on in (("2026-05-01_03.jpg", day), ("2026-05-01_04.jpg", day), ("2026-05-02_01.jpg", "2026-05-02")):
        as_user(OWNER, "select field.diary_add_photo(%s, %s, null, null, 10, 10)", (name, on))
    dropped = as_user(OWNER, "select field.diary_drop_photos(%s, %s)",
                      (day, ["2026-05-01_03.jpg", "2026-05-01_04.jpg", "2026-05-02_01.jpg"]))[0]
    expect("書きかけの写真だけを消して、その名前を返す", dropped == ["2026-05-01_04.jpg"]
           and c.execute("select count(*) from diary.photos where name in ('2026-05-01_03.jpg', '2026-05-02_01.jpg')").fetchone()[0] == 2)

    # 書きかけ: 端末ごと・日ごとに 1 つ置き換わり、保存した日記と同じものは返さない。他人は読み書きできない
    put = "select field.diary_put_draft(%s, %s, %s, %s, %s, null)"
    drafts = lambda: [(d["device"], d["date"], d["body"]) for d in as_user(OWNER, "select field.diary_drafts(%s, %s)", (day, "2026-05-31"))[0]]
    as_user(OWNER, put, ("pc", "Windows", day, "題", "一回目"))
    as_user(OWNER, put, ("pc", "Windows", day, "題", "二回目"))
    as_user(OWNER, put, ("phone", "Android", "2026-05-03", "", "新しい日"))
    expect("書きかけは端末と日ごとに置き換わる", drafts() == [("pc", day, "二回目"), ("phone", "2026-05-03", "新しい日")])
    saved_body = c.execute("select body from diary.days where entry_date = %s", (day,)).fetchone()[0]
    as_user(OWNER, put, ("pc", "Windows", day, "題", saved_body))
    as_user(OWNER, put, ("tablet", "iPad", "2026-05-04", "", ""))
    expect("保存した日記と同じ書きかけと、何も書いていない新しい日の書きかけは返さない", drafts() == [("phone", "2026-05-03", "新しい日")])
    as_user(OWNER, "select field.diary_drop_draft(%s, %s)", ("phone", "2026-05-03"))
    expect("書きかけを消す", c.execute("select count(*) from diary.drafts where device = 'phone'").fetchone()[0] == 0)
    expect("他人は書きかけを置けない", error_code(OTHER, put, ("x", "", day, "", "b")) == "42501")
    expect("他人は書きかけを読めない", error_code(OTHER, "select field.diary_drafts(%s, %s)", (day, day)) == "42501")
    expect("他人は書きかけを消せない", error_code(OTHER, "select field.diary_drop_draft(%s, %s)", ("pc", day)) == "42501")
    expect("本人も、書きかけの表を直接は読めない", error_code(OWNER, "select count(*) from diary.drafts") == "42501")

    # ほかの端末の書きかけに使われている写真は、保存のときも、閉じたときの片付けでも消さない。書きかけが消えたら消せる
    as_user(OWNER, "select field.diary_add_photo(%s, %s, null, null, 10, 10)", ("2026-05-01_05.jpg", day))
    as_user(OWNER, put, ("phone", "Android", day, "", "![](images/2026-05-01_05.jpg)"))
    current = c.execute("select title, body, updated_at from diary.days where entry_date = %s", (day,)).fetchone()
    with_draft = save(current[0], current[1], later, expected=current[2].isoformat())
    expect("ほかの端末の書きかけの写真は、保存の片付けで消さない", "2026-05-01_05.jpg" not in with_draft["removed"]
           and c.execute("select count(*) from diary.photos where name = '2026-05-01_05.jpg'").fetchone()[0] == 1)
    kept = as_user(OWNER, "select field.diary_drop_photos(%s, %s)", (day, ["2026-05-01_05.jpg"]))[0]
    expect("ほかの端末の書きかけの写真は、閉じたときの片付けでも消さない", kept == [])
    as_user(OWNER, "select field.diary_drop_draft(%s, %s)", ("phone", day))
    gone = as_user(OWNER, "select field.diary_drop_photos(%s, %s)", (day, ["2026-05-01_05.jpg"]))[0]
    expect("書きかけが消えたら、その写真を消せる", gone == ["2026-05-01_05.jpg"])

    # 区画で絞ると、区画の中の作付を指す節も出る（区画の詳細と同じ範囲）
    field = c.execute("insert into field.fields (name) values ('日記の試験') returning id").fetchone()[0]
    plan = c.execute("insert into field.plans (field_id, name) values (%s, 'p') returning id", (field,)).fetchone()[0]
    zone = c.execute("insert into field.zones (plan_id, kind, name, shape) values (%s, 'tillable', 'z', %s) returning id", (plan, SHAPE)).fetchone()[0]
    block = c.execute("insert into field.blocks (plan_id, zone_id, name, shape) values (%s, %s, '区画1', %s) returning id", (plan, zone, SHAPE)).fetchone()[0]
    bed = c.execute("insert into field.beds (plan_id, block_id, seq, shape) values (%s, %s, 1, %s) returning id", (plan, block, SHAPE)).fetchone()[0]
    planting = c.execute("insert into field.plantings (plan_id, bed_id, seq, crop_name) values (%s, %s, 1, 'ジャガイモ') returning id", (plan, bed)).fetchone()[0]
    target = {"ジャガイモ": {"targets": [{"kind": "planting", "id": str(planting), "label": "区画1 畝1 ジャガイモ"}]}}
    c.execute("update diary.days set ai_tags = %s::jsonb where entry_date = %s", (json.dumps(target), day))
    c.execute("select diary.apply_labels(%s)", (day,))
    found = as_user(OWNER, "select field.diary_tag_sections(%s::jsonb, false, 10, 0)",
                    (json.dumps([{"kind": "targets", "id": str(block), "target_kind": "block"}]),))[0]
    expect("区画で絞ると、中の作付を指す節が出る", [s["path"] for s in found["sections"]] == [["ジャガイモ"]])
    none = as_user(OWNER, "select field.diary_tag_sections(%s::jsonb, false, 10, 0)",
                   (json.dumps([{"kind": "targets", "id": str(block)}]),))[0]
    expect("区画の印がなければ、作付を指す節は出ない", none["total"] == 0)

    # 題も本文も空なら、その日を消す
    sixth = save("", "", [], expected=with_draft["updated_at"])
    expect("題も本文も空なら、日と節を消す", sixth["updated_at"] is None
           and c.execute("select count(*) from diary.sections where entry_date = %s", (day,)).fetchone()[0] == 0)
    print("diary:", "all ok" if ok else "FAILED")
    return ok


def dump(c, out):
    rows = c.execute(SCHEMA_SQL).fetchall()
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(" | ".join(str(x) for x in r) + "\n")
    print(f"dumped {len(rows)} schema rows to {out}")


if __name__ == "__main__":
    main()
