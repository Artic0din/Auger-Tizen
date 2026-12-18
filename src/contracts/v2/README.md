# API v2 Contracts Update Guide

Decoders live in `src/contracts/v2/*.ts`, operations in `src/api/*Operations.ts`, and fixture sync mechanics in `scripts/sync-apiv2-fixtures.sh`.

## `SOURCE` vs retained fixture snapshot

- `SOURCE` and the vendored `fixtures/` snapshot are pinned to `silo-server` commit `cdb2cc736016bf3fc5ee5f8b58459b3f8c6f6e0f` (`cdb2cc7360`); `SOURCE` can sit ahead of `fixtures/` when avoiding unrelated upstream fixture churn.
- `settings_contract_ok.json` and `settings_rows_216.json` are generated from `contracts/settings/v1/manifest.json` (v1, revision 37, SHA-256 `774e24adede5545d806720e4c7e5d1ab04bb928c3918b870141238541bf27fce`).
- `KEPT` fixtures in `scripts/sync-apiv2-fixtures.sh` bridge newer endpoints until the snapshot advances past them (then move them into `SELECTED`).
- Some decoders follow `silo-server` Go handlers directly rather than `openapi.json` (e.g. `watchTogether.ts` from `internal/watchtogether/service.go` and `internal/api/handlers/watch_together.go`; 1–10 ratings from `silo-server` `a78b690f`; episode `episode_number_end` and `spanned_episodes` from `internal/apiv2/catalog_items.go` at `ff0effd07a`, which adds only those optional fields and leaves audio ordinals unchanged).

## Required manual cross-repo audit when advancing `SOURCE`

`openapi.json` does not express audio-track ordinal indexing (`file:{effectiveFile}:audio:{n}`). Whenever `SOURCE` advances, inspect these three `silo-server` files to confirm audio ordinals still match:

1. `internal/catalog/detail.go`
2. `internal/apiv2/catalog_items.go`
3. `internal/api/handlers/playback_v3.go`

Also verify `x-silo-retry-safety` annotations on any new or changed operation (no local `openapi.json` is vendored).
