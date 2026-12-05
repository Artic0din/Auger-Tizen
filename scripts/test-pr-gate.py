#!/usr/bin/env python3

import importlib.util
from pathlib import Path
import re
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location("pr_gate", Path(__file__).resolve().parent / "pr-gate.py")
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

HEAD = "350887ea7ddadc34d4b53c7eb489fd56c6a6f704"


def check(name, conclusion="SUCCESS", started="2026-11-22T06:00:00Z", status="COMPLETED"):
    return {"name": name, "status": status, "conclusion": conclusion, "startedAt": started}


def ready_pr(**changes):
    pr = {"state": "OPEN", "mergeable": "MERGEABLE", "headRefOid": HEAD,
          "statusCheckRollup": [check(name) for name in gate.REQUIRED_CHECKS], "comments": []}
    pr.update(changes)
    return pr


class VerdictTest(unittest.TestCase):
    def test_ready_when_every_gate_passes(self):
        self.assertEqual(f"READY {HEAD}", gate.verdict(ready_pr(), [{"isResolved": True, "path": "a", "line": 1}]))

    def test_a_later_passing_run_replaces_a_stale_failure(self):
        rollup = ready_pr()["statusCheckRollup"] + [check("Typecheck, build, and native unit tests", "FAILURE", "2026-11-22T05:00:00Z")]
        self.assertTrue(gate.verdict(ready_pr(statusCheckRollup=rollup), []).startswith("READY"))
        rollup.append(check("Typecheck, build, and native unit tests", "FAILURE", "2026-11-22T07:00:00Z"))
        self.assertEqual("check not passing: Typecheck, build, and native unit tests=FAILURE", gate.verdict(ready_pr(statusCheckRollup=rollup), []))

    def test_a_running_check_is_pending(self):
        rollup = ready_pr()["statusCheckRollup"] + [check("Kody Code Review", None, "2026-11-22T07:00:00Z", "IN_PROGRESS")]
        self.assertEqual("check not passing: Kody Code Review=PENDING", gate.verdict(ready_pr(statusCheckRollup=rollup), []))

    def test_a_queued_rerun_outranks_an_older_pass(self):
        rollup = ready_pr()["statusCheckRollup"] + [check("Typecheck, build, and native unit tests", None, "0001-01-01T00:00:00Z", "QUEUED")]
        self.assertEqual("check not passing: Typecheck, build, and native unit tests=PENDING", gate.verdict(ready_pr(statusCheckRollup=rollup), []))

    def test_a_stuck_older_run_does_not_mask_a_newer_pass(self):
        rollup = ready_pr()["statusCheckRollup"] + [check("Typecheck, build, and native unit tests", None, "2026-11-22T05:00:00Z", "IN_PROGRESS")]
        self.assertTrue(gate.verdict(ready_pr(statusCheckRollup=rollup), []).startswith("READY"))

    def test_unknown_mergeability_asks_for_a_retry(self):
        self.assertEqual("mergeability UNKNOWN: GitHub is still computing it, run again shortly",
                         gate.verdict(ready_pr(mergeable="UNKNOWN"), []))

    def test_a_conflicting_branch_names_the_fix_not_the_missing_checks(self):
        result = gate.verdict(ready_pr(mergeable="CONFLICTING", statusCheckRollup=[]), [])
        self.assertEqual("conflicts with main: merge main into the branch", result)

    def test_a_required_check_that_never_reported_fails(self):
        for name in (
            "Playwright UI tests (shard 3/3)",
            "All build and test checks",
            "Package and sign .wgt",
            "Gitleaks secret scan",
            "API v2 guard and automation script tests",
            "Standards / Repository baseline",
            "Standards / Pull request hygiene",
        ):
            with self.subTest(name=name):
                rollup = [c for c in ready_pr()["statusCheckRollup"] if c["name"] != name]
                self.assertEqual(f"check not reported: {name}", gate.verdict(ready_pr(statusCheckRollup=rollup), []))

    def test_unresolved_threads_are_listed(self):
        threads = [{"isResolved": False, "path": "src/ui/a.ts", "line": 4}, {"isResolved": True, "path": "b", "line": 1}]
        self.assertEqual("1 unresolved thread(s): src/ui/a.ts:4", gate.verdict(ready_pr(), threads))



class MainTest(unittest.TestCase):
    def test_a_push_between_reads_asks_for_a_rerun(self):
        threads = {"data": {"repository": {"pullRequest": {"headRefOid": "0" * 40,
                   "reviewThreads": {"totalCount": 0, "nodes": []}}}}}
        with mock.patch.object(gate, "gh", side_effect=[ready_pr(), threads]), \
                mock.patch.object(gate.sys, "argv", ["pr-gate.py", "826"]), \
                mock.patch("builtins.print") as printed:
            self.assertEqual(1, gate.main())
        printed.assert_called_once_with("#826 was pushed to while being checked; run again")


class WorkflowAlignmentTest(unittest.TestCase):
    def test_required_checks_match_local_workflows_and_release_trigger(self):
        workflows_dir = Path(__file__).resolve().parent.parent / ".github" / "workflows"
        job_names: set[str] = set()
        workflow_names: dict[str, str] = {}
        # External reusable workflow checks whose child job names live in Artic0din/devkit.
        reusable_workflow_checks = {
            ("Standards", "Artic0din/devkit/.github/workflows/baseline.yml@"): {
                "Standards / Repository baseline",
                "Standards / Pull request hygiene",
            },
        }
        for path in sorted(workflows_dir.glob("*.yml")):
            text = path.read_text(encoding="utf-8")
            wf_match = re.search(r"^name:\s*(.+?)\s*$", text, re.MULTILINE)
            if wf_match:
                workflow_names[path.name] = wf_match.group(1).strip("'\"")
            for block in re.split(r"(?m)^  [a-zA-Z0-9_-]+:\s*(?:#.*)?$", text)[1:]:
                jm = re.search(r"^\s{4}name:\s*(.+?)\s*$", block, re.MULTILINE)
                if not jm:
                    continue
                name = jm.group(1).strip("'\"")
                uses_match = re.search(r"^\s{4}uses:\s*(\S+)", block, re.MULTILINE)
                if uses_match:
                    uses_ref = uses_match.group(1)
                    for (caller_name, workflow_prefix), child_checks in reusable_workflow_checks.items():
                        if name == caller_name and uses_ref.startswith(workflow_prefix):
                            job_names.update(child_checks)
                    continue
                if "${{ matrix.shard }}" in name:
                    shard_match = re.search(r"^\s+shard:\s*\[([^\]]+)\]", block, re.MULTILINE)
                    self.assertIsNotNone(shard_match, f"matrix.shard list not found in {path.name}")
                    shards = [s.strip().strip("'\"") for s in shard_match.group(1).split(",") if s.strip()]
                    self.assertTrue(shards, f"matrix.shard list is empty in {path.name}")
                    for shard in shards:
                        job_names.add(name.replace("${{ matrix.shard }}", shard))
                else:
                    job_names.add(name)

        external_apps = {"Kody Code Review"}
        for required in gate.REQUIRED_CHECKS:
            if required in external_apps:
                continue
            self.assertIn(required, job_names, f"REQUIRED_CHECKS entry {required!r} has no matching workflow job name")

        release_text = (workflows_dir / "release.yml").read_text(encoding="utf-8")
        trigger_match = re.search(r'workflows:\s*\["([^"]+)"\]', release_text)
        self.assertIsNotNone(trigger_match, "release.yml workflow_run.workflows not found")
        self.assertEqual(trigger_match.group(1), workflow_names["tizen-build.yml"])


if __name__ == "__main__":
    unittest.main()
