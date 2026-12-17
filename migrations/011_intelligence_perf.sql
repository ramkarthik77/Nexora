-- Intelligence Engine performance (scale estates): foreign keys that are deleted/updated in bulk need indexes,
-- otherwise every deleted document segment scans all claims (quadratic Understand on large estates).
create index if not exists claims_segment_id_idx on claims(segment_id) where segment_id is not null;
create index if not exists entity_evidence_claim_idx on entity_evidence(claim_id);
create index if not exists relationship_evidence_claim_idx on relationship_evidence(claim_id);
create index if not exists finding_evidence_claim_idx on finding_evidence(claim_id);
create index if not exists control_mappings_claim_idx on control_mappings(claim_id) where claim_id is not null;
create index if not exists control_mappings_document_idx on control_mappings(document_id) where document_id is not null;
create index if not exists control_mappings_entity_idx on control_mappings(entity_id) where entity_id is not null;
