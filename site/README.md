# FinSim Public Website & Docs Hub (`site/`)

Standalone Next.js (App Router) marketing site and technical documentation hub for FinSim, decoupled from the Vite + React 19 Simulation Cockpit (`web/`).

## Local Development

```bash
cd site
cp .env.example .env.local
npm install
npm run dev
```

The development server runs at `http://localhost:3001` (leaving port `3000` free for the `web/` Simulation Cockpit).

## Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_COCKPIT_URL` | `/quickstart` fallback (`https://finsim.mhnuk2007.tech` in `.env.example`) | Target URL for "Launch Simulation Cockpit" CTAs |
| `NEXT_PUBLIC_SITE_URL` | `https://finsim.dev` | Canonical origin for `sitemap.xml`, `robots.txt`, and Open Graph metadata |

## Verification

```bash
npm run typecheck
npm run build
```

## Routes

- `/` — Home landing page with interactive ADR 0001 horizon instrument, flight recorder, and `finsim/v1` conformance bench
- `/product` — Architecture, transfer state machine, and shipped-vs-planned matrix
- `/quickstart` — Demo Mode and Docker Compose quickstart
- `/docs`, `/docs/architecture`, `/docs/contract`, `/docs/unknown-reconciliation`, `/docs/fault-injection` — Technical documentation hub
- `/use-cases`, `/academia`, `/roadmap`, `/contributing`, `/about` — Audience, citation, roadmap, and governance pages
- `/sitemap.xml`, `/robots.txt` — Generated SEO routes

## Oracle Cloud / Docker Static Deployment

`site/` uses Next.js static export (`output: "export"`) served by `caddy:2-alpine` (`< 15 MB` RAM, zero Node.js runtime in production, `linux/amd64` and `linux/arm64` compatible):

```bash
docker build ./site \
  --build-arg NEXT_PUBLIC_COCKPIT_URL=https://finsim.mhnuk2007.tech \
  --build-arg NEXT_PUBLIC_SITE_URL=https://finsim.example.com \
  -t finsim-site
```

In `docker-compose.prod.yml` and `deploy/caddy/Caddyfile`, `finsim-site` serves at the root of `DOMAIN_NAME` while `finsim-web` is mounted at `/cockpit/` (`NEXT_PUBLIC_COCKPIT_URL=/cockpit/` by default). Set `NEXT_PUBLIC_SITE_URL=https://<DOMAIN_NAME>` in `.env` so canonical URLs and `sitemap.xml` match your domain.
