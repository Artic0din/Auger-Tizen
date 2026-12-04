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

Changing a job `name:` that the `main` ruleset requires will block open PRs unless coordinated:

- **Direct switch (no open PRs racing):** merge the workflow rename and immediately update the ruleset context name in GitHub Settings.
- **Staged switch (open PRs active):** add the new check alongside the old one, update the ruleset to require the new name once PRs report it, then remove the old name in a follow-up PR.
