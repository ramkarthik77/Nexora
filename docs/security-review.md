# STRATUM — Security & code-quality review

Date: 2026-12-17 · Reviewer: independent security/code-quality review (agent) · Spec references: §21 Security and governance, §27 Mandatory negative testing.

## Scope

- Every API route under `src/app/api/**` (71 route modules / methods at time of review, including the pipeline, review and evidence-root APIs).
- Services they call: `src/server/{estate,dashboard,security,assessments,response,ai,reports,roadmap,settings}`, `search.ts`, `auth.ts`, `api.ts`, `paths.ts`, `jobs.ts`.
- Pipeline area (`src/server/pipeline/**`, `src/server/intelligence/**`, `src/worker/**`) was **reviewed read-only** (owned by another engineer); issues are listed in [Pipeline area — issues for the lead](#pipeline-area--issues-for-the-lead).
- Login page / redirect handling (`src/app/login`), report HTML renderer, global response headers (`next.config.ts`).

## Method

1. Manual read of every route handler and every SQL statement in the services above, checking workspace scoping, role, input validation, SQL construction, error mapping and bounds.
2. Automated tests that exercise the real handlers in-process with real sessions against PostgreSQL (`nexora_test`):
   - `tests/integration/authz.test.ts` — imports **every** route module, asserts every exported method is classified in the authorization matrix below, then checks: unauthenticated → 401 on every non-public route; every role below the minimum → 403 (viewers can never mutate, analysts can never reach admin actions); every read route is reachable at its minimum role without 4xx-auth/5xx; cross-origin mutation (foreign `Origin`, `Origin: null`, `Sec-Fetch-Site: cross-site`) → 403 even for admins, including login; session expiry, logout and user disable revoke access; no stack traces/SQL text in error bodies.
   - `tests/integration/tenant-isolation.test.ts` — builds two complete workspaces (documents, claims, entities, frameworks, sections, controls, mappings, assessments, results, findings, debt, investigations, conversations, jobs, policies, report snapshots, pipeline runs, conflicts, evidence roots). For **every dynamic `[id]` route and method** (enforced by the test: a new dynamic route without a case fails) an admin of workspace A requesting workspace B's ids gets **404**, no B data appears in the body, and B's rows are unchanged afterwards; mixed cases (own parent + foreign child: own assessment + foreign control, own control + foreign mapping, own finding + foreign duplicate target, own framework + foreign version) are covered; another user's conversation in the same workspace is 404. Every `[id]` route returns **400** for `not-a-uuid`. Id-like query/body parameters are covered (`graph?focus`, `graph/blast?id`, `graph?ids`, `entities?ids`, `gaps?entity`, report preview/generate entity and framework version, assistant conversation and context entity, assessment framework/scope, investigation target, debt entity/dependencies, pipeline root, bulk claim review, search).
   - `tests/unit/security.test.ts` — open-redirect sanitiser, HTML report escaping of document-derived strings (stored XSS), export headers (file name, `no-store`, CSP sandbox), secret masking, untrusted-delimiter neutralisation.
3. `npx tsc --noEmit` and `npx vitest run tests/integration tests/unit`.

## Findings

Severity: Critical / High / Medium / Low / Info. Status: **Fixed** (in this review), **Open** (for the owner), **Accepted** (documented residual risk).

| # | Sev | Location | Finding | Fix / status |
|---|-----|----------|---------|--------------|
| S1 | Medium | `src/app/login/page.tsx` | Open redirect after login: `next` accepted anything starting with `/` but not `//`, so `/\evil.example` and `/%09/evil.example` (browsers normalise `\` and strip tab/CR/LF → `//evil.example`) redirected off-site. A repeated `next` parameter (array) crashed the page (500). | **Fixed** — `src/lib/safe-redirect.ts` `safeNext()` rejects non-strings, protocol-relative, backslash and control characters; unit-tested. |
| S2 | Medium | All `[id]` routes (`src/server/api.ts`) | Malformed ids produced inconsistent results: some services 404, others passed the value to PostgreSQL (`/^[0-9a-f-]{36}$/` accepts 36 dashes) → `invalid input syntax for type uuid` → 500. Query params (`?assessment=`, `?from=`) had the same issue. | **Fixed** — `route()` validates every path param named `id`/`…Id` as a UUID → **400**; `errorResponse()` maps PostgreSQL input-format errors (22P02, 22007, 22008, 22003, 22023) to 400 with a generic message (no SQL text). Test covers every dynamic route. |
| S3 | Medium | `src/server/api.ts` `assertSameOrigin` | `new URL(origin)` threw on `Origin: null` (sandboxed frames, some redirects) → 500 instead of 403; `Sec-Fetch-Site: cross-site` was not considered. | **Fixed** — malformed/`null` origin → 403; `Sec-Fetch-Site: cross-site` → 403. Exported for reuse. |
| S4 | Low | `src/app/api/auth/login`, `auth/logout` | Login and logout had no same-origin check (login CSRF / forced logout). Logout was not audited. Throttle map could grow without bound. | **Fixed** — both call `assertSameOrigin`; logout writes `auth.logout`; throttle map pruned. |
| S5 | Low | `src/app/api/health/route.ts` | Unauthenticated health check disclosed Node version, git SHA, PostgreSQL server version, migration file names, worker timings and raw DB error text (fingerprinting). | **Fixed** — unauthenticated callers get status + per-component booleans + app version; signed-in users get full diagnostics (Settings → System unchanged). |
| S6 | Low | `src/server/settings/index.ts` `jobStatus` | Jobs with `workspace_id is null` were shown to every workspace (including `last_error`). | **Fixed** — jobs list/counts scoped strictly to the session workspace. |
| S7 | Low | `src/server/settings/index.ts` `retryJob` | Retrying another workspace's job returned 409 (existence-ambiguous but inconsistent with the 404 contract). | **Fixed** — 404 when not in the workspace, 409 only for own non-retryable jobs. Test updated. |
| S8 | Low | `src/server/settings/index.ts` `queryAudit` | `actor`/`q` filters interpolated into ILIKE patterns without escaping `%`/`_`/`\` (not injection — parameterised — but wildcard semantics). | **Fixed** — escaped. |
| S9 | Low | `src/server/reports/render-html.ts` | Metric `tone` (class attribute) and bar values were not escaped/coerced. Currently server-generated, but snapshots are persisted JSON. | **Fixed** — escaped/coerced; unit test injects markup into every model field. |
| S10 | Low | `src/server/reports/index.ts` `downloadResponse` | HTML reports opened inline (`?inline=1`) run on the app origin with `script-src 'unsafe-inline'`. All content is escaped, but any future escaping bug would be same-origin XSS with API access. | **Fixed (defence in depth)** — CSP adds `sandbox allow-scripts allow-popups` (opaque origin: no cookies, no API calls), `base-uri 'none'`, `form-action 'none'`. |
| S11 | Info | `next.config.ts` | Missing `Permissions-Policy` / `Cross-Origin-Opener-Policy`. | **Fixed** — added. (No app-wide CSP: see residual risks.) |
| S12 | Low | `src/server/auth.ts` | `sessions.last_seen_at` was never updated (Settings → Users showed login time as "last seen"); expired sessions were never purged (they were correctly rejected). | **Fixed** — throttled `last_seen_at` update (≤ 1 write / 5 min / session); expired sessions purged on login. |
| Q1 | Medium (correctness) | `src/server/reports/builders.ts` assessment report | Section filter included only the section and its **direct** children — controls in deeper subsections were silently omitted, contradicting unlimited-depth frameworks (§9). | **Fixed** — recursive CTE over the section subtree (workspace + version scoped, depth-guarded). |
| Q2 | Low (bounds) | `listFindings`, `listDebt`, `listInvestigations`, `listAssessments` | Unbounded list queries. | **Fixed** — hard caps (5000 / 2000 / 500 / 500). Inventory, documents, graph, relationships, gaps, audit, review queues were already paginated/limited. |
| Q3 | Info | `src/server/{security,assessments,response,reports}` | Five local copies of a loose `isUuid = /^[0-9a-f-]{36}$/i`; `estate/common.ts` has the strict one. | **Accepted** — now harmless (route layer validates strictly, DB errors map to 400). Consolidate onto `estate/common.isUuid` when those files are next touched. |
| Q4 | Info | `refreshSuggestions`, `regenerateRoadmap`, `decideControl` (shared reflection), `inheritSharedDecisions` | Per-row UPDATE/INSERT loops inside one transaction (N statements for N controls / roadmap items). Fine at hundreds of rows; would be slow at many thousands. | **Open (perf)** — batch with `unnest()` if frameworks with >2k controls are expected. |
| Q5 | Info | `loadGraph` (response/graph.ts) | Impact, blast radius, recovery and incident reports load the whole workspace graph per request. Acceptable for the synthetic estates (≈ thousands of nodes); a cache keyed on the last pipeline run would help at 50k+. | **Open (perf)** |
| Q6 | Info | Duplicate logic | Impact/blast radius is already consolidated on `response/blast-radius.ts` (graph, assistant, reports and investigations delegate to it). ILIKE escaping is implemented three times (`estate/common.likePattern`, `search.ts`, `investigations.searchTargets`, now `settings.likeEsc`). | **Accepted** — identical behaviour; consolidate opportunistically. |

### Checks that passed (no defect)

- **Tenant isolation**: every service query filters by the session `workspace_id`; workspace id is never read from request input. Child-id lookups join through the parent and re-check the workspace (control→framework_version, mapping→control, result→assessment, finding→duplicate, message→conversation (+ `user_id`), report snapshot, roadmap item, investigation, debt dependencies, pipeline run, claim, conflict, evidence root). Verified by `tenant-isolation.test.ts`.
- **SQL injection**: all values are bind parameters. Dynamic SQL fragments are limited to whitelisted sort columns (`SORTS` maps in documents/entities), whitelisted column names (`FIELD_MAP` in debt), constant fragments, and `$n` placeholders. User text in ILIKE is escaped (estate, search, investigations, audit).
- **Path traversal**: evidence folders go through `authorizeFolder` (realpath, must be inside `NEXORA_ALLOWED_ROOTS`, symlink escapes rejected) at registration **and** at every run; discovery skips links resolving outside the root (`isInside`). Backups use a server-generated file name in `var/backups`; no route accepts a file path for reading. Export file names are slugged (`[a-z0-9-]`), so `Content-Disposition` cannot be injected.
- **XSS**: no `dangerouslySetInnerHTML`/`innerHTML` in `src/`. React escapes all document text. HTML report renderer escapes every string (unit-tested). XLSX/CSV exports neutralise formula injection (`reports.test.ts`).
- **Secrets**: redaction happens in pipeline stage 2 (`redactDocument`) **before** segments, `document_content` and claims are stored; downstream consumers read only stored segments/claims — no service re-reads evidence files. The assistant masks again (`maskSecrets`) and bounds snippets; reports use `snippet()`. Backup errors strip credentials from connection strings.
- **AI safety**: document text reaches a provider only inside `<untrusted_document_excerpt>` blocks with delimiter look-alikes neutralised; the system prompt declares it data. The mock provider composes answers only from tool results (database facts) and never interprets snippet text. The Anthropic provider is disabled unless `NEXORA_AI_PROVIDER=anthropic` **and** `NEXORA_AI_PROVIDER_APPROVED=true`; selecting it otherwise is refused (403) and audited. Output is zod-validated (`AssistantAnswerSchema`, `LIMITS` bounds) and citations are restricted to tool-produced, workspace-owned documents. Provider failure is an explicit 503 unless the workspace opted into the approved local fallback, which is labelled in the answer.
- **Sessions**: 256-bit random opaque token, stored as SHA-256; cookie `HttpOnly`, `SameSite=Lax`, `Path=/`, 12 h; `Secure` when `NEXORA_SECURE_COOKIES=true`; expiry enforced in SQL; logout deletes the row; disabling a user deletes their sessions and disabled users are rejected at lookup; role is read from `memberships` on every request (role changes apply immediately). Passwords: scrypt (N=16384), timing-safe compare, constant work for unknown users. Login throttle: 5 failures / account / minute.
- **Error handling**: `route()` maps `HttpError`, `ZodError` and PostgreSQL input errors to JSON 4xx; everything else is logged server-side and returns a generic 500 body (no stack, no SQL). Request bodies are zod-validated with length limits.
- **Audit**: all security-relevant mutations call `audit()` inside their transaction (login/logout/failed login, user/role changes, policy versions, framework activation, AI settings and refusals, backups, retention, finding/debt/control/mapping decisions, investigations, reports and exports, evidence roots, pipeline runs, claim/conflict review).

## Authorization matrix (route × method × minimum role)

Enforced by `route(minRole, …)` and asserted exhaustively by `tests/integration/authz.test.ts` (a route/method missing from this matrix fails the test). `public` = no session required. Admin-only services additionally call `requireAdmin()`.

| Route | GET | POST | PUT | PATCH | DELETE |
|---|---|---|---|---|---|
| `/api/auth/login` | | public (same-origin, throttled) | | | |
| `/api/auth/logout` | | public (same-origin) | | | |
| `/api/auth/me` | viewer | | | | |
| `/api/health` | public (status only; details when signed in) | | | | |
| `/api/dashboard`, `/api/priority`, `/api/posture`, `/api/recovery`, `/api/search` | viewer | | | | |
| `/api/entities`, `/api/entities/[id]`, `/api/entities/applications`, `/api/entities/infrastructure` | viewer | | | | |
| `/api/documents`, `/api/documents/[id]`, `/api/gaps` | viewer | | | | |
| `/api/graph`, `/api/graph/blast`, `/api/graph/relationships`, `/api/impact/[entityId]` | viewer | | | | |
| `/api/findings` | viewer | | | | |
| `/api/findings/[id]` | viewer | | | analyst | |
| `/api/findings/[id]/transition`, `/duplicate`, `/events` | | analyst | | | |
| `/api/debt` | viewer | analyst | | | |
| `/api/debt/[id]` | viewer | | | analyst | |
| `/api/frameworks`, `/api/frameworks/[id]/diff`, `/api/frameworks/versions/[versionId]` | viewer | | | | |
| `/api/assessments` | viewer | analyst | | | |
| `/api/assessments/[id]` | viewer | | | | |
| `/api/assessments/[id]/results/[controlId]` | | analyst | | | |
| `/api/controls/[id]` | viewer | | | | |
| `/api/controls/[id]/mappings` | | analyst | | | |
| `/api/controls/[id]/mappings/[mappingId]` | | | | analyst | |
| `/api/investigations`, `/api/investigations/targets` | viewer | analyst (`investigations` only) | | | |
| `/api/investigations/[id]` | viewer | | | analyst | |
| `/api/assistant` | viewer | viewer ¹ | | | |
| `/api/assistant/[id]` | viewer (own) | | | | viewer (own) ¹ |
| `/api/reports`, `/api/reports/options`, `/api/reports/preview` | viewer | analyst (`reports` only) | | | |
| `/api/reports/[id]`, `/api/reports/[id]/export` | viewer | | | | |
| `/api/roadmap` | viewer | analyst | | | |
| `/api/roadmap/export` | viewer | | | | |
| `/api/jobs` | viewer | | | | |
| `/api/jobs/[id]/retry` | | admin | | | |
| `/api/policies` | viewer | admin | | | |
| `/api/policies/[id]` | | | | admin | |
| `/api/settings` | viewer | | | admin | |
| `/api/settings/ai` | viewer | analyst ² | admin | | |
| `/api/settings/backup` | admin | admin | | | |
| `/api/settings/frameworks` | viewer | | | | |
| `/api/settings/frameworks/[id]` | | | | admin | |
| `/api/settings/retention` | | admin | | | |
| `/api/users` | admin | admin | | | |
| `/api/users/[id]` | | | | admin | |
| `/api/audit` | admin | | | | |
| `/api/evidence-roots` | viewer | admin | | | |
| `/api/evidence-roots/[id]` | | | | | admin |
| `/api/pipeline/runs` | viewer | analyst | | | |
| `/api/pipeline/runs/[id]` | viewer | | | | |
| `/api/pipeline/runs/[id]/cancel` | | analyst | | | |
| `/api/review`, `/api/review/conflicts` | viewer | | | | |
| `/api/review/claims` | viewer | analyst | | | |
| `/api/review/claims/[id]`, `/api/review/conflicts/[id]` | | analyst | | | |

¹ Documented exceptions: asking Ask STRATUM is a read over workspace records; the conversation persisted is the user's own (scoped by `user_id`), and deleting it affects only the user's own data. ² Provider health check: no state change besides an audit entry; the external provider is only contacted when approved by environment flags.

All mutating routes additionally enforce the same-origin (CSRF) check.

## Pipeline area — issues for the lead

Reviewed read-only (`src/server/pipeline/**`, pipeline/review/evidence-root routes). Authorization and tenant isolation of these routes pass the tests above. Items to route to the pipeline owner:

| # | Sev | Location | Issue | Suggested fix |
|---|-----|----------|-------|---------------|
| P1 | Low | `pipeline/stages/understand.ts` `understandOne` | Reads `path.join(ctx.rootPath, d.rel_path)` without re-checking `isInside(root, abs)`. Discovery checks symlinks, but a file replaced by a symlink between Discover and Understand (TOCTOU) would be read from outside the authorized root. | Call `isInside(ctx.rootPath, abs)` (realpath) before `readFileSync`; mark `unreadable` with an explicit message otherwise. |
| P2 | Low | `pipeline/review-service.ts` `listClaims` + `api/review/claims` GET | `q` is interpolated into an ILIKE pattern without escaping `%`/`_`/`\` and is not length-capped at the route. | Use `estate/common.likePattern(q.slice(0, 200))`. |
| P3 | Low | `pipeline/index.ts` `getRunDetail` (`GET /api/pipeline/runs/[id]`, viewer) | Returns `root_path` (absolute server filesystem path) to viewers. | Return the label only to non-admins, or omit `root_path`. |
| P4 | Info | `server/jobs.ts` `claimJob` | Jobs whose lease expired (worker crash) are re-claimed regardless of `attempts >= max_attempts`; a job that crashes the worker every time is retried forever. | In the claim query, transition expired-lease jobs with `attempts >= max_attempts` to `failed` ("worker crashed repeatedly") instead of re-claiming. |
| P5 | Info | `pipeline/stages/understand.ts` | `validateSkillPackage(buf)` runs on the raw (pre-redaction) buffer; its `summary` is stored in `documents.flags`. Confirm the summary only contains manifest metadata (no free text that could carry secrets). | Pass summary through `redactText` or whitelist its fields. |
| P6 | Info | `tests/integration/consistency.test.ts` (new, in progress) | Calls `listEntities(ws, { types: [...] })` — the parameter is `type`; at the time of review the test failed with `malformed array literal` because a string reached the `text[]` parameter. Not a product defect (routes always pass arrays via `listParam`). | Fixed by its owner during the review (suite now green). |

## Residual risks (accepted / production hardening)

- **No app-wide Content-Security-Policy** for Next.js pages (needs nonce-based CSP for Next inline scripts). Mitigated by React escaping, no raw HTML sinks, `X-Frame-Options: DENY`, `nosniff`.
- **`Secure` cookie flag is opt-in** (`NEXORA_SECURE_COOKIES=true`) so local `http://` works; production behind TLS must set it, plus HSTS at the proxy.
- **Login throttling is per process and per account** (in-memory). Multi-instance deployments and per-IP limiting need a shared store or the SSO provider (production uses enterprise SSO per §21).
- **`pg_dump` receives the database URL (including password) on its command line** (visible to local process listings). Use `PGPASSFILE`/`PGPASSWORD` in production.
- **Settings GET is viewer-readable** and shows the authorized evidence roots (server paths) and AI environment flags (booleans only, never key values). Acceptable for an internal tool; restrict to admins if paths are sensitive.
- **Encryption at rest** relies on the PostgreSQL volume/disk encryption of the deployment; retention is enforced by `POST /api/settings/retention` (manual trigger, no scheduler).
- Performance notes Q4/Q5 above.

## Verification

- `npx tsc --noEmit` — clean.
- `npx vitest run tests/integration tests/unit` — 14 files, 163 tests, all passing. New suites: `authz.test.ts` (8 tests), `tenant-isolation.test.ts` (4 tests over 39 cross-workspace cases + 39 malformed-id cases + 20 parameter cases), `unit/security.test.ts` (14 tests).
