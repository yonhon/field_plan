"""日記の写真のうち、使われていないものを見つけて一覧にする。読むだけで、何も消さない。

使われていない写真は、保存したときと「やめる」で閉じたときに、その日の分だけ画面が片付ける。
開いていない日まで自動で片付ける処理は、バグで必要な写真を消しても気づけないので作らない（docs/decisions.md）。
この道具で、片付けから漏れてたまっていないかを確かめる。消すのは、一覧を見て確かめてから、手で行う。

出すもの:
- 使われていない写真: diary.photos にあるが、どの日の本文にも、どの端末の書きかけにも出てこない写真。
  前の版（diary.day_history）にだけ出てくるものは、そう添える
- 一覧にないファイル: 置き場（diary-photos）にあるが、diary.photos に行がないファイル（上げている途中で落ちた写真など）
- ファイルのない写真: diary.photos に行があるが、置き場にファイルがない写真

実行: python scripts/diary_unused_photos.py（環境変数 SUPABASE_DB_URL が要る。docs/development.md の「使われていない写真を探す」）
"""

from __future__ import annotations

import re
import sys

import photo_store

IMAGE = re.compile(r"images/([^)\s\"']+\.jpg)")


def used_names(bodies: list[str]) -> set[str]:
    """本文の中の写真（images/<名前>.jpg）の名前。"""
    return {name for body in bodies for name in IMAGE.findall(body or "")}


def classify(photos: list[dict], bodies: list[str], history: list[str], files: list[str]) -> dict:
    """写真の行、本文と書きかけ、前の版、置き場のファイルの場所から、使われていないものを分ける。

    photos は {name, date, uploaded_at, original_name}、files は置き場の中の場所（<年度>/photos/<名前>）。
    """
    used = used_names(bodies)
    old = used_names(history)
    names = {photo["name"] for photo in photos}
    stored = {path.rsplit("/", 1)[-1]: path for path in files}
    unused = [{**photo, "in_history": photo["name"] in old} for photo in photos if photo["name"] not in used]
    return {
        "unused": sorted(unused, key=lambda photo: photo["name"]),
        "orphan_files": sorted(path for name, path in stored.items() if name not in names),
        "missing_files": sorted(name for name in names if name not in stored),
    }


def main() -> int:
    import psycopg

    with psycopg.connect(photo_store.db_url()) as c:
        photos = [
            {"name": r[0], "date": str(r[1]), "uploaded_at": r[2].isoformat() if r[2] else "", "original_name": r[3] or ""}
            for r in c.execute("select name, entry_date, uploaded_at, original_name from diary.photos order by name")
        ]
        bodies = [r[0] for r in c.execute("select body from diary.days union all select body from diary.drafts")]
        history = [r[0] for r in c.execute("select body from diary.day_history")]
        files = [r[0] for r in c.execute("select name from storage.objects where bucket_id = %s", (photo_store.BUCKET,))]
    result = classify(photos, bodies, history, files)

    print(f"写真 {len(photos)} 枚、置き場のファイル {len(files)} 個")
    print(f"使われていない写真: {len(result['unused'])} 枚")
    for photo in result["unused"]:
        note = "（前の版にだけある）" if photo["in_history"] else ""
        print(f"  {photo['name']}  上げた {photo['uploaded_at'][:16]}  元 {photo['original_name']}{note}")
    print(f"一覧にないファイル: {len(result['orphan_files'])} 個")
    for path in result["orphan_files"]:
        print(f"  {path}")
    print(f"ファイルのない写真: {len(result['missing_files'])} 枚")
    for name in result["missing_files"]:
        print(f"  {name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
