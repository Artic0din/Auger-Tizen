# Diagnostics Relay Worker

Cloudflare Worker (`workers/diagnostics-relay/worker.js`) turning Auger diagnostics reports into GitHub issues. Worker modules and shared fixtures (`test/native/fixtures/diagnostics-relay/*.js`) must stay Node-free ES modules so a TV browser harness can import them.

## Deploy

1. Create a fine-grained GitHub PAT scoped **only** to `Artic0din/Auger-Tizen` with `Issues: Read and write` (no other permissions).
2. Add `GITHUB_TOKEN` to the Cloudflare Worker as type **Secret**, never **Text**: every deploy overwrites Text variables with `wrangler.toml` `[vars]`, causing HTTP 503 `relay_not_configured`.
   - CLI alternative: `npx wrangler secret put GITHUB_TOKEN` then `npx wrangler deploy`.
   - `.github/workflows/deploy-diagnostics-worker.yml` checks for the `GITHUB_TOKEN` secret on the Worker and **fails (`exit 1`)** if missing.
3. Smoke test:
   ```sh
   curl -i -X POST https://auger-diagnostics.plaintextlab.com/report \
     -H 'Content-Type: application/json' \
     -d '{"v":1}'
   ```
   A valid 400 validation response confirms the Worker is live (503 means `GITHUB_TOKEN` secret is missing).
