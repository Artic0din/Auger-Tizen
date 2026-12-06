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
from urllib.parse import unquote, urlsplit

HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
SETEXT_RE = re.compile(r"^[ ]{0,3}(=+|-+)\s*$")
FENCE_OPEN_RE = re.compile(r"^[ ]{0,3}(`{3,}|~{3,})")
REF_DEF_RE = re.compile(r"^[ ]{0,3}\[[^\]]+\]:\s*(?:<([^>\n]+)>|([^\s]+))")
URI_SCHEME_RE = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*:")


def _fence_transition(
    line: str, fence_char: str | None, fence_len: int
) -> tuple[str | None, int, bool]:
    """Track CommonMark fenced code blocks by marker character and length."""
    if fence_char is None:
        match = FENCE_OPEN_RE.match(line)
        if match:
            token = match.group(1)
            # Backtick info strings may not contain backticks.
            if token[0] == "`" and "`" in line[match.end() :]:
                return None, 0, False
            return token[0], len(token), True
        return None, 0, False

    stripped = line.lstrip(" ")
    if len(line) - len(stripped) <= 3 and stripped.startswith(fence_char * fence_len):
        rest = stripped.lstrip(fence_char)
        if not rest.strip():
            return None, 0, True
    return fence_char, fence_len, False


def slugify_heading(text: str) -> str:
    """GitHub-compatible heading anchor slug (preserving literal underscores and per-space hyphens)."""
    # Strip inline markdown links while preserving link label text.
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    # Remove backtick delimiters without stripping literal underscores inside code spans.
    text = re.sub(r"`([^`]*)`", lambda m: m.group(1), text)
    # Remove emphasis markers (*, ~, and word-boundary _) while preserving identifier underscores.
    text = re.sub(r"[*~]", "", text)
    text = re.sub(r"(?<!\w)_+|_+(?!\w)", "", text)
    text = text.strip().lower()
    # Keep Unicode word characters (including _), spaces, and hyphens; map each space to one hyphen.
    text = re.sub(r"[^\w\s-]", "", text)
    return re.sub(r"\s", "-", text)


def _record_anchor(raw_heading: str, anchors: set[str], counts: dict[str, int]) -> None:
    base = slugify_heading(raw_heading)
    if not base:
        return
    seen = counts.get(base, 0)
    counts[base] = seen + 1
    anchors.add(base if seen == 0 else f"{base}-{seen}")


def extract_anchors(md_text: str) -> set[str]:
    anchors: set[str] = set()
    counts: dict[str, int] = {}
    fence_char: str | None = None
    fence_len = 0
    prev_paragraph: list[str] = []

    for line in md_text.splitlines():
        fence_char, fence_len, toggled = _fence_transition(line, fence_char, fence_len)
        if toggled or fence_char is not None:
            prev_paragraph.clear()
            continue
        match = HEADING_RE.match(line)
        if match:
            _record_anchor(match.group(2), anchors, counts)
            prev_paragraph.clear()
            continue
        if prev_paragraph and SETEXT_RE.match(line):
            _record_anchor(" ".join(prev_paragraph), anchors, counts)
            prev_paragraph.clear()
            continue
        stripped = line.strip()
        if (
            stripped
            and not line.lstrip().startswith((">", "-", "*", "+"))
            and not REF_DEF_RE.match(line)
        ):
            prev_paragraph.append(stripped)
        else:
            prev_paragraph.clear()
    return anchors


def _strip_inline_code(line: str) -> str:
    """Remove CommonMark inline code spans (`...`, ``...``) matching exact backtick run lengths."""
    out: list[str] = []
    i = 0
    n = len(line)
    while i < n:
        if line[i] == "`":
            ticks = 0
            while i + ticks < n and line[i + ticks] == "`":
                ticks += 1
            j = i + ticks
            close_end = -1
            while j < n:
                if line[j] == "`":
                    run = 0
                    while j + run < n and line[j + run] == "`":
                        run += 1
                    if run == ticks:
                        close_end = j + run
                        break
                    j += run
                else:
                    j += 1
            if close_end != -1:
                i = close_end
                continue
            out.append("`" * ticks)
            i += ticks
            continue
        out.append(line[i])
        i += 1
    return "".join(out)


