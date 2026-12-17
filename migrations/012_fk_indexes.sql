-- Indexes on foreign-key columns used by cascading deletes / set-null on large workspaces (scale estates):
-- without them every deleted parent row scans the child table (quadratic workspace or folder removal).
create index if not exists claims_run_id_idx on claims(run_id);
create index if not exists entity_history_entity_idx on entity_history(entity_id);
create index if not exists relationships_source_idx on relationships(source_id);
create index if not exists relationships_target_idx on relationships(target_id);
create index if not exists conflicts_entity_idx on conflicts(entity_id);
create index if not exists evidence_gaps_entity_idx on evidence_gaps(entity_id);
create index if not exists observations_entity_idx on observations(entity_id);
create index if not exists policy_evaluations_observation_idx on policy_evaluations(observation_id);
create index if not exists tech_debt_entity_idx on tech_debt(entity_id) where entity_id is not null;
create index if not exists tech_debt_claim_idx on tech_debt(claim_id) where claim_id is not null;
create index if not exists pipeline_run_documents_document_idx on pipeline_run_documents(document_id);
create index if not exists pipeline_run_documents_version_idx on pipeline_run_documents(version_id) where version_id is not null;
create index if not exists documents_root_idx on documents(root_id);
create index if not exists controls_section_idx on controls(section_id);
create index if not exists framework_sections_parent_idx on framework_sections(parent_id) where parent_id is not null;
create index if not exists assessments_framework_version_idx on assessments(framework_version_id);
create index if not exists assessments_scope_entity_idx on assessments(scope_entity_id) where scope_entity_id is not null;
create index if not exists control_result_history_result_idx on control_result_history(control_result_id);
create index if not exists investigations_target_entity_idx on investigations(target_entity_id) where target_entity_id is not null;
