# CI Rulesets and External Checks

Local workflows live in `.github/workflows/*.yml` and are cross-checked against `scripts/pr-gate.py` by `scripts/test-pr-gate.py`. This file records only the external GitHub settings not stored in Git.

## External GitHub Apps

- **`Kody Code Review`** (required in `scripts/pr-gate.py`) and **`Sourcery review`** (advisory) are installed GitHub Apps configured in repository settings, not workflow files. Their status context names cannot be changed from `.github/workflows/`.

## `main` branch ruleset

Configured in GitHub (`Settings > Rules > Rulesets > main`, outside Git). Required status check contexts:

- `All build and test checks`
- `Package and sign .wgt`
- `API v2 guard and automation script tests`
- `Gitleaks secret scan`
- `Standards / Repository baseline`
- `Standards / Pull request hygiene`

`scripts/pr-gate.py` additionally requires each individual build/UI shard job and `Kody Code Review`, plus zero unresolved review threads.

## Safely renaming a required check

Changing a job `name:` that the `main` ruleset requires will block the rename PR and open PRs unless coordinated across the workflow, the GitHub ruleset, and `REQUIRED_CHECKS` in `scripts/pr-gate.py`:

- **Staged switch (preferred):** add the new check alongside the old one, update the GitHub ruleset and `scripts/pr-gate.py` `REQUIRED_CHECKS` to require the new name once PRs report it, then remove the old check in a follow-up PR.
- **Direct switch (administrator bypass required):** update the workflow job name and `scripts/pr-gate.py` `REQUIRED_CHECKS` in one PR, merge it with an authorized administrator ruleset bypass (since `main` still requires the old check until the merge lands), and immediately update the ruleset context name in GitHub Settings.
