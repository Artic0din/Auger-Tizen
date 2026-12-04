#!/usr/bin/env python3
"""Verify that relative links and heading anchors in tracked Markdown files resolve.

Usage: python3 scripts/ci/check-doc-links.py [--root DIR]
"""

from __future__ import annotations

import argparse
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import unquote

LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
FENCE_RE = re.compile(r"^\s*(```|~~~)")
SKIP_SCHEMES = ("http://", "https://", "mailto:", "data:")


def slugify_heading(text: str) -> str:
    """GitHub-compatible heading anchor slug."""
    # Strip inline markdown links and formatting tokens.
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"[`*_~]", "", text)
    text = text.strip().lower()
    # Keep Unicode word characters, spaces, and hyphens; collapse spaces to hyphens.
    text = re.sub(r"[^\w\s-]", "", text)
    return re.sub(r"\s", "-", text)


def extract_anchors(md_text: str) -> set[str]:
    anchors: set[str] = set()
    counts: dict[str, int] = {}
    in_fence = False
    for line in md_text.splitlines():
        if FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        match = HEADING_RE.match(line)
        if not match:
            continue
        base = slugify_heading(match.group(2))
        if not base:
            continue
        seen = counts.get(base, 0)
        counts[base] = seen + 1
        anchors.add(base if seen == 0 else f"{base}-{seen}")
    return anchors


def strip_fenced_and_inline_code(md_text: str) -> list[tuple[int, str]]:
    lines: list[tuple[int, str]] = []
    in_fence = False
    for lineno, line in enumerate(md_text.splitlines(), start=1):
        if FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        # Remove inline code spans so example links in backticks are not checked.
        cleaned = re.sub(r"`[^`]*`", "", line)
        lines.append((lineno, cleaned))
    return lines


def list_markdown_files(root: Path) -> list[Path]:
    try:
        output = subprocess.check_output(
            ["git", "ls-files", "*.md", "**/*.md"],
            cwd=root,
            text=True,
            stderr=subprocess.DEVNULL,
        )
        paths = [root / line for line in output.splitlines() if line.strip() and (root / line).is_file()]
        if paths:
            return sorted(set(paths))
    except (subprocess.CalledProcessError, FileNotFoundError):
        pass
    return sorted(
        p for p in root.rglob("*.md")
        if "node_modules" not in p.parts and ".git" not in p.parts and "dist" not in p.parts
    )


def check_root(root: Path) -> list[str]:
    root = root.resolve()
    errors: list[str] = []
    anchor_cache: dict[Path, set[str]] = {}

    for md_path in list_markdown_files(root):
        rel_src = md_path.relative_to(root).as_posix()
        text = md_path.read_text(encoding="utf-8")
        for lineno, line in strip_fenced_and_inline_code(text):
            for match in LINK_RE.finditer(line):
                raw_target = match.group(1).strip("<>")
                if not raw_target or raw_target.startswith(SKIP_SCHEMES):
                    continue
                path_part, _, fragment = raw_target.partition("#")
                path_part = unquote(path_part)
                fragment = unquote(fragment)

                if not path_part:
                    target = md_path
                elif path_part.startswith("/"):
                    target = (root / path_part.lstrip("/")).resolve()
                else:
                    target = (md_path.parent / path_part).resolve()

                if not target.exists():
                    errors.append(f"{rel_src}:{lineno}: broken link {raw_target!r}")
                    continue

                if fragment and target.is_file() and target.suffix.lower() == ".md":
                    anchors = anchor_cache.get(target)
                    if anchors is None:
                        anchors = extract_anchors(target.read_text(encoding="utf-8"))
                        anchor_cache[target] = anchors
                    if fragment.lower() not in anchors:
                        errors.append(f"{rel_src}:{lineno}: broken anchor {raw_target!r}")
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent.parent)
    args = parser.parse_args(argv)
    errors = check_root(args.root)
    if errors:
        for err in errors:
            print(f"error: {err}", file=sys.stderr)
        return 1
    print("check-doc-links: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
