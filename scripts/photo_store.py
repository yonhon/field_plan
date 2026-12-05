"""日記のタグ付け（tags_export.py、tags_apply.py）が使う、DB の接続先と、写真の置き場（非公開の diary-photos）からの取り出し。

置き場の中の並び: <年度>/photos/<名前>.jpg（短辺 1080 ピクセル、品質 85 の JPEG。1 種類だけ）。
写真は field_plan の画面から上げる。ここは、タグを付けるために写真を取り出す（scripts/tags_export.py）ときに使う。

DB の接続先は環境変数 SUPABASE_DB_URL（ほかのスクリプトと同じ）。
写真の置き場には Supabase の service_role キーが要る。環境変数 SUPABASE_SERVICE_ROLE_KEY を使い、
なければ Supabase CLI（bun x supabase、ログイン済み）から取得する。キーはファイルに保存しない。
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request

BUCKET = "diary-photos"
FISCAL_START_MONTH = 4


def db_url() -> str:
    url = os.getenv("SUPABASE_DB_URL")
    if not url:
        sys.exit("環境変数 SUPABASE_DB_URL が未設定です（Supabase の管理画面の「Connect」の接続文字列）")
    return url


def project_ref() -> str:
    m = re.search(r"postgres\.([a-z0-9]{20})[:@]|@db\.([a-z0-9]{20})\.supabase\.co", db_url())
    if not m:
        sys.exit("SUPABASE_DB_URL からプロジェクト参照 ID を読み取れません")
    return m.group(1) or m.group(2)


def service_key(ref: str) -> str:
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    if key:
        return key
    bun = shutil.which("bun")
    if not bun:
        sys.exit("SUPABASE_SERVICE_ROLE_KEY が未設定で、bun も見つかりません")
    out = subprocess.run(
        [bun, "x", "supabase", "projects", "api-keys", "--project-ref", ref, "-o", "json"],
        capture_output=True, text=True, encoding="utf-8",
    )
    try:
        keys = json.loads(out.stdout)
        return next(k["api_key"] for k in keys if k.get("name") == "service_role")
    except (ValueError, StopIteration, KeyError):
        sys.exit("Supabase CLI からキーを取得できません。bun x supabase login を実行してください")


def fiscal_year(day: str) -> int:
    year, month = int(day[:4]), int(day[5:7])
    return year if month >= FISCAL_START_MONTH else year - 1


def photo_path(name: str) -> str:
    """写真の名前（<日付>_<番号>.jpg）を、置き場の中の場所にする。"""
    return f"{fiscal_year(name[:10])}/photos/{name}"


class Storage:
    def __init__(self, ref: str, key: str) -> None:
        self.base = f"https://{ref}.supabase.co/storage/v1"
        self.headers = {"Authorization": f"Bearer {key}", "apikey": key}

    def download(self, path: str) -> bytes:
        req = urllib.request.Request(f"{self.base}/object/{BUCKET}/{urllib.parse.quote(path)}", headers=self.headers)
        with urllib.request.urlopen(req, timeout=120) as res:
            return res.read()
