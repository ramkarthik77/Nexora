-- Intelligence engine support tables (Agent B).

-- Redacted, parsed representation of a document version. Lets Extract/Assess run (and re-run after a
-- crash) without re-reading the file. Secret values never reach this table (see intelligence/redact.ts).
create table if not exists document_content (
  version_id uuid primary key references document_versions(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  content jsonb not null,
  topics text[] not null default '{}',
  flags jsonb not null default '{}'::jsonb,   -- {redactions:[{type,locator}], untrusted_instructions:[{locator,pattern}]}
  created_at timestamptz not null default now()
);
create index if not exists document_content_ws on document_content(workspace_id);

alter table documents add column if not exists topics text[] not null default '{}';
alter table documents add column if not exists flags jsonb not null default '{}'::jsonb;

-- Per-run, per-document processing state: the checkpoint granularity inside long stages.
-- change: new | changed | unchanged | missing | duplicate | restored
-- status: pending | understood | extracted | skipped | unsupported | encrypted | unreadable | empty | duplicate | rejected | failed | missing
create table if not exists pipeline_run_documents (
  run_id uuid not null references pipeline_runs(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  document_id uuid not null references documents(id) on delete cascade,
  version_id uuid references document_versions(id) on delete set null,
  change text not null,
  process boolean not null default false,
  status text not null default 'pending',
  message text,
  claims int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (run_id, document_id)
);
create index if not exists pipeline_run_documents_ws on pipeline_run_documents(workspace_id, run_id);

-- Original identifier from the source register (e.g. a debt register's own id) for traceability.
alter table tech_debt add column if not exists source_ref text;
alter table tech_debt add column if not exists source text not null default 'register';  -- register | heuristic

create index if not exists claims_document on claims(document_id);
create index if not exists claims_ws_predicate on claims(workspace_id, predicate);
create index if not exists relationships_ws_type on relationships(workspace_id, type);

-- Capability outcomes for one document in one run: {capabilityId: {applied, claims, error?}}.
alter table pipeline_run_documents add column if not exists capabilities jsonb not null default '{}'::jsonb;

-- Display names as written in the source (keys are normalised).
alter table claims add column if not exists subject_name text;
alter table claims add column if not exists object_name text;

-- Framework provenance: label as written in the source (e.g. "v3.2") and the document it was imported from.
alter table framework_versions add column if not exists label text;
alter table framework_versions add column if not exists title text;
alter table framework_versions add column if not exists stats jsonb not null default '{}'::jsonb;
alter table frameworks add column if not exists source_document_id uuid references documents(id) on delete set null;
alter table controls add column if not exists metadata jsonb not null default '{}'::jsonb;
