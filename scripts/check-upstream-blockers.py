#!/usr/bin/env python3
"""Report whether the upstream work blocking Sauger issues has landed.

Usage: python3 scripts/check-upstream-blockers.py

- #56 waits for `/music` routes in silo-server's `contracts/api/v2/openapi.json`.
- #314 waits for Silo-Server/silo-server#5466 to close.
- #1034 waits for Silo-Server/silo-translations#233 to close.

Prints a Markdown summary with an explicit line for each blocker that has cleared. Exits 1 when an
upstream source could not be read, otherwise 0. Uses GITHUB_TOKEN, GH_TOKEN, or
`gh auth token --hostname github.com` when available to avoid GitHub's anonymous rate limit.
"""

import functools
import http.client
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

API = "https://api.github.com"
OPENAPI = "/repos/Silo-Server/silo-server/contents/contracts/api/v2/openapi.json"
MUSIC_ROUTE = re.compile(r"/music(?:/|$)")
HTTP_OPERATIONS = frozenset(
    {"get", "put", "post", "delete", "options", "head", "patch", "trace"}
)
ISSUE_BLOCKERS = (
    (
        314,
        "Silo-Server/silo-server",
        5466,
        "EXT-X-DEFINE opt-in for server-built playlists",
    ),
    (1034, "Silo-Server/silo-translations", 233, "Norwegian Bokmål footer typo fix"),
)


@functools.lru_cache(maxsize=1)
def _gh_auth_token():
    try:
        result = subprocess.run(
            ["gh", "auth", "token", "--hostname", "github.com"],
            check=False,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if result.returncode != 0:
        return None
    return result.stdout.strip() or None


def resolve_token():
    for name in ("GITHUB_TOKEN", "GH_TOKEN"):
        token = (os.environ.get(name) or "").strip()
        if token:
            return token
    return _gh_auth_token()


def fetch(path, raw=False):
    headers = {
        "User-Agent": "sauger-upstream-blockers",
        "Accept": "application/vnd.github.raw"
        if raw
        else "application/vnd.github+json",
    }
    token = resolve_token()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    with urllib.request.urlopen(
        urllib.request.Request(API + path, headers=headers), timeout=60
    ) as response:
        return json.load(response)


def music_routes(openapi):
    paths = openapi.get("paths", {})
    if not isinstance(paths, dict):
        return []
    return sorted(
        path
        for path, item in paths.items()
        if MUSIC_ROUTE.search(path)
        and isinstance(item, dict)
        and any(
            key.lower() in HTTP_OPERATIONS and isinstance(val, dict)
            for key, val in item.items()
        )
    )


def music_row(openapi):
    if (
        not isinstance(openapi, dict)
        or not isinstance(openapi.get("paths"), dict)
        or len(openapi["paths"]) == 0
    ):
        raise ValueError("unexpected OpenAPI payload: missing non-empty paths object")
    routes = music_routes(openapi)
    if routes:
        return {
            "issue": 56,
            "upstream": "silo-server API v2 `/music` routes",
            "cleared": True,
            "status": f"{len(routes)} `/music` route(s), first `{routes[0]}`",
        }
    return {
        "issue": 56,
        "upstream": "silo-server API v2 `/music` routes",
        "cleared": False,
        "status": f"no `/music` route in {len(openapi['paths'])} paths",
    }


def issue_row(issue, repository, number, what, upstream):
    if not isinstance(upstream, dict) or not isinstance(upstream.get("state"), str):
        raise ValueError("unexpected issue payload: missing state")
    label = f"{repository}#{number} ({what})"
    if upstream["state"] != "closed":
        return {"issue": issue, "upstream": label, "cleared": False, "status": "open"}
    pull = upstream.get("pull_request")
    if isinstance(pull, dict) and not pull.get("merged_at"):
        return {
            "issue": issue,
            "upstream": label,
            "cleared": False,
            "status": "closed without merge",
        }
    reason = upstream.get("state_reason")
    if reason == "not_planned":
        # A closed-as-not-planned upstream will never deliver the fix, so the blocker stands.
        return {
            "issue": issue,
            "upstream": label,
            "cleared": False,
            "status": "closed as not planned: re-plan the workaround",
        }
    if reason == "duplicate":
        # A duplicate closure may point to a still-open canonical issue, so keep the blocker until verified.
        return {
            "issue": issue,
            "upstream": label,
            "cleared": False,
            "status": "closed as duplicate: verify canonical upstream issue",
        }
    if reason not in (None, "completed"):
        return {
            "issue": issue,
            "upstream": label,
            "cleared": False,
            "status": f"closed ({reason}): verify upstream fix",
        }
    return {"issue": issue, "upstream": label, "cleared": True, "status": "closed"}


def error_row(issue, upstream, error):
    if isinstance(error, urllib.error.HTTPError):
        rate_limited = error.code == 429 or (
            error.headers and error.headers.get("X-RateLimit-Remaining") == "0"
        )
        reason = (
            f"HTTP {error.code} rate limited" if rate_limited else f"HTTP {error.code}"
        )
    else:
        reason = type(error).__name__
    return {
        "issue": issue,
        "upstream": upstream,
        "cleared": False,
        "error": True,
        "status": f"could not read ({reason})",
    }


def collect(fetcher=fetch):
    rows = []
    try:
        rows.append(music_row(fetcher(OPENAPI, raw=True)))
    except (OSError, ValueError, http.client.HTTPException) as error:
        rows.append(error_row(56, "silo-server API v2 `/music` routes", error))
    for issue, repository, number, what in ISSUE_BLOCKERS:
        try:
            rows.append(
                issue_row(
                    issue,
                    repository,
                    number,
                    what,
                    fetcher(f"/repos/{repository}/issues/{number}"),
                )
            )
        except (OSError, ValueError, http.client.HTTPException) as error:
            rows.append(error_row(issue, f"{repository}#{number} ({what})", error))
    return rows


def report(rows):
    lines = [
        "## Upstream blockers",
        "",
        "| Issue | Waiting on | Status |",
        "| --- | --- | --- |",
    ]
    lines += [
        f"| #{row['issue']} | {row['upstream']} | {'Cleared' if row['cleared'] else 'Blocked'}: {row['status']} |"
        for row in rows
    ]
    cleared = [row for row in rows if row["cleared"]]
    lines.append("")
    if cleared:
        lines += [
            f"- UNBLOCKED #{row['issue']}: {row['upstream']} is {row['status']}."
            for row in cleared
        ]
    else:
        lines.append("No upstream blocker has cleared.")
    return "\n".join(lines) + "\n"


def main(argv):
    if argv:
        print(__doc__.strip().splitlines()[2], file=sys.stderr)
        return 2
    rows = collect(fetch)
    sys.stdout.write(report(rows))
    return 1 if any(row.get("error") for row in rows) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
