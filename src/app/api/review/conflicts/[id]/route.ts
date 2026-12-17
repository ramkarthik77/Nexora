import { z } from "zod";
import { body, route } from "@/server/api";
import { resolveConflict } from "@/server/pipeline/review-service";

// {chosenClaimId | claimId | value, note}; `action: "resolve"` is accepted for UI compatibility.
const Resolve = z.object({
  chosenClaimId: z.string().uuid().optional(), claimId: z.string().uuid().optional(),
  value: z.union([z.string().trim().min(1).max(2000), z.number(), z.boolean()]).optional(),
  note: z.string().max(2000).nullable().optional(), action: z.literal("resolve").optional(),
}).refine((b) => b.chosenClaimId || b.claimId || b.value !== undefined, { message: "Provide chosenClaimId (one of the conflicting claims) or the correct value." });

export const POST = route<{ id: string }>("analyst", async ({ user, req, params }) => {
  const b = await body(req, Resolve);
  return resolveConflict(user.workspaceId, user.id, params.id, { chosenClaimId: b.chosenClaimId ?? b.claimId ?? null, value: b.value, note: b.note });
});
