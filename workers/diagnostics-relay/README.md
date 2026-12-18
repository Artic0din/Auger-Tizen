# Diagnostics Relay Worker

Cloudflare Worker (`workers/diagnostics-relay/worker.js`) turning Auger diagnostics reports into GitHub issues. Worker modules and shared fixtures (`test/native/fixtures/diagnostics-relay/*.js`) must stay Node-free ES modules so a TV browser harness can import them.

## Deploy

1. Create a fine-grained GitHub PAT scoped **only** to `threadalus/Auger-Tizen` with `Issues: Read and write` (no other permissions).
2. Add `GITHUB_TOKEN` to the Cloudflare Worker as type **Secret**, never **Text**: every deploy overwrites Text variables with `wrangler.toml` `[vars]`, causing HTTP 503 `relay_not_configured`.
   - CLI alternative (run from `workers/diagnostics-relay` so Wrangler reads its `wrangler.toml`): `cd workers/diagnostics-relay && npx wrangler secret put GITHUB_TOKEN && npx wrangler deploy`.
   - `.github/workflows/deploy-diagnostics-worker.yml` checks for the `GITHUB_TOKEN` secret on the Worker and **fails (`exit 1`)** if missing.
3. Smoke test:
   - Liveness and secret presence (HTTP 400 confirms the Worker is live and `GITHUB_TOKEN` is set; 503 means the secret is missing):
     ```sh
     curl -i -X POST https://auger-diagnostics.plaintextlab.com/report \
       -H 'Content-Type: application/json' \
       -d '{"v":1}'
     ```
   - End-to-end GitHub issue creation (confirms token scope and validity; close the test issue afterwards):
     ```sh
     curl -i -X POST https://auger-diagnostics.plaintextlab.com/report \
       -H 'Content-Type: application/json' \
       -d '{"v":1,"app":"0.2.1","tv":"QE65S95C"}'
     ```
