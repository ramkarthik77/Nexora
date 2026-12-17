-- STRATUM core schema. PostgreSQL is the authoritative store; the graph is a projection
-- of the relationships table. Every workspace-owned table carries workspace_id for isolation.

create extension if not exists pgcrypto;

-- ───────────────────────── Governance ─────────────────────────
create table workspaces (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  password_hash text not null,
  disabled boolean not null default false,
  created_at timestamptz not null default now()
);

-- role: admin | analyst | viewer
create table memberships (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('admin','analyst','viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table sessions (
  id text primary key,                       -- sha256 of the opaque cookie token
  user_id uuid not null references users(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen_at timestamptz not null default now()
);
create index on sessions(user_id);

create table audit_log (
  id bigserial primary key,
  workspace_id uuid references workspaces(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on audit_log(workspace_id, created_at desc);

-- ───────────────────────── Documents ─────────────────────────
create table evidence_roots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  label text not null,
  path text not null,                       -- absolute, must be inside NEXORA_ALLOWED_ROOTS
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (workspace_id, path)
);

-- status: active | missing (file removed from folder)
-- processing_status: parsed | unsupported | encrypted | unreadable | empty | duplicate | failed
create table documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  root_id uuid not null references evidence_roots(id) on delete cascade,
  rel_path text not null,
  file_name text not null,
  format text not null,                     -- xlsx, csv, docx, pdf, pptx, json, xml, md, txt, html, image, unknown
  status text not null default 'active',
  processing_status text not null default 'pending',
  processing_message text,
  current_version_id uuid,
  duplicate_of uuid references documents(id) on delete set null,
  classification text,                      -- e.g. inventory, architecture, framework, scan_report
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (workspace_id, root_id, rel_path)
);

create table document_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  document_id uuid not null references documents(id) on delete cascade,
  version_no int not null,
  content_hash text not null,
  size_bytes bigint not null,
  modified_at timestamptz,
  parsed jsonb,                             -- summary: pages, sheets, slides, tables count, warnings
  created_at timestamptz not null default now(),
  unique (document_id, version_no),
  unique (document_id, content_hash)
);
alter table documents add constraint documents_current_version_fk
  foreign key (current_version_id) references document_versions(id) on delete set null deferrable initially deferred;

-- Searchable, citable units of a document version (table rows, paragraphs, slides, pages).
create table document_segments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  version_id uuid not null references document_versions(id) on delete cascade,
  ordinal int not null,
  kind text not null,                       -- row | paragraph | heading | slide | page | record
  locator jsonb not null,                   -- {sheet,row} | {page} | {slide} | {heading,paragraph} | {path}
  text text not null,
  data jsonb,                               -- for table rows: {header: value}
  tsv tsvector generated always as (to_tsvector('english', text)) stored
);
create index on document_segments(version_id, ordinal);
create index on document_segments using gin(tsv);

-- ───────────────────────── Pipeline ─────────────────────────
-- status: queued | running | cancelling | cancelled | completed | partial | failed
create table pipeline_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  root_id uuid not null references evidence_roots(id) on delete cascade,
  status text not null default 'queued',
  current_stage text,
  mode text not null default 'incremental', -- incremental | full
  stats jsonb not null default '{}'::jsonb,
  error text,
  cancel_requested boolean not null default false,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index on pipeline_runs(workspace_id, created_at desc);
-- Only one active run per root.
create unique index pipeline_runs_one_active on pipeline_runs(root_id)
  where status in ('queued','running','cancelling');

-- stage: discover | understand | extract | correlate | validate | review | confirm | assess | explore
create table pipeline_stages (
  run_id uuid not null references pipeline_runs(id) on delete cascade,
  stage text not null,
  ordinal int not null,
  status text not null default 'pending',  -- pending | running | completed | skipped | failed | cancelled
  stats jsonb not null default '{}'::jsonb,
  message text,
  started_at timestamptz,
  finished_at timestamptz,
  primary key (run_id, stage)
);

-- Durable PostgreSQL-backed job queue.
create table jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references workspaces(id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued',    -- queued | running | completed | failed | cancelled
  attempts int not null default 0,
  max_attempts int not null default 3,
  idempotency_key text unique,
  locked_by text,
  locked_until timestamptz,
  last_error text,
  run_after timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on jobs(status, run_after);

create table capability_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  run_id uuid not null references pipeline_runs(id) on delete cascade,
  capability text not null,
  status text not null,                     -- applied | not_applicable | failed
  inputs int not null default 0,
  outputs jsonb not null default '{}'::jsonb,
  message text,
  created_at timestamptz not null default now(),
  unique (run_id, capability)
);

-- ───────────────────────── Evidence & Estate ─────────────────────────
-- A claim is a single extracted assertion with a source locator.
-- status: proposed | confirmed | rejected | conflicting | superseded
create table claims (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  run_id uuid references pipeline_runs(id) on delete set null,
  document_id uuid not null references documents(id) on delete cascade,
  version_id uuid not null references document_versions(id) on delete cascade,
  segment_id uuid references document_segments(id) on delete set null,
  locator jsonb not null,
  capability text not null,
  subject_type text not null,
  subject_key text not null,
  predicate text not null,                  -- attribute name, or 'exists', or 'rel:<type>'
  object_type text,                         -- for relationship claims
  object_key text,
  value jsonb,
  confidence real not null default 0.8,
  status text not null default 'proposed',
  fingerprint text not null,
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, fingerprint)
);
create index on claims(workspace_id, subject_type, subject_key);
create index on claims(workspace_id, status);
create index on claims(version_id);

