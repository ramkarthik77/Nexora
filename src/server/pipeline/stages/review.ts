// Stage 6 — Review: compute the human review queue (low-confidence proposals, conflicts, unknown relationships).
import { one } from "../../db";
import type { RunContext } from "../context";
import type { StageResult } from "../index";

export const AUTO_CONFIRM_MIN_CONFIDENCE = 0.85;

export async function reviewQueueCounts(workspaceId: string) {
  const r = await one<any>(
    `select
       (select count(*)::int from conflicts where workspace_id = $1 and status = 'open') as conflicts,
       (select count(*)::int from claims c join documents d on d.id = c.document_id and d.current_version_id = c.version_id
         where c.workspace_id = $1 and c.status = 'proposed' and d.status = 'active'
           and (c.confidence < $2 or not (c.locator ? 'row' or c.locator ? 'path'))) as low_confidence_claims,
       (select count(*)::int from claims where workspace_id = $1 and status = 'proposed') as proposed_claims,
       (select count(*)::int from claims where workspace_id = $1 and status = 'conflicting') as conflicting_claims,
       (select count(*)::int from relationships where workspace_id = $1 and state = 'unknown') as unknown_relationships,
       (select count(*)::int from relationships where workspace_id = $1 and state = 'inferred') as inferred_relationships`,
    [workspaceId, AUTO_CONFIRM_MIN_CONFIDENCE]);
  return r;
}

export async function reviewStage(ctx: RunContext): Promise<StageResult> {
  const r = await reviewQueueCounts(ctx.workspaceId);
  const total = r.conflicts + r.low_confidence_claims + r.unknown_relationships;
  return {
    stats: { review_queue: total, ...r },
    message: `${total} items for review: ${r.conflicts} conflicts, ${r.low_confidence_claims} low-confidence or prose claims, ${r.unknown_relationships} unknown relationships`,
  };
}
