#!/usr/bin/env python3
"""Reconcile issue numbers referenced in FEATURES.md against open GitHub issues.

Usage:
  python3 scripts/ci/check-features-issues.py --issues-json /path/to/open-issues.json
  python3 scripts/ci/check-features-issues.py  # queries `gh issue list --state open`
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

ISSUE_REF = re.compile(r"(?<![A-Za-z0-9/])#(\d+)\b")
ROW_STATUS = re.compile(r"^\|\s*([^|]+?)\s*\|\s*([✅🟡🚧🧪➖])\s*\|")


def load_open_issues(issues_json: str | None) -> list[dict]:
    if issues_json:
        raw = Path(issues_json).read_text(encoding="utf-8")
        start = raw.find("[")
        return json.loads(raw[start:] if start >= 0 else raw)
    result = subprocess.run(
        ["gh", "issue", "list", "--state", "open", "--limit", "200", "--json", "number,title,labels"],
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(result.stdout)


def check_features_md(features_path: Path, open_issues: list[dict]) -> tuple[list[str], list[str]]:
    open_numbers = {int(issue["number"]) for issue in open_issues}
    parity_open = {
        int(issue["number"])
        for issue in open_issues
        if any(label.get("name") == "parity" for label in issue.get("labels", []))
    }

    lines = features_path.read_text(encoding="utf-8").splitlines()
    referenced_in_features: set[int] = set()
    stale_refs: list[str] = []

    for lineno, line in enumerate(lines, start=1):
        refs = [int(m.group(1)) for m in ISSUE_REF.finditer(line)]
        if not refs:
            continue
        referenced_in_features.update(refs)
        row_match = ROW_STATUS.match(line)
        is_summary_tracking = "tracked as open issues" in line or "umbrella issue" in line or "open feature and gap issues" in line
        if row_match or is_summary_tracking:
            status = row_match.group(2) if row_match else "summary"
            for num in refs:
                if num not in open_numbers:
                    stale_refs.append(f"{features_path.name}:{lineno} ({status}) references closed issue #{num}")

    untracked_parity = sorted(parity_open - referenced_in_features)
    warnings = [f"Open parity issue #{num} is not referenced in {features_path.name}" for num in untracked_parity]
    return stale_refs, warnings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check FEATURES.md issue references against open GitHub issues.")
    parser.add_argument("--features", default="FEATURES.md", help="Path to FEATURES.md")
    parser.add_argument("--issues-json", default=None, help="Optional JSON file of open issues")
    args = parser.parse_args(argv)

    open_issues = load_open_issues(args.issues_json)
    stale_refs, warnings = check_features_md(Path(args.features), open_issues)

    for warning in warnings:
        print(f"WARN: {warning}")
    for error in stale_refs:
        print(f"ERROR: {error}", file=sys.stderr)

    if stale_refs:
        return 1
    print(f"check-features-issues: ok ({len(open_issues)} open issues checked, {len(warnings)} warnings)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
