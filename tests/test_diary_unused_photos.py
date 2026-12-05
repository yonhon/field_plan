"""scripts/diary_unused_photos.py の分け方を、作った写真の一覧で確かめる（DB は使わない）。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from diary_unused_photos import classify, used_names  # noqa: E402


def photo(name):
    return {"name": name, "date": name[:10], "uploaded_at": "", "original_name": ""}


class ClassifyTest(unittest.TestCase):
    def test_used_names(self):
        body = "文\n![](images/2026-05-01_01.jpg)\n![写真](images/2026-05-01_02.jpg) と images/x.png"
        self.assertEqual(used_names([body, None]), {"2026-05-01_01.jpg", "2026-05-01_02.jpg"})

    def test_classify(self):
        photos = [photo("2026-05-01_01.jpg"), photo("2026-05-01_02.jpg"), photo("2026-05-01_03.jpg"), photo("2026-05-01_04.jpg")]
        bodies = ["![](images/2026-05-01_01.jpg)", "書きかけ ![](images/2026-05-01_02.jpg)"]
        history = ["![](images/2026-05-01_03.jpg)"]
        files = ["2026/photos/2026-05-01_01.jpg", "2026/photos/2026-05-01_02.jpg", "2026/photos/2026-05-01_03.jpg", "2026/photos/2026-05-01_09.jpg"]
        result = classify(photos, bodies, history, files)
        # 本文と書きかけに出てくる写真は使われている。前の版にだけあるものは、そう添えて出す
        self.assertEqual(
            [(p["name"], p["in_history"]) for p in result["unused"]],
            [("2026-05-01_03.jpg", True), ("2026-05-01_04.jpg", False)],
        )
        self.assertEqual(result["orphan_files"], ["2026/photos/2026-05-01_09.jpg"])
        self.assertEqual(result["missing_files"], ["2026-05-01_04.jpg"])


if __name__ == "__main__":
    unittest.main()
