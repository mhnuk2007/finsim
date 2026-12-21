# FinSim Simulation Cockpit (`web/`)

Interactive frontend workbench for **FinSim** — visualize network topologies across selectable networks, register and join institutions with explicit capabilities, inject and atomically clear deterministic faults (`DELAY`, `TIMEOUT`, `DUPLICATE_DELIVERY` with optional workflow `stage` targeting, `RESPONSE_LOST_AFTER_PROCESSING` timeout behavior, optional PRNG `seed`, and `DELETE /api/v1/faults`), run transfers or chaos presets (including `Lost Ack After Processing ($50)` and `Test 409 Conflict`), inspect and advance simulated business time via the Virtual Clock header bar (`VirtualClockWidget`, with `Read-Only (Prod Guard)` awareness), inspect Two-Clocks (`virtualAt`, `TIME_ADVANCED`) execution trace waterfalls (with traversed `UNKNOWN` state and `Copy CLI`), share deep links via two-way URL query state (`?tab=&mode=&network=&tx=`), and resolve `UNKNOWN` transactions per ADR 0001.

Fonts (`Space Grotesk` and `JetBrains Mono`) are bundled locally via `@fontsource/*` (`web/src/main.tsx`), and query-parameterized views set `noindex, follow` (`web/src/lib/robotsMeta.ts` + `deploy/caddy/Caddyfile` `X-Robots-Tag`) while keeping canonical `/cockpit/` indexable and WCAG AA compliant.

## Quickstart (30 seconds — Zero Backend Required)

```bash
cd web
npm ci
npm run dev
```

Open `http://localhost:3000`. The Cockpit starts in **Demo Mode** with a stateful in-browser FinSim engine (`10^-8` fixed-point balances, deterministic seeded PRNG, and seeded `bank-a`/`bank-b` accounts including `ACC-1`, `ACC-2`, `ACC-CLOSED` for `AC04`, and `ACC-EUR` for `AM03` on `sandbox`), so you can test the full `TIMEOUT → UNKNOWN → Resolve` loop and rejection paths immediately without Java or Docker. Demo history lives in the current tab. A new tab cannot recover a payment from its ID. Live mode keeps up to 40 recent transfers in `localStorage` per API base URL. Server-side listing is tracked in [#170](https://github.com/mhnuk2007/finsim/issues/170).

For the [guided exercise](../docs/quickstart.md), use a fresh [hosted Demo tab](https://finsim.mhnuk2007.tech/cockpit/?tab=workbench&mode=demo&network=sandbox). Choose **Lost Ack After Processing ($50)** once, then **Resolve Transfer**. Expect the same $550 destination balance before and after confirmation. Check the header before acting. The production Compose configuration defaults to Live. Read the [known limitations](../docs/known-limitations.md) before testing replay or changing shared rules.

## Connecting to Live `finsim-api`

1. Start the backend stack from the repository root:
   ```bash
   docker compose up -d
   ```
2. Run `npm run dev` inside `web/` and switch the top-bar toggle from **Demo Mode** to **Live API** (or configure the runtime **Live API Base URL** and optional session-only **Operator Token** in the top-bar popover; the token is held in memory / `sessionStorage` only and sent as `Authorization: Bearer <token>`).
3. Vite proxies `/api/*` and `/actuator/*` to `http://localhost:8080` by default (override via `VITE_API_TARGET`). For hosted deployments, either serve behind the bundled Caddy reverse proxy (`VITE_DEFAULT_MODE=live` and `VITE_API_BASE_URL=""` for same-origin `/api/*`), or set `VITE_API_BASE_URL` / runtime Base URL to your hosted endpoint (with your origin added to `FINSIM_CORS_ALLOWED_ORIGINS`). When guarded endpoints return `401` or `403 ADMIN_DISABLED`, the header surfaces a **Read-Only Mode** badge while read-only directory/trace/clock views stay active.

## Build, Typecheck & Test

```bash
npm run typecheck
npm run test        # Vitest unit and component tests (16 test files, 83 tests covering Cockpit fault, trace, network, clock, and robots regressions)
npm run build
```

## Docker & Caddy (Oracle Cloud ARM64 / AMD64)

`web/Dockerfile` uses `caddy:2-alpine` (matching `deploy/caddy/Caddyfile` and `docker-compose.prod.yml`) to serve the built static Cockpit with gzip/zstd compression, immutable `Cache-Control` for hashed `/assets/*`, SPA fallback, and `/healthz`:

```bash
docker build -t finsim-web ./web
docker run -p 3000:80 finsim-web
```

In production, [`docker-compose.prod.yml`](../docker-compose.prod.yml) and [`deploy/caddy/Caddyfile`](../deploy/caddy/Caddyfile) build `finsim-web` with `VITE_DEFAULT_MODE=live` and `VITE_BASE_PATH=/cockpit/`, routing `/api/*`, `/actuator/health*`, `/swagger-ui*` (including `/swagger-ui.html`), and `/v3/api-docs*` to `finsim-api:8080`, `/cockpit/*` to `finsim-web:80`, and the root fallback `handle` to `finsim-site:80`.
