#!/usr/bin/env python3
"""Reconcile issue numbers referenced in FEATURES.md against open GitHub issues.

Usage:
  python3 scripts/ci/check-features-issues.py --issues-json /path/to/open-issues.json
  python3 scripts/ci/check-features-issues.py  # paginates open issues via `gh api`
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

ISSUE_RANGE = re.compile(r"(?<![A-Za-z0-9/])#(\d+)\s*[–-]\s*#?(\d+)\b")
ISSUE_REF = re.compile(r"(?<![A-Za-z0-9/])#(\d+)\b")
ROW_STATUS = re.compile(r"^\|\s*([^|]+?)\s*\|\s*([✅🟡🚧🧪➖])\s*\|")
# Same closing keywords GitHub recognizes in a pull request body for same-repo issues.
CLOSING_ISSUE = re.compile(
    r"(?im)\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)\b"
)


def closing_issue_numbers(text: str) -> set[int]:
    """Issue numbers a pull request body will close on merge into the default branch."""
    return {int(match.group(1)) for match in CLOSING_ISSUE.finditer(text)}


def load_open_issues(issues_json: str | None) -> list[dict]:
    if issues_json:
        raw = Path(issues_json).read_text(encoding="utf-8")
        start = raw.find("[")
        return json.loads(raw[start:] if start >= 0 else raw)
    result = subprocess.run(
        [
            "gh",
            "api",
            "--paginate",
            "--slurp",
            "repos/{owner}/{repo}/issues?state=open&per_page=100",
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    pages = json.loads(result.stdout)
    issues: list[dict] = []
    for page in pages:
        for item in page:
            if "pull_request" not in item:
                issues.append(item)
    return issues


def extract_issue_numbers(line: str) -> list[int]:
    numbers: list[int] = []
    seen: set[int] = set()
    for match in ISSUE_RANGE.finditer(line):
        lo, hi = int(match.group(1)), int(match.group(2))
        if lo <= hi and hi - lo <= 100:
            for num in range(lo, hi + 1):
                if num not in seen:
                    seen.add(num)
                    numbers.append(num)
    for match in ISSUE_REF.finditer(line):
        num = int(match.group(1))
        if num not in seen:
            seen.add(num)
            numbers.append(num)
    return numbers


def check_features_md(
    features_path: Path, open_issues: list[dict]
) -> tuple[list[str], list[str]]:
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
        refs = extract_issue_numbers(line)
        if not refs:
            continue
        referenced_in_features.update(refs)
        row_match = ROW_STATUS.match(line)
        is_summary_tracking = (
            "tracked as open issues" in line
            or "umbrella issue" in line
            or "open feature and gap issues" in line
        )
        if row_match or is_summary_tracking:
            status = row_match.group(2) if row_match else "summary"
            for num in refs:
                if num not in open_numbers:
                    stale_refs.append(
                        f"{features_path.name}:{lineno} ({status}) references closed issue #{num}"
                    )

    untracked_parity = sorted(parity_open - referenced_in_features)
    warnings = [
        f"Open parity issue #{num} is not referenced in {features_path.name}"
        for num in untracked_parity
    ]
    return stale_refs, warnings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Check FEATURES.md issue references against open GitHub issues."
    )
    parser.add_argument("--features", default="FEATURES.md", help="Path to FEATURES.md")
    parser.add_argument(
        "--issues-json", default=None, help="Optional JSON file of open issues"
    )
    parser.add_argument(
        "--closing-body-file",
        default=None,
        help="Pull request body whose Closes/Fixes/Resolves #N lines are treated as already closed",
    )
    args = parser.parse_args(argv)

    open_issues = load_open_issues(args.issues_json)
    closing: set[int] = set()
    if args.closing_body_file:
        closing = closing_issue_numbers(
            Path(args.closing_body_file).read_text(encoding="utf-8")
        )
        open_issues = [
            issue for issue in open_issues if int(issue["number"]) not in closing
        ]
    stale_refs, warnings = check_features_md(Path(args.features), open_issues)

    for warning in warnings:
        print(f"WARN: {warning}")
    for error in stale_refs:
        print(f"ERROR: {error}", file=sys.stderr)

    if stale_refs:
        return 1
    print(
        f"check-features-issues: ok ({len(open_issues)} open issues checked, {len(warnings)} warnings)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
