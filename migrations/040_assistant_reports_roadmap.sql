-- Agent E: assistant, reports, roadmap and administration support columns (additive).
alter table roadmap_items add column if not exists domain text;
alter table roadmap_items add column if not exists severity text;
alter table roadmap_items add column if not exists sla_due_at timestamptz;
alter table roadmap_items add column if not exists override_reason text;
alter table roadmap_items add column if not exists details jsonb not null default '{}'::jsonb;
create index if not exists roadmap_items_ws_phase on roadmap_items(workspace_id, phase, priority_score desc);

create index if not exists messages_conversation_idx on messages(conversation_id, created_at);
create index if not exists conversations_user_idx on conversations(workspace_id, user_id, updated_at desc);
create index if not exists report_snapshots_ws_idx on report_snapshots(workspace_id, created_at desc);
create index if not exists audit_log_action_idx on audit_log(workspace_id, action);
