-- Agent D: security findings lifecycle, assessments and response additions (additive only).

-- Accepted-risk review date and the latest resolution note (false positive / accepted risk justification).
alter table findings add column if not exists accepted_until date;
alter table findings add column if not exists resolution_note text;
create index if not exists findings_duplicate_of_idx on findings(duplicate_of) where duplicate_of is not null;
create index if not exists finding_events_finding_idx on finding_events(finding_id, created_at);
create index if not exists finding_entities_entity_idx on finding_entities(entity_id);

-- Technical debt lifecycle history (status/field changes with actor), audited separately in audit_log.
create table if not exists tech_debt_events (
  id bigserial primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  debt_id uuid not null references tech_debt(id) on delete cascade,
  event text not null,                      -- created | updated | status_change
  from_status text,
  to_status text,
  changes jsonb not null default '{}'::jsonb,
  user_id uuid references users(id),
  created_at timestamptz not null default now()
);
create index if not exists tech_debt_events_debt_idx on tech_debt_events(debt_id, created_at);

-- Shared-control reflection: where a decision was reflected from (null = decided directly in this assessment).
alter table control_results add column if not exists reflected_from uuid references control_results(id) on delete set null;
alter table control_result_history add column if not exists note text;
create index if not exists control_results_control_idx on control_results(control_id);
create index if not exists control_mappings_control_idx on control_mappings(control_id);
create index if not exists assessments_ws_idx on assessments(workspace_id, created_at desc);
create index if not exists investigations_ws_idx on investigations(workspace_id, created_at desc);
