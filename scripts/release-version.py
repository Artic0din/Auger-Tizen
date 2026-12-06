#!/usr/bin/env python3
"""Pick the next release version and tag from Conventional Commits.

The next version bumps the latest vX.Y.Z tag by the largest change since it:

- a breaking change (`feat!:`, `fix(ui)!:`, or a `BREAKING CHANGE:` line in the
  body) bumps the major version from 1.0.0 onward, or the minor version in
  auto mode while the major version is 0 (SemVer initial development);
- `feat` bumps the minor version;
- `fix`, `perf` and `revert` (or a `Revert "..."` subject) bump the patch;
- anything else (`docs`, `chore`, `ci`, `test`, `refactor`, `style`, `build`,
  merge commits) makes no release.

Pre-release tags (`vX.Y.Z-rc.N`) have lower SemVer precedence than `vX.Y.Z`, so
releasing after `vX.Y.Z-rc.N` graduates to `vX.Y.Z` unless the commits require
a larger bump. Build metadata (`+...`) is ignored when comparing precedence.
A commit that is already at or behind the latest published `vX.Y.Z` tag makes
no release, so re-running is safe.

With --published-tags-file, only the exact vX.Y.Z tags listed in that file
(one per line, from the published GitHub Releases) count as published. An
exact tag missing from it was reserved by a publish run that never finished:
on the target commit it is recovered (bump=recover), elsewhere the next
version goes past it while the commits since the last published tag still
count. Without the file every exact vX.Y.Z tag counts as published.

Tizen widget versions are X.Y.Z with X and Y at most 255 and Z at most 65535,
so every version this script picks is checked against those limits.

Prints key=value lines for $GITHUB_OUTPUT:

    release-version.py next [--bump auto|patch|minor|major] [--version X.Y.Z] [--target HEAD]
                            [--published-tags-file PATH]
"""

import argparse
from dataclasses import dataclass
from enum import IntEnum
from pathlib import Path
import re
import subprocess
import sys
from typing import AbstractSet, Iterable, Optional

NUMERIC_ID = r"(?:0|[1-9]\d*)"
PRERELEASE_ID = rf"(?:{NUMERIC_ID}|\d*[A-Za-z-][0-9A-Za-z-]*)"
BUILD_ID = r"[0-9A-Za-z-]+"
TAG = re.compile(
    rf"v({NUMERIC_ID})\.({NUMERIC_ID})\.({NUMERIC_ID})"
    rf"(?:-({PRERELEASE_ID}(?:\.{PRERELEASE_ID})*))?"
    rf"(?:\+({BUILD_ID}(?:\.{BUILD_ID})*))?"
)
VERSION = re.compile(rf"({NUMERIC_ID})\.({NUMERIC_ID})\.({NUMERIC_ID})")
HEADER = re.compile(
    r"(?P<type>[a-z]+)(?:\((?P<scope>[^)]*)\))?(?P<bang>!)?:\s+(?P<description>.+)",
    re.IGNORECASE,
)
BREAKING = re.compile(r"^BREAKING[- ]CHANGE:", re.MULTILINE)
PATCH_TYPES = {"fix", "perf", "revert"}
MANUAL_BUMPS = ("patch", "minor", "major")

TIZEN_MAX_MAJOR = 255
TIZEN_MAX_MINOR = 255
TIZEN_MAX_PATCH = 65535

# git log separators: unit separator between subject and body, record separator after each commit.
FIELD_END = "\x1f"
RECORD_END = "\x1e"


class ReleaseError(Exception):
    pass


class BumpLevel(IntEnum):
    NONE = 0
    PATCH = 1
    MINOR = 2
    MAJOR = 3


@dataclass(frozen=True, order=True)
class SemVer:
    major: int
    minor: int
    patch: int

    @property
    def text(self) -> str:
        return f"{self.major}.{self.minor}.{self.patch}"

    def bump(self, level: BumpLevel) -> "SemVer":
        if level == BumpLevel.MAJOR:
            return SemVer(self.major + 1, 0, 0)
        if level == BumpLevel.MINOR:
            return SemVer(self.major, self.minor + 1, 0)
        if level == BumpLevel.PATCH:
            return SemVer(self.major, self.minor, self.patch + 1)
        return self

    def check_tizen_limits(self) -> None:
        if (
            self.major > TIZEN_MAX_MAJOR
            or self.minor > TIZEN_MAX_MINOR
            or self.patch > TIZEN_MAX_PATCH
        ):
            raise ReleaseError(
                f"{self.text} doesn't fit a Tizen version (major and minor <= 255, patch <= 65535)."
            )


