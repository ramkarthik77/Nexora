import type { Locator, ParsedDocument } from "../ingest/types";
import type { CapabilityId, EntityType, Severity } from "@/lib/domain";

/** A document handed to capabilities during the Extract stage. */
export interface ExtractInput {
  documentId: string;
  versionId: string;
  fileName: string;
  relPath: string;
  classification: string | null;
  parsed: ParsedDocument;
}

/** One extracted assertion with a source locator. Persisted as a row in `claims`. */
export interface ClaimDraft {
  capability: CapabilityId;
  subjectType: EntityType;
  subjectKey: string;          // normalized via normalizeKey()
  subjectName?: string;
  predicate: string;           // 'exists' | attribute name | 'rel:<type>'
  value?: unknown;
  objectType?: EntityType;
  objectKey?: string;
  locator: Locator;
  segmentOrdinal?: number;     // index into parsed.segments for citation linking
  confidence: number;          // 0..1
}

/** Extraction capability: pure function of a parsed document. */
export interface Capability {
  id: CapabilityId;
  /** True if this document contains content this capability understands. */
  applies(doc: ExtractInput): boolean;
  extract(doc: ExtractInput): ClaimDraft[];
}

export interface FindingDraft {
  domain: string;
  title: string;
  description: string;
  severity: Severity;
  confidence: number;
  sourceKind: "document_reported" | "scanner" | "verified" | "ai_suggested";
  remediation: string;
  owner?: string | null;
  cve?: string | null;
  fingerprint: string;
  entityIds: string[];
  claimIds: string[];
}