def extract_line_targets(line: str) -> list[str]:
    """Extract inline link destinations (handling balanced parentheses) and reference definitions."""
    ref_match = REF_DEF_RE.match(line)
    if ref_match:
        return [ref_match.group(1) or ref_match.group(2)]

    targets: list[str] = []
    i = 0
    n = len(line)
    while i < n:
        idx = line.find("](", i)
        if idx == -1:
            break
        pos = idx + 2
        while pos < n and line[pos] in " \t":
            pos += 1
        if pos >= n:
            break
        if line[pos] == "<":
            end = line.find(">", pos + 1)
            if end == -1:
                i = pos + 1
                continue
            targets.append(line[pos + 1 : end])
            i = end + 1
            continue
        depth = 0
        start = pos
        while pos < n:
            ch = line[pos]
            if ch == "\\" and pos + 1 < n:
                pos += 2
                continue
            if ch == "(":
                depth += 1
            elif ch == ")":
                if depth == 0:
                    break
                depth -= 1
            elif ch in " \t" and depth == 0:
                break
            pos += 1
        dest = line[start:pos]
        if dest:
            targets.append(dest)
        i = pos + 1
    return targets


def strip_fenced_and_inline_code(md_text: str) -> list[tuple[int, str]]:
    lines: list[tuple[int, str]] = []
    fence_char: str | None = None
    fence_len = 0
    for lineno, line in enumerate(md_text.splitlines(), start=1):
        fence_char, fence_len, toggled = _fence_transition(line, fence_char, fence_len)
        if toggled or fence_char is not None:
            continue
        lines.append((lineno, _strip_inline_code(line)))
    return lines


def list_markdown_files(root: Path) -> list[Path]:
    try:
        output = subprocess.check_output(
            ["git", "ls-files", "*.md", "**/*.md"],
            cwd=root,
            text=True,
            stderr=subprocess.DEVNULL,
        )
        paths = [
            root / line
            for line in output.splitlines()
            if line.strip() and (root / line).is_file()
        ]
        if paths:
            return sorted(set(paths))
    except (subprocess.CalledProcessError, FileNotFoundError):
        pass
    return sorted(
        p
        for p in root.rglob("*.md")
        if "node_modules" not in p.parts
        and ".git" not in p.parts
        and "dist" not in p.parts
    )


def check_root(root: Path) -> list[str]:
    root = root.resolve()
    errors: list[str] = []
    anchor_cache: dict[Path, set[str]] = {}

    for md_path in list_markdown_files(root):
        rel_src = md_path.relative_to(root).as_posix()
        text = md_path.read_text(encoding="utf-8")
        for lineno, line in strip_fenced_and_inline_code(text):
            for raw_target in extract_line_targets(line):
                raw_target = raw_target.strip("<>")
                if (
                    not raw_target
                    or raw_target.startswith("//")
                    or URI_SCHEME_RE.match(raw_target)
                ):
                    continue
                try:
                    parsed = urlsplit(raw_target)
                except ValueError:
                    errors.append(f"{rel_src}:{lineno}: malformed link target")
                    continue
                if parsed.scheme:
                    continue

                path_part = unquote(parsed.path)
                fragment = unquote(parsed.fragment)
                # Report only the normalized path (never query strings or raw sensitive params).
                safe_path = path_part or rel_src

                if not path_part:
                    target = md_path
                elif path_part.startswith("/"):
                    target = (root / path_part.lstrip("/")).resolve()
                else:
                    target = (md_path.parent / path_part).resolve()

                if not target.is_relative_to(root):
                    errors.append(
                        f"{rel_src}:{lineno}: link escapes repository root ({safe_path!r})"
                    )
                    continue

                if not target.exists():
                    errors.append(f"{rel_src}:{lineno}: broken link ({safe_path!r})")
                    continue

                if fragment and target.is_file() and target.suffix.lower() == ".md":
                    anchors = anchor_cache.get(target)
                    if anchors is None:
                        anchors = extract_anchors(target.read_text(encoding="utf-8"))
                        anchor_cache[target] = anchors
                    if fragment.lower() not in anchors:
                        errors.append(
                            f"{rel_src}:{lineno}: broken anchor in {safe_path!r}"
                        )
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root", type=Path, default=Path(__file__).resolve().parent.parent.parent
    )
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
