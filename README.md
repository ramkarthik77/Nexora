# STRATUM — Enterprise Security & Intelligence Platform
*Uncover Everything. Overlook Nothing.*

Point STRATUM at a folder of enterprise documentation, click **Build Estate Intelligence**, and get an evidence-backed
estate inventory, knowledge graph, security findings, dynamic framework assessments, incident impact analysis, Ask STRATUM and reports.
Everything runs locally with synthetic data and a deterministic **mock** AI (no external calls). Spec: `docs/specification.md`.

## Run it (Mac, Node 22+, PostgreSQL 16)
```bash
brew install postgresql@16 node && brew services start postgresql@16     # skip if already installed
createuser -s nexora 2>/dev/null; psql postgres -c "alter user nexora password 'nexora'"; createdb -O nexora nexora; createdb -O nexora nexora_test
cp .env.example .env            # then set NEXORA_ALLOWED_ROOTS to the absolute path of ./estate
npm install
npm run db:migrate && npm run estate:generate && npm run db:seed
npm run dev                     # terminal 1 → http://localhost:3000
npm run worker                  # terminal 2 (runs the pipeline in the background)
```
Sign in: `admin@stratum.local` / `nexora-demo-2027` (also analyst@, viewer@). Then **Overview → Build Intelligence → Start**.
Or, without the UI: `npm run build-intelligence`.

Docker alternative: `docker compose up --build` → http://localhost:3000.

## Test it yourself (no tokens needed)
```bash
npm run typecheck
npm test                         # unit + integration against local Postgres (nexora_test) — ~190 tests
npm run test:e2e                 # Playwright journeys: creates DB nexora_e2e, builds, starts web + worker itself
npx playwright install chromium  # once, before test:e2e
```
Scale/perf check: `npx tsx scripts/generate-scale-estate.ts --websites 1000 --out var/scale/estate-1000`, then
`NEXORA_ALLOWED_ROOTS=$PWD/var/scale npx tsx scripts/build-intelligence.ts --workspace demo --root var/scale/estate-1000 --full`.
Second ("unseen") estate for the generality test: `estate-unseen/` (different company, headers and framework structure).

## Docs
`docs/synthetic-estate.md` (documents + ground truth) · `docs/security-review.md` · `docs/screenshots/` · `CLAUDE.md` (architecture and conventions).
Internal identifiers keep the original `nexora` name (database, `NEXORA_*` env vars, cookie) for compatibility.
