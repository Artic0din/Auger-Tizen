#!/usr/bin/env python3

import importlib.util
import io
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

spec = importlib.util.spec_from_file_location(
    "upstream_blockers", Path(__file__).resolve().parent / "check-upstream-blockers.py"
)
assert spec is not None and spec.loader is not None
blockers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(blockers)

NO_MUSIC = {
    "paths": {
        "/api/v2/libraries": {"get": {}},
        "/api/v2/musicals-guide": {"get": {}},
        "/api/v2/items/{id}": {"get": {}},
    }
}
EMPTY_MUSIC = {
    "paths": {"/api/v2/music": {}, "/api/v2/music/albums": {"parameters": []}}
}
WITH_MUSIC = {
    "paths": {
        "/api/v2/libraries": {"get": {}},
        "/api/v2/music/albums": {"get": {}},
        "/api/v2/music": {"get": {}},
    }
}


def fake(openapi=NO_MUSIC, issues=None, fail=None):
    issues = issues or {}
    calls = []

    def fetcher(path, raw=False):
        calls.append((path, raw))
        if fail is not None and fail in path:
            raise urllib.error.HTTPError(path, 403, "rate limited", {}, None)
        if path == blockers.OPENAPI:
            return openapi
        return issues.get(path, {"state": "open"})

    return fetcher, calls


class CollectTest(unittest.TestCase):
    def test_everything_still_blocked(self):
        fetcher, calls = fake()
        rows = blockers.collect(fetcher)
        self.assertEqual([56, 314, 1034], [row["issue"] for row in rows])
        self.assertFalse(any(row["cleared"] for row in rows))
        self.assertEqual("no `/music` route in 3 paths", rows[0]["status"])
        self.assertEqual(
            [
                (blockers.OPENAPI, True),
                ("/repos/Silo-Server/silo-server/issues/5466", False),
                ("/repos/Silo-Server/silo-translations/issues/233", False),
            ],
            calls,
        )
        text = blockers.report(rows)
        self.assertIn("No upstream blocker has cleared.", text)
        self.assertNotIn("UNBLOCKED", text)

    def test_music_routes_clear_56(self):
        rows = blockers.collect(fake(WITH_MUSIC)[0])
        self.assertEqual(
            {
                "issue": 56,
                "upstream": "silo-server API v2 `/music` routes",
                "cleared": True,
                "status": "2 `/music` route(s), first `/api/v2/music`",
            },
            rows[0],
        )
        self.assertIn(
            "- UNBLOCKED #56: silo-server API v2 `/music` routes is 2 `/music` route(s), first `/api/v2/music`.",
            blockers.report(rows),
        )

    def test_a_route_that_only_starts_with_music_or_has_no_operation_does_not_count(
        self,
    ):
        self.assertEqual([], blockers.music_routes(NO_MUSIC))
        self.assertEqual([], blockers.music_routes(EMPTY_MUSIC))

    def test_closed_upstream_issues_clear_their_blockers(self):
        issues = {
            "/repos/Silo-Server/silo-server/issues/5466": {
                "state": "closed",
                "state_reason": "completed",
            },
            "/repos/Silo-Server/silo-translations/issues/233": {
                "state": "closed",
                "state_reason": None,
            },
        }
        rows = blockers.collect(fake(issues=issues)[0])
        self.assertEqual([False, True, True], [row["cleared"] for row in rows])
        text = blockers.report(rows)
        self.assertIn(
            "- UNBLOCKED #314: Silo-Server/silo-server#5466 (EXT-X-DEFINE opt-in for server-built playlists) is closed.",
            text,
        )
        self.assertIn(
            "- UNBLOCKED #1034: Silo-Server/silo-translations#233 (Norwegian Bokmål footer typo fix) is closed.",
            text,
        )

    def test_closed_as_not_planned_or_duplicate_keeps_the_blocker(self):
        issues = {
            "/repos/Silo-Server/silo-server/issues/5466": {
                "state": "closed",
                "state_reason": "not_planned",
            },
            "/repos/Silo-Server/silo-translations/issues/233": {
                "state": "closed",
                "state_reason": "duplicate",
            },
        }
        rows = blockers.collect(fake(issues=issues)[0])
        self.assertFalse(rows[1]["cleared"])
        self.assertEqual(
            "closed as not planned: re-plan the workaround", rows[1]["status"]
        )
        self.assertFalse(rows[2]["cleared"])
        self.assertEqual(
            "closed as duplicate: verify canonical upstream issue", rows[2]["status"]
        )

    def test_a_failed_read_is_reported_not_treated_as_cleared(self):
        rows = blockers.collect(fake(fail="silo-translations")[0])
        self.assertEqual(
            {
                "issue": 1034,
                "upstream": "Silo-Server/silo-translations#233 (Norwegian Bokmål footer typo fix)",
                "cleared": False,
                "error": True,
                "status": "could not read (HTTP 403)",
            },
            rows[2],
        )
        self.assertIn(
            "| #1034 | Silo-Server/silo-translations#233 (Norwegian Bokmål footer typo fix) | Blocked: could not read (HTTP 403) |",
            blockers.report(rows),
        )


