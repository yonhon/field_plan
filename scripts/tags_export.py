"""日記のタグを Claude Code が付けるために、まだ付けていない日と写真を取り出す（docs/diary-tags.md の 5 章）。

取り出すもの（--out のフォルダーに書く。リポジトリの外に置くこと。日記の中身なので）:
    export.json   言葉の一覧（種類ごと、note 付き）、日（節ごとの本文と写真の名前、updated_at）、写真の一覧、
                  「対象」の候補（各圃場の実際に使うプランの区画と作付）と、期間内の作業の記録
    photos/       写真（置き場から取り出した JPEG）

まだ付けていない日: ai_tagged_at が空か、updated_at より前の日。--all を付けると、付けた日も取り出す。
まだ付けていない写真: tagged_at が空で、取り出した期間の日の本文に出てくる写真。--all を付けると、付けた写真も。

使い方:
    python scripts/tags_export.py --from 2026-10-01 --to 2026-11-30 --out <作業用のフォルダー>
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date, datetime
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parent))
from photo_store import Storage, db_url, photo_path, project_ref, service_key  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def text(value: object) -> str | None:
    return value.isoformat() if isinstance(value, (date, datetime)) else value


def export(conn: psycopg.Connection, start: str, end: str, everything: bool) -> dict:
    vocab: dict[str, list[dict]] = {}
    for kind, name, note in conn.execute("select kind, name, note from diary.tag_words order by kind, sort, name"):
        vocab.setdefault(kind, []).append({"name": name, "note": note} if note else {"name": name})

    days = []
    rows = conn.execute(
        """
        select entry_date, title, updated_at, tags
        from diary.days
        where entry_date between %s and %s
          and (%s or ai_tagged_at is null or ai_tagged_at < updated_at)
        order by entry_date
        """,
        (start, end, everything),
    ).fetchall()
    for day, title, updated_at, manual in rows:
        sections = [
            {"key": " > ".join(path), "path": path, "body": body, "images": images}
            for path, body, images in conn.execute(
                "select path, body, images from diary.sections where entry_date = %s order by id", (day,)
            )
        ]
        days.append({"date": text(day), "title": title, "updated_at": text(updated_at), "manual": manual, "sections": sections})

    photos = [
        {"name": name, "date": text(day), "taken_at": text(taken_at)}
        for name, day, taken_at in conn.execute(
            """
            select p.name, p.entry_date, p.taken_at
            from diary.photos p
            join diary.days d on strpos(d.body, 'images/' || p.name) > 0
            where d.entry_date between %s and %s and (%s or p.tagged_at is null)
            order by p.name
            """,
            (start, end, everything),
        )
    ]
    return {
        "exported_at": datetime.now().astimezone().isoformat(), "from": start, "to": end,
        "vocab": vocab, "days": days, "photos": photos, "targets": targets(conn), "logs": logs(conn, start, end),
    }


def targets(conn: psycopg.Connection) -> list[dict]:
    """「対象」の候補。各圃場の実際に使うプランの区画と作付。表示名は field_plan の記録（app/logs.js）と同じ形。"""
    found = []
    for block_id, field, name, start, end in conn.execute(
        """
        select b.id, f.name, b.name, b.start_date, b.end_date
        from field.fields f join field.blocks b on b.plan_id = f.active_plan_id
        order by f.name, b.name
        """
    ):
        found.append({"kind": "block", "id": str(block_id), "field": field, "label": name, "start": text(start), "end": text(end)})
    for planting_id, field, block, seq, crop, start, removed in conn.execute(
        """
        select p.id, f.name, b.name, bd.seq, p.crop_name, bd.start_date, bd.removed_on
        from field.fields f
        join field.plantings p on p.plan_id = f.active_plan_id
        join field.beds bd on bd.id = p.bed_id
        join field.blocks b on b.id = bd.block_id
        order by f.name, b.name, bd.seq, p.seq
        """
    ):
        found.append({
            "kind": "planting", "id": str(planting_id), "field": field, "label": f"{block} 畝{seq} {crop or ''}".strip(),
            "crop": crop, "bed_start": text(start), "bed_removed": text(removed),
        })
    return found


def logs(conn: psycopg.Connection, start: str, end: str) -> list[dict]:
    """期間内の作業の記録（どの作付に、何をしたか）。「対象」を決める手がかり。"""
    return [
        {"date": text(day), "end_date": text(end_date), "field": field, "work_type": work_type, "note": note,
         "targets": [{"planting": t[0], "block": t[1], "label": t[2]} for t in (targets_ or []) if any(t)]}
        for day, end_date, field, work_type, note, targets_ in conn.execute(
            """
            select w.date, w.end_date, f.name, w.work_type, w.note,
                   array_agg(array[t.planting_id::text, t.block_id::text, t.label] order by t.label)
            from field.work_logs w
            join field.fields f on f.id = w.field_id
            left join field.work_log_targets t on t.log_id = w.id
            where w.date <= %s and coalesce(w.end_date, w.date) >= (%s::date - 30)
            group by w.id, f.name
            order by w.date
            """,
            (end, start),
        )
    ]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--from", dest="start", default="2000-01-01")
    parser.add_argument("--to", dest="end", default="2999-12-31")
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--all", action="store_true", help="付けた日と写真も取り出す（付け直すとき）")
    args = parser.parse_args()
    if args.out.resolve().is_relative_to(ROOT):
        sys.exit("--out はリポジトリの外にしてください（日記の中身を書き出すため）")

    with psycopg.connect(db_url()) as conn:
        data = export(conn, args.start, args.end, args.all)

    folder = args.out / "photos"
    folder.mkdir(parents=True, exist_ok=True)
    if data["photos"]:
        ref = project_ref()
        storage = Storage(ref, service_key(ref))
        for photo in data["photos"]:
            target = folder / photo["name"]
            if not target.exists():
                target.write_bytes(storage.download(photo_path(photo["name"])))
    (args.out / "export.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    sections = sum(len(day["sections"]) for day in data["days"])
    print(f"日 {len(data['days'])}（節 {sections}）、写真 {len(data['photos'])} 枚を {args.out} に取り出しました")


if __name__ == "__main__":
    main()
