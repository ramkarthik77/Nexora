// Findings engine: runs the analyzers, correlates duplicates across sources (same CVE + component reported by a
// scan report and detected from a manifest), marks corroborated findings 'verified', and persists idempotently:
// stable fingerprints, NXF refs assigned once, reruns refresh last_seen_at and never reset human-set status.
import { one, q, tx } from "../../db";
import { SEVERITY_SLA_DAYS } from "@/lib/domain";
import type { EstateData } from "./data";
import { documentReported } from "./document_reported";
import { scanner } from "./scanner";
import { sevMax, type Draft } from "./types";

export function analyze(d: EstateData): Draft[] {
  const drafts = [...scanner(d), ...documentReported(d)];
  // ai_suggested: none — local mode uses no AI provider for findings.
  const byFp = new Map<string, Draft>();
  for (const x of drafts) {
    const prev = byFp.get(x.fingerprint);
    if (!prev) { byFp.set(x.fingerprint, { ...x }); continue; }
    prev.entityIds = [...new Set([...prev.entityIds, ...x.entityIds])];
    prev.claimIds = [...new Set([...prev.claimIds, ...x.claimIds])];
    prev.sources = [...new Set([...prev.sources, ...x.sources])];
    prev.severity = sevMax(prev.severity, x.severity);
  }
  return [...byFp.values()];
}

export interface Correlated { draft: Draft; duplicateOf: string | null }

/** Same correlation key from ≥2 independent documents → one canonical 'verified' finding; the others are duplicates. */
export function correlate(drafts: Draft[]): Correlated[] {
  const groups = new Map<string, Draft[]>();
  for (const x of drafts) if (x.correlation) (groups.get(x.correlation) ?? groups.set(x.correlation, []).get(x.correlation)!).push(x);
  const dupOf = new Map<string, string>();
  for (const g of groups.values()) {
    const sources = new Set(g.flatMap((x) => x.sources));
    if (g.length < 2 || sources.size < 2) continue;
    const canonical = g.find((x) => x.sourceKind === "scanner") ?? g[0];
    canonical.sourceKind = "verified";
    canonical.confidence = 0.95;
    canonical.description += ` Corroborated by ${sources.size} independent sources.`;
    for (const x of g) {
      if (x === canonical) continue;
      canonical.severity = sevMax(canonical.severity, x.severity);
      canonical.entityIds = [...new Set([...canonical.entityIds, ...x.entityIds])];
      canonical.claimIds = [...new Set([...canonical.claimIds, ...x.claimIds])];
      dupOf.set(x.fingerprint, canonical.fingerprint);
    }
  }
  return drafts.map((draft) => ({ draft, duplicateOf: dupOf.get(draft.fingerprint) ?? null }));
}

export async function persistFindings(workspaceId: string, runId: string, items: Correlated[]) {
  return tx(async (c) => {
    await q(`select pg_advisory_xact_lock(hashtext('nexora.findings'), hashtext($1))`, [workspaceId], c);
    const existing = new Map((await q<{ id: string; fingerprint: string }>(`select id, fingerprint from findings where workspace_id = $1`, [workspaceId], c)).map((r) => [r.fingerprint, r.id]));
    let next = (await one<{ n: number }>(`select coalesce(max(nullif(regexp_replace(ref, '\\D', '', 'g'), '')::int), 0) as n from findings where workspace_id = $1 and ref like 'NXF-%'`, [workspaceId], c))!.n;
    const validClaims = new Set((await q<{ id: string }>(`select id from claims where workspace_id = $1 and id = any($2::uuid[])`, [workspaceId, [...new Set(items.flatMap((i) => i.draft.claimIds))]], c)).map((r) => r.id));
    let created = 0, updated = 0;
    const idByFp = new Map<string, string>();
    for (const { draft: f } of items) {
      const id = existing.get(f.fingerprint);
      if (id) {
        await q(`update findings set title = $3, description = $4, domain = $5, severity = $6, confidence = $7, source_kind = $8, cve = $9,
                   owner = coalesce(owner, $10), remediation = coalesce(remediation, $11), last_seen_at = now(), updated_at = now()
                 where id = $1 and workspace_id = $2`, [id, workspaceId, f.title, f.description, f.domain, f.severity, f.confidence, f.sourceKind, f.cve, f.owner, f.remediation], c);
        idByFp.set(f.fingerprint, id); updated++;
      } else {
        next += 1;
        const ref = `NXF-${String(next).padStart(4, "0")}`;
        const row = await one<{ id: string }>(
          `insert into findings(workspace_id, ref, title, description, domain, severity, confidence, source_kind, owner, remediation, cve, fingerprint, sla_due_at)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now() + ($13 || ' days')::interval) returning id`,
          [workspaceId, ref, f.title, f.description, f.domain, f.severity, f.confidence, f.sourceKind, f.owner, f.remediation, f.cve, f.fingerprint, String(SEVERITY_SLA_DAYS[f.severity])], c);
        await q(`insert into finding_events(workspace_id, finding_id, event, to_status, note, evidence) values ($1,$2,'created','discovered',$3,$4)`,
          [workspaceId, row!.id, `Detected by the STRATUM intelligence engine (${f.sourceKind.replace(/_/g, " ")}).`, JSON.stringify({ run_id: runId, sources: f.sources })], c);
        idByFp.set(f.fingerprint, row!.id); created++;
      }
      const fid = idByFp.get(f.fingerprint)!;
      if (f.entityIds.length) await q(`insert into finding_entities(finding_id, entity_id) select $1, unnest($2::uuid[]) on conflict do nothing`, [fid, [...new Set(f.entityIds)]], c);
      const cl = f.claimIds.filter((x) => validClaims.has(x));
      if (cl.length) await q(`insert into finding_evidence(finding_id, claim_id) select $1, unnest($2::uuid[]) on conflict do nothing`, [fid, [...new Set(cl)]], c);
    }
    let duplicates = 0;
    for (const { draft, duplicateOf } of items) {
      if (!duplicateOf) continue;
      const id = idByFp.get(draft.fingerprint), canon = idByFp.get(duplicateOf);
      if (!id || !canon) continue;
      const r = await q(`update findings set duplicate_of = $3, updated_at = now() where id = $1 and workspace_id = $2 and duplicate_of is null returning id`, [id, workspaceId, canon], c);
      if (r.length) await q(`insert into finding_events(workspace_id, finding_id, event, note) values ($1,$2,'duplicate_linked',$3)`, [workspaceId, id, "Same CVE and component reported by another independent source; linked to the canonical finding."], c);
      duplicates++;
    }
    const by = await q<{ source_kind: string; severity: string; n: number }>(`select source_kind, severity, count(*)::int as n from findings where workspace_id = $1 and duplicate_of is null group by 1, 2`, [workspaceId], c);
    const bySource: Record<string, number> = {}, bySeverity: Record<string, number> = {};
    for (const r of by) { bySource[r.source_kind] = (bySource[r.source_kind] ?? 0) + r.n; bySeverity[r.severity] = (bySeverity[r.severity] ?? 0) + r.n; }
    return { findings_detected: items.length, findings_created: created, findings_updated: updated, duplicates_linked: duplicates, by_source: bySource, by_severity: bySeverity };
  });
}
