"""Claude Code が付けた日記のタグを DB に書く（docs/diary-tags.md の 5 章）。

tags_export.py で取り出したフォルダーに、Claude が tags.json を書き、本人の了解をもらってから、これで DB に書く。
--write を付けないときは、確かめるだけで書かない。

tags.json の形:
    {
      "days": {"2026-11-07": {"見出し > 小見出し": {"crops": [...], "work": [...], "place": [...],
                                                  "issues": [...], "stage": [...], "topic": [...],
                                                  "targets": ["<作付か区画の ID>", ...]}}},
      "photos": {"2026-11-07_01.jpg": {"crops": [...], "issues": [...], "stage": [...], "subject": [...], "use": "記事向き"}}
    }
空の種類は書かなくてよい。言葉は、取り出したときの一覧（export.json の vocab）にあるものだけ使える。
targets（対象）は、取り出したときの候補（export.json の targets）の ID。DB には {kind, id, label} の形で書く。
日は、取り出したときの節をすべて書く（タグのない節は {}）。

書くもの: diary.days の ai_tags と ai_tagged_at（そのあと diary.apply_labels で節のタグを作り直す）、diary.photos の tags と tagged_at。
手で直したタグ（diary.days.tags）には触らない。取り出したあとに保存し直された日は書かずに残す（次の回で付け直す）。

使い方:
    python scripts/tags_apply.py <取り出したフォルダー>            # 確かめるだけ
    python scripts/tags_apply.py <取り出したフォルダー> --write    # DB に書く
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

SECTION_KINDS = ("crops", "work", "place", "issues", "stage", "topic")
TARGETS = "targets"
PHOTO_LIST_KINDS = ("crops", "issues", "stage", "subject")


def check_tags(export: dict, tags: dict) -> tuple[dict, dict, list[str]]:
    """tags.json を、取り出したときの節と言葉の一覧で確かめる。空の種類を除いた日と写真のタグと、誤りの一覧を返す。"""
    vocab = {kind: {item["name"] for item in items} for kind, items in export["vocab"].items()}
    errors: list[str] = []

    def words(where: str, kind: str, value: object) -> list[str]:
        if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
            errors.append(f"{where}: {kind} は語の並びにしてください")
            return []
        unknown = [v for v in value if v not in vocab.get(kind, set())]
        if unknown:
            errors.append(f"{where}: {kind} の一覧にない語 {unknown}")
        return list(dict.fromkeys(value))

    candidates = {item["id"]: item for item in export.get("targets", [])}

    def targets(where: str, value: object) -> list[dict]:
        if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
            errors.append(f"{where}: targets は ID の並びにしてください")
            return []
        unknown = [v for v in value if v not in candidates]
        if unknown:
            errors.append(f"{where}: 対象の候補にない ID {unknown}")
        return [{"kind": candidates[v]["kind"], "id": v, "label": candidates[v]["label"]} for v in dict.fromkeys(value) if v in candidates]

    exported = {day["date"]: day for day in export["days"]}
    days: dict[str, dict] = {}
    for date, sections in (tags.get("days") or {}).items():
        day = exported.get(date)
        if not day:
            errors.append(f"{date}: 取り出した日にありません")
            continue
        keys = [section["key"] for section in day["sections"]]
        missing = [key for key in keys if key not in sections]
        extra = [key for key in sections if key not in keys]
        if missing:
            errors.append(f"{date}: 節のタグがありません {missing}")
        if extra:
            errors.append(f"{date}: その日にない見出し {extra}")
        result = {}
        for key in keys:
            labels = sections.get(key) or {}
            wrong = [kind for kind in labels if kind not in (*SECTION_KINDS, TARGETS)]
            if wrong:
                errors.append(f"{date} {key!r}: 節に付けられない種類 {wrong}")
            picked = {kind: words(f"{date} {key!r}", kind, labels[kind]) for kind in SECTION_KINDS if labels.get(kind)}
            if labels.get(TARGETS):
                picked[TARGETS] = targets(f"{date} {key!r}", labels[TARGETS])
            if picked:
                result[key] = picked
        days[date] = result

    exported_photos = {photo["name"] for photo in export["photos"]}
    photos: dict[str, dict] = {}
    for name, labels in (tags.get("photos") or {}).items():
        if name not in exported_photos:
            errors.append(f"{name}: 取り出した写真にありません")
            continue
        wrong = [kind for kind in labels if kind not in (*PHOTO_LIST_KINDS, "use")]
        if wrong:
            errors.append(f"{name}: 写真に付けられない種類 {wrong}")
        picked = {kind: words(name, kind, labels[kind]) for kind in PHOTO_LIST_KINDS if labels.get(kind)}
        use = labels.get("use")
        if use is not None:
            if use not in vocab.get("use", set()):
                errors.append(f"{name}: use の一覧にない語 {use!r}")
            picked["use"] = use
        photos[name] = picked
    missing_photos = sorted(exported_photos - set(photos))
    if missing_photos:
        errors.append(f"写真のタグがありません {missing_photos}")
    return days, photos, errors


def write(conn, export: dict, days: dict, photos: dict) -> tuple[list[str], list[str]]:
    """DB に書く。書いた日と、保存し直されていて書かなかった日を返す。"""
    exported = {day["date"]: day for day in export["days"]}
    written, skipped = [], []
    for date, labels in days.items():
        updated = conn.execute(
            """
            update diary.days set ai_tags = %s, ai_tagged_at = clock_timestamp()
            where entry_date = %s and updated_at = %s
            returning entry_date
            """,
            (json.dumps(labels, ensure_ascii=False), date, exported[date]["updated_at"]),
        ).fetchone()
        if updated:
            conn.execute("select diary.apply_labels(%s)", (date,))
            written.append(date)
        else:
            skipped.append(date)
    for name, labels in photos.items():
        conn.execute(
            "update diary.photos set tags = %s, tagged_at = clock_timestamp() where name = %s",
            (json.dumps(labels, ensure_ascii=False), name),
        )
    return written, skipped


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--write", action="store_true", help="DB に書く")
    args = parser.parse_args()
    export = json.loads((args.folder / "export.json").read_text(encoding="utf-8"))
    tags = json.loads((args.folder / "tags.json").read_text(encoding="utf-8"))
    days, photos, errors = check_tags(export, tags)
    if errors:
        print("\n".join(errors))
        sys.exit(f"誤りが {len(errors)} 件あります。書きません")
    sections = sum(len(day) for day in days.values())
    print(f"日 {len(days)}（タグのある節 {sections}）、写真 {len(photos)} 枚。誤りはありません")
    if not args.write:
        print("確かめただけです。書くときは --write を付けます")
        return

    import psycopg

    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from photo_store import db_url

    with psycopg.connect(db_url()) as conn:
        written, skipped = write(conn, export, days, photos)
    print(f"書きました: 日 {len(written)}、写真 {len(photos)} 枚")
    if skipped:
        print(f"取り出したあとに保存し直されていたので、書かなかった日: {', '.join(skipped)}（次の回で付け直します）")


if __name__ == "__main__":
    main()
