# STRATUM — Acceptance Report

Product: **STRATUM — Enterprise Security & Intelligence Platform** ("Uncover Everything. Overlook Nothing.")
Scope: *complete local application* (spec §30): synthetic data, real PostgreSQL persistence, deterministic **mock** AI, functioning UI, automated tests.
This is **not** the "complete enterprise-ready product": approved real-AI validation, SSO, authorized real-data validation and an external security review remain (see Limitations).

## 1. Verified results (last full run)

| Check | Result |
|---|---|
| `tsc --noEmit` (strict) | clean |
| Unit + integration tests (real PostgreSQL) | **205 / 205 passed**, 19 files |
| Playwright E2E (fresh DB, real worker, production build) | **81 / 81 passed**, ~3.3 min |
| Production build (`next build`) | passes |
| Accessibility (axe, WCAG 2.x A/AA rules) | 27 routes × light/dark: no serious/critical violations |
| Second ("unseen") estate | builds and is extracted correctly (6 services, 13 certificates, 3rd framework 6 families / 18 controls) |

E2E breakdown: 14-step first-time journey (§24) 14/14 · negative scenarios (§27) 8/8 · UI quality + a11y 55/55 · responsive (Pixel 7 + 820 px) 4/4.

## 2. Performance (reference: 4-vCPU cloud container, local PostgreSQL 16)

Full pipeline from raw documents (generated scale estates, `scripts/generate-scale-estate.ts`):

| Estate | Full build |
|---|---|
| Primary synthetic estate (33 files) | ~3.6 s |
| 300 websites | 3.0 s |
| 1,000 websites | 7.4 s |
| 5,000 websites | 29.2 s (was 562 s before the extract/index fixes) |

Read side at 5,000 websites (service level, warm): dashboard 305 ms · estate search 17 ms · graph default 76 ms · graph focused 28 ms · blast radius of the busiest dispatcher 583 ms. Targets in §26 (dashboard < 2 s, search < 500 ms, focused graph < 2 s): met.
Not measured: browser rendering time of a 5,000-node graph (the API caps responses at 400 nodes and expands progressively), concurrent-user load.

## 3. Definition-of-Done traceability (spec §25)

Evidence key — **I** integration/unit test file · **E** Playwright spec · **M** measured result in this report.

### Core platform
| Requirement | Status | Evidence |
|---|---|---|
| Installs and starts locally | Met (local Node + Postgres; Docker Compose supplied but **not exercised** here) | README; E journey (fresh DB, build, start) |
| Authentication and permissions | Met | I authz.test (route × method × role matrix), tenant-isolation.test; E negative |
| Repeatable migrations | Met | `src/server/migrate.ts` (advisory lock, idempotent); every test run re-migrates |
| Five navigation areas functional | Met | E ui-quality (exactly 5 areas, 27 routes) |
| Light and dark themes complete | Met | E ui-quality (both themes, axe) |

### Intelligence engine
| Requirement | Status | Evidence |
|---|---|---|
| Folder discovery and parsing | Met | I parsers.test (31), pipeline.test |
| Nine pipeline stages integrated | Met | I pipeline.test; E journey step 3 |
| 14 capabilities validated | Met (all 14 run and are recorded per run; outputs asserted against ground truth for the data-bearing capabilities) | I pipeline.test "all 14 capability runs" |
| Cross-document correlation | Met | I pipeline.test (aliases, BAIDs, websites→apps) |
| Conflicts and missing evidence detected | Met | I pipeline.test (6 conflicts with both claims; gaps) |
| Cancellation and recovery | Met | I pipeline-resilience.test, jobs.test; E negative |
| Incremental rebuilds, no duplicates | Met | I pipeline-incremental.test; E journey step 14 |
| Source provenance resolves | Met | I consistency.test, assistant.test; E journey step 6 |

### Assessment and security
| Requirement | Status | Evidence |
|---|---|---|
| Dynamic framework discovery | Met | I pipeline.test (20/76 and 6/19) |
| New sections need no code | Met | I pipeline-incremental.test (section 21 → framework v2) |
| Second framework imports | Met | I pipeline.test; pipeline-unseen.test (3rd structure) |
| Evidence-to-control mappings | Met | I assessments.test; pipeline.test |
| Findings are evidence-backed | Met | I consistency.test (no finding without evidence) |
| Technical debt lifecycle | Met | I security.test |
| Verdict rules (no auto-Pass, human only) | Met | I assessments.test, pipeline.test; E journey step 9 |