-- verification_status: proposed | confirmed | conflicting | stale
create table entities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  type text not null,
  key text not null,                        -- normalized natural key, stable across rebuilds
  name text not null,
  category text not null,
  attributes jsonb not null default '{}'::jsonb,
  verification_status text not null default 'proposed',
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, type, key)
);
create index on entities(workspace_id, type);
create index on entities using gin (to_tsvector('simple', name || ' ' || key));

create table entity_evidence (
  entity_id uuid not null references entities(id) on delete cascade,
  claim_id uuid not null references claims(id) on delete cascade,
  primary key (entity_id, claim_id)
);

create table entity_history (
  id bigserial primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  entity_id uuid not null references entities(id) on delete cascade,
  change text not null,                     -- created | updated | verified | stale | conflict
  before jsonb,
  after jsonb,
  run_id uuid,
  user_id uuid,
  created_at timestamptz not null default now()
);

-- state: confirmed | inferred | conflicting | stale | unknown
create table relationships (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  source_id uuid not null references entities(id) on delete cascade,
  target_id uuid not null references entities(id) on delete cascade,
  type text not null,
  state text not null default 'inferred',
  confidence real not null default 0.6,
  attributes jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (workspace_id, source_id, target_id, type)
);
create index on relationships(workspace_id, source_id);
create index on relationships(workspace_id, target_id);

create table relationship_evidence (
  relationship_id uuid not null references relationships(id) on delete cascade,
  claim_id uuid not null references claims(id) on delete cascade,
  primary key (relationship_id, claim_id)
);

-- Conflicting claims on the same subject/attribute. Both claims are preserved.
create table conflicts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  entity_id uuid references entities(id) on delete cascade,
  subject_type text not null,
  subject_key text not null,
  attribute text not null,
  claim_ids uuid[] not null,
  values jsonb not null,
  status text not null default 'open',      -- open | resolved | dismissed
  resolution jsonb,
  resolved_by uuid references users(id),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, subject_type, subject_key, attribute)
);

-- Missing / outdated evidence gaps.
create table evidence_gaps (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  entity_id uuid references entities(id) on delete cascade,
  gap_type text not null,                   -- missing_owner | missing_recovery_plan | stale_evidence | missing_waf_evidence ...
  description text not null,
  severity text not null default 'medium',
  status text not null default 'open',      -- open | resolved
  fingerprint text not null,
  detected_run_id uuid,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (workspace_id, fingerprint)
);

-- Observations from shared assessment contracts, kept separate from policy verdicts.
create table observations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  entity_id uuid not null references entities(id) on delete cascade,
  contract text not null,                   -- certificates | edge | waf | monitoring | access | evidence
  observed jsonb not null,                  -- e.g. {bucket:'expired', days:-12}
  claim_ids uuid[] not null default '{}',
  observed_at timestamptz not null default now(),
  unique (workspace_id, entity_id, contract)
);

create table control_policies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  key text not null,
  version int not null,
  contract text not null,
  name text not null,
  expected jsonb not null,                  -- e.g. {"bucket_not_in":["expired","0-30"]}
  severity text not null default 'high',
  active boolean not null default true,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (workspace_id, key, version)
);

create table policy_evaluations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  policy_id uuid not null references control_policies(id) on delete cascade,
  observation_id uuid not null references observations(id) on delete cascade,
  verdict text not null,                    -- compliant | violation | unknown
  evaluated_at timestamptz not null default now(),
  unique (policy_id, observation_id)
);

-- ───────────────────────── Assessments (dynamic frameworks) ─────────────────────────
create table frameworks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  key text not null,
  name text not null,
  description text,
  created_at timestamptz not null default now(),
  unique (workspace_id, key)
);

create table framework_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  framework_id uuid not null references frameworks(id) on delete cascade,
  version_no int not null,
  source_version_id uuid references document_versions(id) on delete set null,
  content_hash text not null,
  status text not null default 'active',    -- active | superseded
  imported_at timestamptz not null default now(),
  unique (framework_id, version_no),
  unique (framework_id, content_hash)
);

create table framework_sections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  framework_version_id uuid not null references framework_versions(id) on delete cascade,
  parent_id uuid references framework_sections(id) on delete cascade,
  original_id text not null,
  title text not null,
  ordinal int not null,
  unique (framework_version_id, original_id)
);

create table controls (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  framework_version_id uuid not null references framework_versions(id) on delete cascade,
  section_id uuid references framework_sections(id) on delete cascade,
  original_id text not null,
  title text not null,
  description text,
  applicability jsonb not null default '{}'::jsonb, -- {platforms:[], environments:[], entity_types:[], shared:bool}
  evidence_hints text[] not null default '{}',
  source_locator jsonb,
  ordinal int not null,
  unique (framework_version_id, original_id)
);

