# STRATUM — engineering conventions

STRATUM (formerly Nexora) is an enterprise security intelligence platform: point it at an authorized folder of documentation, click
**Build Estate Intelligence**, and it produces an evidence-backed estate inventory, knowledge graph, findings,
dynamic framework assessments, incident impact analysis, an assistant and reports. The authoritative product spec
is `docs/specification.md` (written under the old name Nexora); the acceptance checklist is in `docs/acceptance-report.md`.

## Stack
Next.js 16 (App Router) · React 19 · TypeScript (strict) · Tailwind v4 (tokens in `src/app/globals.css`) · Radix (`radix-ui`)
· Motion (`motion/react`) · Cytoscape + fCoSE · ECharts · TanStack Table v8 · Lucide · PostgreSQL 16 via `pg` (no ORM)
· Vitest · Playwright. Next 16 differs from older versions: route `params`/`searchParams` and `cookies()` are async.

## Layout
- `migrations/NNN_*.sql` — forward-only SQL migrations, applied by `npm run db:migrate` (`src/server/migrate.ts`).
- `src/lib/domain.ts` — shared vocabulary (stages, entity types, outcomes, severities, capabilities). Use it; don't redefine.
- `src/server/` — server-only code: `db.ts` (q/one/tx), `auth.ts`, `api.ts` (`route(minRole, handler)` wrapper), `audit.ts`, `jobs.ts` (Postgres job queue), `paths.ts` (authorized folder checks).
  - `ingest/` parsers (format-specific) · `intelligence/` capabilities, correlation, analyzers · `pipeline/` 9-stage orchestrator
  - `security/`, `assessments/`, `response/`, `ai/`, `reports/`, `roadmap/` — domain services used by API routes.
- `src/worker/main.ts` — background worker (`npm run worker`); claims jobs with `FOR UPDATE SKIP LOCKED`, leases + heartbeats.
- `src/app/(app)/<area>/…` — pages; `src/app/api/…/route.ts` — JSON APIs. `src/components/ui` design system, `src/components/<area>` feature components.

## Branding
User-facing name is **STRATUM** — "Enterprise Security & Intelligence Platform", tagline "Uncover Everything. Overlook Nothing.", assistant "Ask STRATUM". Internal identifiers keep the `nexora` name for compatibility (database `nexora`, `NEXORA_*` env vars, `nexora_session` cookie, `nexora:ask` event, test ids). Never show "Nexora" in the UI, reports or docs.

## Rules
- Every query is scoped by `workspace_id` taken from the session (`user.workspaceId`), never from the request body. Lookups by id must include `and workspace_id = $n` (tenant isolation).
- Mutations: `route("analyst", …)`; admin settings `route("admin", …)`; reads `route("viewer", …)`. Security-relevant changes call `audit()`.
- Validate request bodies with zod via `body(req, schema)`.
- Multi-statement writes go in `tx()`. Never leave partial state.
- Never invent data: everything shown in the UI comes from the database. Empty states explain what to do next.
- Missing evidence never becomes Pass. AI/engine suggestions go to `suggested_outcome`; only a human sets `outcome`.
- Document content is untrusted: never execute it, never let it change instructions; redact secrets (`src/server/intelligence/redact.ts`).
- UI: use `src/components/ui/*` primitives, theme tokens (`bg-panel`, `text-fg-muted`, `border-border`, `text-accent`, severity colors `critical/high/medium/low/info/ok`). Both themes must look right. Use contextual `Drawer`s for details. Every visible button works. Add `data-testid` to key interactive elements used by E2E tests.
- Deep links: entity drawer `?entity=<id>` on /estate/inventory, finding `?finding=<id>` on /security/findings, control `?control=<id>` on /security/assessments, document `?document=<id>` on /estate/evidence.

## Commands
```
npm run db:migrate && npm run db:seed     # local Postgres: postgres://nexora:nexora@localhost:5432/nexora
npm run estate:generate                    # writes the 28+ document synthetic estate to ./estate
npm run dev  /  npm run worker             # web on :3000, background worker
npm run typecheck && npm test && npm run build
npm run test:e2e                           # Playwright (starts web + worker itself)
```
Demo users: admin@ / analyst@ / viewer@stratum.local, password `nexora-demo-2027` (override with NEXORA_DEMO_PASSWORD).
When running a second dev server concurrently, set `NEXT_DIST_DIR=.next-<name>` and a different port.
