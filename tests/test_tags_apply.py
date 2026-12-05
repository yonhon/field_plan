"""scripts/tags_apply.py の確かめ方のテスト。実行: python -m unittest discover tests
本物の日記は使わない。日も見出しも言葉も、ここで作ったもの。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from tags_apply import check_tags  # noqa: E402

EXPORT = {
    "vocab": {
        "crops": [{"name": "トマト"}, {"name": "イチゴ"}],
        "work": [{"name": "収穫"}],
        "topic": [{"name": "視察"}],
        "subject": [{"name": "株"}],
        "use": [{"name": "記事向き"}, {"name": "記録向き"}],
    },
    "days": [{"date": "2000-01-02", "updated_at": "x", "sections": [{"key": ""}, {"key": "畑 > トマト"}]}],
    "photos": [{"name": "2000-01-02_01.jpg"}],
    "targets": [{"kind": "planting", "id": "p1", "label": "区画1 畝1 トマト"}, {"kind": "block", "id": "b1", "label": "区画1"}],
}


class CheckTags(unittest.TestCase):
    def test_ok_drops_empty_kinds(self):
        tags = {
            "days": {"2000-01-02": {"": {}, "畑 > トマト": {"crops": ["トマト", "トマト"], "work": ["収穫"], "issues": [], "targets": ["p1", "b1", "p1"]}}},
            "photos": {"2000-01-02_01.jpg": {"crops": ["トマト"], "subject": ["株"], "use": "記事向き", "stage": []}},
        }
        days, photos, errors = check_tags(EXPORT, tags)
        self.assertEqual(errors, [])
        self.assertEqual(days, {"2000-01-02": {"畑 > トマト": {"crops": ["トマト"], "work": ["収穫"], "targets": [
            {"kind": "planting", "id": "p1", "label": "区画1 畝1 トマト"}, {"kind": "block", "id": "b1", "label": "区画1"}]}}})
        self.assertEqual(photos, {"2000-01-02_01.jpg": {"crops": ["トマト"], "subject": ["株"], "use": "記事向き"}})

    def test_errors(self):
        tags = {
            "days": {
                "2000-01-02": {"畑 > トマト": {"crops": ["ゴボウ"], "subject": ["株"], "targets": ["p9"]}, "ない見出し": {}},
                "2000-01-03": {},
            },
            "photos": {"2000-01-02_01.jpg": {"use": "すてき"}, "2000-01-02_09.jpg": {}},
        }
        _, _, errors = check_tags(EXPORT, tags)
        text = "\n".join(errors)
        for expected in ["取り出した日にありません", "節のタグがありません", "その日にない見出し", "一覧にない語 ['ゴボウ']",
                         "節に付けられない種類 ['subject']", "対象の候補にない ID ['p9']", "use の一覧にない語", "取り出した写真にありません"]:
            self.assertIn(expected, text)

    def test_missing_photo(self):
        _, _, errors = check_tags(EXPORT, {"days": {}, "photos": {}})
        self.assertEqual(errors, ["写真のタグがありません ['2000-01-02_01.jpg']"])


if __name__ == "__main__":
    unittest.main()