@dataclass(frozen=True)
class TagInfo:
    name: str
    version: SemVer
    prerelease: tuple[str, ...] = ()
    build: str = ""

    @property
    def is_prerelease(self) -> bool:
        return bool(self.prerelease)

    @property
    def is_exact(self) -> bool:
        return not self.prerelease and not self.build


@dataclass(frozen=True)
class CommitMessage:
    subject: str
    body: str = ""
    sha: str = ""


@dataclass(frozen=True)
class ReleasePlan:
    should_release: bool
    version: str
    tag: str
    previous_tag: str
    bump: str


def parse_tag(name: str) -> Optional[TagInfo]:
    match = TAG.fullmatch(name)
    if not match:
        return None
    major, minor, patch = (int(part) for part in match.group(1, 2, 3))
    prerelease = tuple(match.group(4).split(".")) if match.group(4) else ()
    build = match.group(5) or ""
    return TagInfo(
        name, SemVer(major, minor, patch), prerelease=prerelease, build=build
    )


def prerelease_key(identifiers: tuple[str, ...]) -> tuple[tuple[int, int | str], ...]:
    return tuple(
        (0, int(part)) if part.isdigit() else (1, part) for part in identifiers
    )


def semver_precedence(
    version: SemVer, prerelease: tuple[str, ...] = ()
) -> tuple[SemVer, int, tuple[tuple[int, int | str], ...]]:
    if prerelease:
        return (version, 0, prerelease_key(prerelease))
    return (version, 1, ())


def latest_tag(tags: Iterable[str]) -> Optional[TagInfo]:
    parsed = [tag for name in tags if (tag := parse_tag(name))]
    return max(
        parsed,
        key=lambda tag: (
            semver_precedence(tag.version, tag.prerelease),
            1 if tag.is_exact else 0,
            prerelease_key(tuple(tag.build.split("."))) if tag.build else (),
        ),
        default=None,
    )


def classify_commit(commit: CommitMessage) -> BumpLevel:
    header = HEADER.fullmatch(commit.subject.strip())
    if (header and header.group("bang")) or BREAKING.search(commit.body):
        return BumpLevel.MAJOR
    kind = header.group("type").lower() if header else ""
    if kind == "feat":
        return BumpLevel.MINOR
    if kind in PATCH_TYPES or commit.subject.startswith('Revert "'):
        return BumpLevel.PATCH
    return BumpLevel.NONE


def parse_version(text: str) -> SemVer:
    match = VERSION.fullmatch(text.removeprefix("v"))
    if not match:
        raise ReleaseError(
            f"Version must look like 1.2.0 without leading zeroes, got {text!r}."
        )
    major, minor, patch = (int(part) for part in match.groups())
    return SemVer(major, minor, patch)


def exact_tags(tags: Iterable[str]) -> set[str]:
    return {name for name in tags if (tag := parse_tag(name)) and tag.is_exact}


def previous_release(
    tags: Iterable[str], published_exact_tags: AbstractSet[str]
) -> Optional[TagInfo]:
    """The newest published exact release, or the newest pre-release/build tag when none is published yet."""
    published_latest = latest_tag(name for name in tags if name in published_exact_tags)
    if published_latest is not None:
        return published_latest
    return latest_tag(
        name for name in tags if (tag := parse_tag(name)) and not tag.is_exact
    )


def prerelease_step(version: SemVer) -> BumpLevel:
    if version.major > 0 and version.minor == 0 and version.patch == 0:
        return BumpLevel.MAJOR
    if version.minor > 0 and version.patch == 0:
        return BumpLevel.MINOR
    if version.patch > 0:
        return BumpLevel.PATCH
    return BumpLevel.NONE


def next_version(
    highest: Optional[TagInfo], level: BumpLevel, *, is_auto: bool
) -> tuple[SemVer, BumpLevel]:
    base = highest.version if highest else SemVer(0, 0, 0)
    effective = (
        BumpLevel.MINOR
        if (is_auto and base.major == 0 and level == BumpLevel.MAJOR)
        else level
    )
    if highest and highest.is_prerelease:
        step = prerelease_step(base)
        if effective <= step:
            return base, step or effective
    return base.bump(effective), effective