class FetchTest(unittest.TestCase):
    def test_token_and_raw_accept_header_are_sent(self):
        response = mock.MagicMock()
        response.__enter__.return_value = io.BytesIO(b'{"paths": {}}')
        with (
            mock.patch.dict(blockers.os.environ, {"GH_TOKEN": "t0ken"}, clear=True),
            mock.patch.object(
                blockers.urllib.request, "urlopen", return_value=response
            ) as urlopen,
        ):
            self.assertEqual({"paths": {}}, blockers.fetch(blockers.OPENAPI, raw=True))
        request = urlopen.call_args.args[0]
        self.assertEqual("https://api.github.com" + blockers.OPENAPI, request.full_url)
        self.assertEqual("Bearer t0ken", request.get_header("Authorization"))
        self.assertEqual("application/vnd.github.raw", request.get_header("Accept"))

    def test_no_token_sends_no_authorization(self):
        response = mock.MagicMock()
        response.__enter__.return_value = io.BytesIO(b'{"state": "open"}')
        with (
            mock.patch.dict(blockers.os.environ, {}, clear=True),
            mock.patch.object(blockers, "resolve_token", return_value=None),
            mock.patch.object(
                blockers.urllib.request, "urlopen", return_value=response
            ) as urlopen,
        ):
            blockers.fetch("/repos/a/b/issues/1")
        self.assertIsNone(urlopen.call_args.args[0].get_header("Authorization"))

    def test_whitespace_github_token_falls_through_to_gh_token(self):
        with mock.patch.dict(
            blockers.os.environ,
            {"GITHUB_TOKEN": "   ", "GH_TOKEN": " valid-token "},
            clear=True,
        ):
            self.assertEqual("valid-token", blockers.resolve_token())

    def test_gh_auth_token_fallback_targets_github_com_and_caches(self):
        blockers._gh_auth_token.cache_clear()
        completed = mock.Mock(returncode=0, stdout="gh-cli-token\n")
        with (
            mock.patch.dict(
                blockers.os.environ, {"GH_HOST": "ghe.example.com"}, clear=True
            ),
            mock.patch.object(
                blockers.subprocess, "run", return_value=completed
            ) as run,
        ):
            self.assertEqual("gh-cli-token", blockers.resolve_token())
            self.assertEqual("gh-cli-token", blockers.resolve_token())
        run.assert_called_once()
        self.assertEqual(
            ["gh", "auth", "token", "--hostname", "github.com"],
            run.call_args.args[0],
        )

    def test_missing_gh_cli_falls_back_cleanly(self):
        blockers._gh_auth_token.cache_clear()
        with (
            mock.patch.dict(blockers.os.environ, {}, clear=True),
            mock.patch.object(
                blockers.subprocess, "run", side_effect=FileNotFoundError
            ),
        ):
            self.assertIsNone(blockers.resolve_token())


class MainTest(unittest.TestCase):
    def test_exit_status_reflects_read_errors(self):
        for fetcher, expected in ((fake()[0], 0), (fake(fail="openapi")[0], 1)):
            with (
                self.subTest(expected=expected),
                mock.patch.object(blockers, "fetch", fetcher),
                mock.patch("sys.stdout", new_callable=io.StringIO),
            ):
                self.assertEqual(expected, blockers.main([]))

    def test_arguments_are_a_usage_error(self):
        with mock.patch("sys.stderr", new_callable=io.StringIO):
            self.assertEqual(2, blockers.main(["--x"]))


if __name__ == "__main__":
    unittest.main()
