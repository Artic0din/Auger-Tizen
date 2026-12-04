#!/usr/bin/env python3

import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("check_doc_links", Path(__file__).resolve().parent / "check-doc-links.py")
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


class CheckDocLinksTest(unittest.TestCase):
    def test_valid_links_and_anchors_pass(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "docs").mkdir()
            (root / "docs" / "guide.md").write_text("# Main Guide\n\n## Sub Section\n", encoding="utf-8")
            (root / "README.md").write_text(
                "See [guide](docs/guide.md#sub-section) and [external](https://example.com).\n"
                "Inline code `[missing](nope.md)` is ignored.\n",
                encoding="utf-8",
            )
            self.assertEqual([], checker.check_root(root))

    def test_missing_file_and_missing_anchor_fail(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "a.md").write_text("# Title\n\nSee [gone](missing.md) and [bad](#nope).\n", encoding="utf-8")
            errors = checker.check_root(root)
            self.assertEqual(2, len(errors))
            self.assertIn("broken link 'missing.md'", errors[0])
            self.assertIn("broken anchor '#nope'", errors[1])


if __name__ == "__main__":
    unittest.main()