-- origin: rule | ai_suggested | human ; status: proposed | approved | rejected
create table control_mappings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  control_id uuid not null references controls(id) on delete cascade,
  entity_id uuid references entities(id) on delete cascade,
  claim_id uuid references claims(id) on delete cascade,
  document_id uuid references documents(id) on delete cascade,
  origin text not null,
  status text not null default 'proposed',
  rationale text,
  decided_by uuid references users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index control_mappings_uniq on control_mappings(control_id, coalesce(entity_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(claim_id,'00000000-0000-0000-0000-000000000000'::uuid), coalesce(document_id,'00000000-0000-0000-0000-000000000000'::uuid));

create table assessments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  framework_version_id uuid not null references framework_versions(id) on delete cascade,
  name text not null,
  scope_entity_id uuid references entities(id) on delete set null,
  status text not null default 'in_progress',
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

-- outcome: not_assessed | manual_review | unable_to_verify | pass | fail | partial | not_applicable
create table control_results (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  assessment_id uuid not null references assessments(id) on delete cascade,
  control_id uuid not null references controls(id) on delete cascade,
  outcome text not null default 'not_assessed' check (outcome in ('not_assessed','manual_review','unable_to_verify','pass','fail','partial','not_applicable')),
  suggested_outcome text,                   -- engine/AI suggestion; never final on its own
  suggestion_rationale text,
  rationale text,
  decided_by uuid references users(id),
  decided_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (assessment_id, control_id)
);

create table control_result_history (
  id bigserial primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  control_result_id uuid not null references control_results(id) on delete cascade,
  outcome text not null,
  rationale text,
  decided_by uuid references users(id),
  created_at timestamptz not null default now()
);

-- ───────────────────────── Security & Engineering ─────────────────────────
-- source_kind: document_reported | scanner | verified | ai_suggested
-- status: discovered | reviewed | confirmed | remediated | validated | closed | false_positive | accepted_risk
create table findings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  ref text not null,                        -- human id, e.g. NXF-0012
  title text not null,
  description text not null,
  domain text not null,                     -- certificates, waf, dependencies, ...
  severity text not null check (severity in ('critical','high','medium','low','info')),
  confidence real not null default 0.7,
  source_kind text not null,
  status text not null default 'discovered',
  owner text,
  remediation text,
  cve text,
  fingerprint text not null,
  duplicate_of uuid references findings(id) on delete set null,
  sla_due_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, fingerprint),
  unique (workspace_id, ref)
);
create index on findings(workspace_id, severity, status);

create table finding_entities (
  finding_id uuid not null references findings(id) on delete cascade,
  entity_id uuid not null references entities(id) on delete cascade,
  primary key (finding_id, entity_id)
);

create table finding_evidence (
  finding_id uuid not null references findings(id) on delete cascade,
  claim_id uuid not null references claims(id) on delete cascade,
  primary key (finding_id, claim_id)
);

-- event: created | status_change | comment | regression_evidence | reopened | duplicate_linked
create table finding_events (
  id bigserial primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  finding_id uuid not null references findings(id) on delete cascade,
  event text not null,
  from_status text,
  to_status text,
  note text,
  evidence jsonb,
  user_id uuid references users(id),
  created_at timestamptz not null default now()
);

create table tech_debt (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  ref text not null,
  area text not null,
  title text not null,
  description text,
  owner text,
  business_impact text,
  effort text,                              -- S | M | L | XL or person-days text
  priority text not null default 'medium',
  status text not null default 'open',      -- open | planned | in_progress | done | wont_fix
  acceptance_criteria text,
  depends_on uuid[] not null default '{}',
  entity_id uuid references entities(id) on delete set null,
  claim_id uuid references claims(id) on delete set null,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, fingerprint),
  unique (workspace_id, ref)
);

-- ───────────────────────── Operations ─────────────────────────
create table investigations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  title text not null,
  target_entity_id uuid references entities(id) on delete set null,
  scenario text not null default 'unavailable',
  status text not null default 'open',
  result jsonb not null default '{}'::jsonb,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ───────────────────────── AI ─────────────────────────
create table conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  context jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  answer jsonb,                             -- structured, schema-validated answer
  citations jsonb not null default '[]'::jsonb,
  tool_results jsonb not null default '[]'::jsonb,
  provider text,
  created_at timestamptz not null default now()
);

-- ───────────────────────── Reporting ─────────────────────────
create table report_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null,
  title text not null,
  params jsonb not null default '{}'::jsonb,
  data jsonb not null,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table roadmap_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  phase text not null,                      -- immediate | q1 | q2 | q3 | q4
  theme text not null,
  title text not null,
  owner text,
  target_date date,
  acceptance_criteria text,
  source_type text not null,                -- finding | tech_debt | gap
  source_id uuid not null,
  source_ref text,
  priority_score real not null,
  rationale text,
  generated_at timestamptz not null default now(),
  unique (workspace_id, source_type, source_id)
);

create table schema_migrations_marker (id int primary key);