def plan_release(
    tags: Iterable[str],
    commits: Iterable[CommitMessage],
    mode: str = "auto",
    explicit_version: str = "",
    target_already_released: bool = False,
    published_exact_tags: Optional[AbstractSet[str]] = None,
    unpublished_target_tag: Optional[TagInfo] = None,
) -> ReleasePlan:
    tags = list(tags)
    published = (
        exact_tags(tags) if published_exact_tags is None else published_exact_tags
    )
    prev = previous_release(tags, published)
    previous_tag = prev.name if prev else ""
    # Bump from the highest tag of all, so a new version never collides with an unpublished one.
    highest = latest_tag(tags)

    if mode != "auto" and mode not in MANUAL_BUMPS:
        raise ReleaseError(f"Unknown bump {mode!r}.")
    if target_already_released:
        return ReleasePlan(False, "", "", previous_tag, "none")
    if unpublished_target_tag is not None and (
        not explicit_version
        or parse_version(explicit_version) == unpublished_target_tag.version
    ):
        unpublished_target_tag.version.check_tizen_limits()
        return ReleasePlan(
            True,
            unpublished_target_tag.version.text,
            unpublished_target_tag.name,
            previous_tag,
            "recover",
        )

    if explicit_version:
        target = parse_version(explicit_version)
        if highest and semver_precedence(target) <= semver_precedence(
            highest.version, highest.prerelease
        ):
            raise ReleaseError(
                f"{target.text} is not newer than the latest tag, {highest.name}."
            )
        bump = "explicit"
    elif mode == "auto":
        level = max(
            (classify_commit(commit) for commit in commits), default=BumpLevel.NONE
        )
        if level == BumpLevel.NONE:
            return ReleasePlan(False, "", "", previous_tag, "none")
        target, effective = next_version(highest, level, is_auto=True)
        bump = effective.name.lower()
    else:
        target, effective = next_version(
            highest, BumpLevel[mode.upper()], is_auto=False
        )
        bump = effective.name.lower()

    target.check_tizen_limits()
    return ReleasePlan(True, target.text, f"v{target.text}", previous_tag, bump)


def parse_git_log(output: str) -> list[CommitMessage]:
    commits = []
    for record in output.split(RECORD_END):
        record = record.lstrip("\n")
        if not record:
            continue
        subject, _, body = record.partition(FIELD_END)
        commits.append(CommitMessage(subject, body.strip()))
    return commits


def git(*args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["git", *args], check=check, capture_output=True, text=True)


def tags_at(target: str) -> list[str]:
    return git("tag", "--points-at", target, "--list", "v*").stdout.split()


def is_already_released(
    target: str, published_exact_tags: AbstractSet[str], tags: Iterable[str]
) -> bool:
    """True when target is at or behind a published vX.Y.Z tag. Unpublished tags don't count."""
    latest_published = latest_tag(name for name in tags if name in published_exact_tags)
    if (
        latest_published
        and git(
            "merge-base", "--is-ancestor", target, latest_published.name, check=False
        ).returncode
        == 0
    ):
        return True
    return any(name in published_exact_tags for name in tags_at(target))


def unpublished_tag_on_target(
    target: str, published_exact_tags: AbstractSet[str]
) -> Optional[TagInfo]:
    """The highest exact vX.Y.Z tag on target that has no published release, left by an unfinished run."""
    return latest_tag(
        name for name in exact_tags(tags_at(target)) if name not in published_exact_tags
    )


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    next_parser = commands.add_parser("next")
    next_parser.add_argument("--bump", choices=["auto", *MANUAL_BUMPS], default="auto")
    next_parser.add_argument("--version", default="")
    next_parser.add_argument("--target", default="HEAD")
    next_parser.add_argument(
        "--published-tags-file",
        type=Path,
        help="Tag names of the published releases, one per line. Default: every exact vX.Y.Z tag.",
    )
    args = parser.parse_args(argv)

    try:
        target = git(
            "rev-parse", "--verify", f"{args.target}^{{commit}}"
        ).stdout.strip()
        tags = git("tag", "--list", "v*").stdout.split()
        if args.published_tags_file is None:
            published = exact_tags(tags)
        else:
            published = exact_tags(
                args.published_tags_file.read_text(encoding="utf-8").split()
            )
        prev = previous_release(tags, published)
        log_range = f"{prev.name}..{target}" if prev else target
        commits = parse_git_log(
            git("log", f"--format=%s{FIELD_END}%b{RECORD_END}", log_range).stdout
        )
        plan = plan_release(
            tags,
            commits,
            args.bump,
            args.version,
            target_already_released=is_already_released(target, published, tags),
            published_exact_tags=published,
            unpublished_target_tag=unpublished_tag_on_target(target, published),
        )
    except OSError as error:
        print(f"::error::Could not read the published tags: {error}", file=sys.stderr)
        return 1
    except subprocess.CalledProcessError as error:
        print(
            f"::error::git {' '.join(error.cmd[1:])} failed: {error.stderr.strip()}",
            file=sys.stderr,
        )
        return 1
    except ReleaseError as error:
        print(f"::error::{error}", file=sys.stderr)
        return 1
    print(f"should_release={'true' if plan.should_release else 'false'}")
    print(f"version={plan.version}")
    print(f"tag={plan.tag}")
    print(f"previous_tag={plan.previous_tag}")
    print(f"bump={plan.bump}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
