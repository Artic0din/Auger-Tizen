#!/usr/bin/env python3

import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location(
    "check_doc_links", Path(__file__).resolve().parent / "check-doc-links.py"
)
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


class CheckDocLinksTest(unittest.TestCase):
    def test_valid_links_and_anchors_pass(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "docs").mkdir()
            (root / "docs" / "guide(v2).md").write_text(
                "Main\nGuide\n============\n\n## Sub  Section\n\n### `workflow_run`\n",
                encoding="utf-8",
            )
            (root / "README.md").write_text(
                "See [guide](docs/guide(v2).md?plain=1#sub--section), [setext][ref],\n"
                "[code-heading](docs/guide(v2).md#workflow_run),\n"
                "[external](HTTPS://example.com), [bad-ipv6](https://[bad), [proto](//cdn.example.com/x), and [tel](tel:+123).\n"
                "Inline code `example `` [missing](nope.md) end` is ignored.\n\n"
                "````md\n"
                "```\n"
                "[inside-nested-fence](missing.md)\n"
                "```\n"
                "````\n\n"
                "[ref]: docs/guide(v2).md#main-guide\n",
                encoding="utf-8",
            )
            self.assertEqual([], checker.check_root(root))

    def test_missing_file_reference_escape_and_anchor_fail_without_leaking_queries(
        self,
    ):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "a.md").write_text(
                "# Title\n\n"
                "See [gone](missing.md?token=SECRET123), [bad](#secret-anchor), [ref][dead], and [out](../outside.md#h).\n\n"
                "[dead]: missing-ref.md\n",
                encoding="utf-8",
            )
            errors = checker.check_root(root)
            self.assertEqual(4, len(errors))
            self.assertTrue(any("broken link ('missing.md')" in e for e in errors))
            self.assertTrue(any("broken anchor in 'a.md'" in e for e in errors))
            self.assertTrue(any("broken link ('missing-ref.md')" in e for e in errors))
            self.assertTrue(any("escapes repository root" in e for e in errors))
            for err in errors:
                self.assertNotIn("SECRET123", err)
                self.assertNotIn("secret-anchor", err)


if __name__ == "__main__":
    unittest.main()
