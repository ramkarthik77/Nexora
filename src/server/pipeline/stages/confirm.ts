// Stage 7 — Confirm: rule-based confirmation of high-confidence structured claims with an audit entry.
// Conflicting or low-confidence claims stay proposed for humans. Human decisions (reviewed_by) are never touched.
import { q, tx } from "../../db";
import { audit } from "../../audit";
import { AUTO_CONFIRM_MIN_CONFIDENCE } from "./review";
import { refreshVerification } from "./validate";
import type { RunContext } from "../context";
import type { StageResult } from "../index";

export const AUTO_CONFIRM_RULE = `structured-source claim (table row or record) with confidence ≥ ${AUTO_CONFIRM_MIN_CONFIDENCE} and no open conflict`;

export async function confirmStage(ctx: RunContext): Promise<StageResult> {
  const confirmed = await tx(async (c) => {
    const rows = await q<{ id: string; capability: string }>(
      `update claims cl set status = 'confirmed'
         from documents d
        where cl.workspace_id = $1 and d.id = cl.document_id and d.current_version_id = cl.version_id and d.status = 'active'
          and cl.status = 'proposed' and cl.reviewed_by is null and cl.confidence >= $2
          and (cl.locator ? 'row' or cl.locator ? 'path')
          and not exists (select 1 from conflicts cf where cf.workspace_id = $1 and cf.status = 'open' and cl.id = any(cf.claim_ids))
        returning cl.id, cl.capability`, [ctx.workspaceId, AUTO_CONFIRM_MIN_CONFIDENCE], c);
    if (rows.length) {
      const byCap: Record<string, number> = {};
      for (const r of rows) byCap[r.capability] = (byCap[r.capability] ?? 0) + 1;
      await audit({ workspaceId: ctx.workspaceId, userId: null, action: "claims.auto_confirmed", targetType: "pipeline_run", targetId: ctx.runId, details: { rule: AUTO_CONFIRM_RULE, count: rows.length, by_capability: byCap } }, c);
    }
    return rows.length;
  });
  // Relationships backed by a confirmed claim become confirmed (unless conflicting / unknown / stale).
  const rels = await q(
    `update relationships r set state = 'confirmed'
      where r.workspace_id = $1 and r.state = 'inferred'
        and exists (select 1 from relationship_evidence re join claims c on c.id = re.claim_id where re.relationship_id = r.id and c.status = 'confirmed' and c.predicate like 'rel:%')
      returning r.id`, [ctx.workspaceId]);
  await refreshVerification(ctx.workspaceId);
  const counts = await q<{ status: string; n: number }>(`select status, count(*)::int as n from claims where workspace_id = $1 group by status`, [ctx.workspaceId]);
  const ver = await q<{ verification_status: string; n: number }>(`select verification_status, count(*)::int as n from entities where workspace_id = $1 group by 1`, [ctx.workspaceId]);
  const human = await q<{ n: number }>(`select count(*)::int as n from claims where workspace_id = $1 and reviewed_by is not null`, [ctx.workspaceId]);
  return {
    stats: { auto_confirmed: confirmed, relationships_confirmed: rels.length, human_decisions_preserved: human[0]?.n ?? 0, claims_by_status: Object.fromEntries(counts.map((r) => [r.status, r.n])), entities_by_verification: Object.fromEntries(ver.map((r) => [r.verification_status, r.n])), rule: AUTO_CONFIRM_RULE },
    message: `${confirmed} claims confirmed by rule · conflicting and low-confidence claims left for human review`,
  };
}
