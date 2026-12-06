#!/usr/bin/env python3

import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "check_features_issues",
    Path(__file__).resolve().parent / "check-features-issues.py",
)
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


def issue(number: int, *labels: str) -> dict:
    return {
        "number": number,
        "labels": [{"name": label} for label in labels],
    }


class CheckFeaturesIssuesTest(unittest.TestCase):
    def test_stale_row_reference_to_closed_issue_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            features = Path(tmp) / "FEATURES.md"
            features.write_text(
                "| Feature | Tizen | Apple | Android | Notes |\n"
                "| --- | --- | --- | --- | --- |\n"
                "| Trailers | 🟡 | ✅ | ✅ | #1072 still open |\n"
                "| Something shipped | ✅ | ✅ | ✅ | was #999 |\n",
                encoding="utf-8",
            )
            stale, warnings = checker.check_features_md(
                features, [issue(1072, "parity")]
            )
            self.assertEqual(
                ["FEATURES.md:4 (✅) references closed issue #999"],
                stale,
            )
            self.assertEqual([], warnings)

    def test_open_parity_issue_missing_from_features_warns(self):
        with tempfile.TemporaryDirectory() as tmp:
            features = Path(tmp) / "FEATURES.md"
            features.write_text(
                "| Feature | Tizen | Apple | Android | Notes |\n"
                "| --- | --- | --- | --- | --- |\n"
                "| Trailers | 🟡 | ✅ | ✅ | #1072 |\n",
                encoding="utf-8",
            )
            stale, warnings = checker.check_features_md(
                features, [issue(1072, "parity"), issue(42, "parity")]
            )
            self.assertEqual([], stale)
            self.assertEqual(
                ["Open parity issue #42 is not referenced in FEATURES.md"],
                warnings,
            )

    def test_summary_tracking_line_rejects_closed_issue(self):
        with tempfile.TemporaryDirectory() as tmp:
            features = Path(tmp) / "FEATURES.md"
            features.write_text(
                "Remaining gaps are tracked as open issues #10–#12.\n",
                encoding="utf-8",
            )
            stale, warnings = checker.check_features_md(
                features, [issue(10), issue(11)]
            )
            self.assertEqual(
                ["FEATURES.md:1 (summary) references closed issue #12"],
                stale,
            )
            self.assertEqual([], warnings)

    def test_main_exits_nonzero_on_stale_refs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            features = root / "FEATURES.md"
            features.write_text(
                "| Feature | Tizen | Notes |\n| --- | --- | --- |\n| X | 🚧 | #7 |\n",
                encoding="utf-8",
            )
            issues_json = root / "issues.json"
            issues_json.write_text(json.dumps([issue(8)]), encoding="utf-8")
            self.assertEqual(
                1,
                checker.main(
                    ["--features", str(features), "--issues-json", str(issues_json)]
                ),
            )

    def test_closing_keywords_from_pr_body(self):
        self.assertEqual(
            {1072, 42}, checker.closing_issue_numbers("Closes #1072\nFixes #42\n")
        )
        self.assertEqual(set(), checker.closing_issue_numbers("Related issue: #99\n"))

    def test_issue_closed_by_pr_body_is_treated_as_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            features = root / "FEATURES.md"
            features.write_text(
                "| Feature | Tizen | Apple | Android | Notes |\n"
                "| --- | --- | --- | --- | --- |\n"
                "| Trailers | 🟡 | ✅ | ✅ | #1072 |\n",
                encoding="utf-8",
            )
            issues_json = root / "issues.json"
            issues_json.write_text(
                json.dumps([issue(1072, "parity")]), encoding="utf-8"
            )
            body = root / "pr-body.md"
            body.write_text("Closes #1072\n", encoding="utf-8")
            self.assertEqual(
                1,
                checker.main(
                    [
                        "--features",
                        str(features),
                        "--issues-json",
                        str(issues_json),
                        "--closing-body-file",
                        str(body),
                    ]
                ),
            )


if __name__ == "__main__":
    unittest.main()
