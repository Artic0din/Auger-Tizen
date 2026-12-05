# API v2 Contracts Update Guide

Decoders live in `src/contracts/v2/*.ts`, operations in `src/api/*Operations.ts`, and fixture sync mechanics in `scripts/sync-apiv2-fixtures.sh`.

## Vendored fixtures

- `SOURCE` pins the API v2 contract, selected response fixtures, and both Settings subsets to the same `silo-server` commit.
- The Settings subsets use manifest revision 31 (SHA-256 `e22c8925d2104f1425b6e100bd174d98c59bd15a937a80b264bc001b24e3e0a5`).
- Run `SILO_SERVER_REPO=/path/to/silo-server scripts/sync-apiv2-fixtures.sh <server-ref>` to regenerate the fixtures and `SOURCE`, then record the new manifest revision and hash here.
- Some decoders follow `silo-server` Go handlers directly rather than `openapi.json` (e.g. `watchTogether.ts` from `internal/watchtogether/service.go` and `internal/api/handlers/watch_together.go`; 1–10 ratings from `silo-server` `a78b690f`).

## Required manual cross-repo audit when advancing `SOURCE`

`openapi.json` does not express audio-track ordinal indexing (`file:{effectiveFile}:audio:{n}`). Whenever `SOURCE` advances, inspect these three `silo-server` files to confirm audio ordinals still match:

1. `internal/catalog/detail.go`
2. `internal/apiv2/catalog_items.go`
3. `internal/api/handlers/playback_v3.go`

Also verify `x-silo-retry-safety` annotations on any new or changed operation (no local `openapi.json` is vendored).