### Graph and response
| Requirement | Status | Evidence |
|---|---|---|
| Graph uses actual estate records | Met | I estate-api.test; E journey step 7 |
| Search and graph filters | Met | E journey steps 6–7 |
| Relationship confidence visible | Met (state legend + per-relationship confidence in drawers) | E journey; estate-api.test |
| Blast radius identifies dependency paths | Met | I response.test, consistency.test (16 sites · 3 apps · 3 regions) |
| Incident investigation | Met | E journey step 10 |
| Graph scale tests | **Partial** — API/engine measured to 5,000 websites (§2); browser render of the full graph not measured | M |

### AI and reporting
| Requirement | Status | Evidence |
|---|---|---|
| Ask STRATUM queries actual records | Met (mock provider) | I assistant.test (19) |
| Answers carry valid source references | Met | I assistant.test; E journey step 11 |
| Approved AI provider passes real intelligence tests | **Not met — by design.** Real provider adapter exists but is disabled unless explicitly approved; never called | — |
| Reports use actual database data | Met | I reports.test, consistency.test |
| Exports work (HTML, PDF, XLSX, CSV, JSON, SARIF) | Met | I reports.test; E journey step 12 |
| Roadmap generated dynamically | Met | I roadmap.test, consistency.test; E journey step 13 |

### Quality and delivery
| Requirement | Status | Evidence |
|---|---|---|
| Real PostgreSQL integration tests | Met | 205 tests |
| Production build and typecheck | Met | M |
| Playwright E2E journey | Met | 81/81 |
| Unseen synthetic data tests | Met | I pipeline-unseen.test; E negative |
| Independent security review | **Partial** — an independent AI-agent review was performed and its 14 defects fixed (`docs/security-review.md`); no human / third-party review | docs/security-review.md |
| Accessibility and responsive verified | Met (automated axe + viewport tests); no manual screen-reader testing | E ui-quality, responsive |
| No unresolved release-blocking defects | Met for known defects (see Limitations) | — |
| Source archive and startup documentation | Met | README.md, CLAUDE.md, docs/ |

Tally: 36 met, 3 partial, 1 not met (real-AI validation, intentionally out of scope for local mode).

## 4. Mandatory negative tests (spec §27)

Duplicate document · conflicting ownership (both claims kept) · missing evidence ≠ Pass · malicious instructions treated as data · secret values never stored (searched in every table) · unauthorized path rejected (and no existence leak) · cross-workspace id → 404 · AI provider unavailable → explicit error · cancellation → accurate state · worker crash → safe resume · DB failure → full rollback · unsupported/encrypted/empty files → explicit status · unknown relationship never "confirmed" · unseen framework imports without code change · invalid skill package rejected with field-level errors — **all covered** by I pipeline*, tenant-isolation, authz, assistant tests and E negative.

## 5. Limitations and honest caveats

1. **AI is a deterministic mock.** Ask STRATUM is rule-based over real database records; it is not natural-language reasoning. Document understanding is generic header/pattern matching, not an LLM. Real-AI quality is unvalidated.
2. **Image/diagram understanding** is not performed locally (reported as "requires an approved provider").
3. **Authentication is local** (scrypt + session cookies). Enterprise SSO is not implemented. No app-wide CSP (needs nonces); `Secure` cookie flag only when `NEXORA_SECURE_COOKIES=true`; login throttle is in-memory.
4. **Docker Compose** is provided but was not run end-to-end in this environment.
5. **Evidence mapping** is keyword/topic based and capped per control; all rule mappings are *proposals* needing human approval. Suggested outcomes are advisory.
6. **Scale:** tested to 5,000 websites on the synthetic generator; not tested on real enterprise documents or concurrent multi-user load.
7. **Accessibility** is automated (axe) only. Light-theme severity colours were darkened to meet contrast.
8. Internal identifiers keep the original `nexora` name (database, `NEXORA_*` variables, session cookie, `nexora:ask` event) for compatibility; the demo password is still `nexora-demo-2027`.
9. Some performance-critical paths (suggestion refresh, roadmap regeneration) use per-row writes that are fine at synthetic sizes but should be batched for very large estates.

## 6. Artifacts
Screenshots: `docs/screenshots/` (every route, light + dark, plus mobile/tablet) · Security review: `docs/security-review.md` · Estate and ground truth: `docs/synthetic-estate.md` · Spec: `docs/specification.md` · Conventions: `CLAUDE.md`.
