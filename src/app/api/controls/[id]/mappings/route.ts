import { z } from "zod";
import { route, body } from "@/server/api";
import { addManualMapping, getControl } from "@/server/assessments/controls";

const Input = z.object({ entityId: z.string().uuid().nullable().optional(), documentId: z.string().uuid().nullable().optional(), rationale: z.string().max(2000), assessmentId: z.string().uuid().nullable().optional() });
export const POST = route<{ id: string }>("analyst", async ({ user, req, params }) => {
  const input = await body(req, Input);
  await addManualMapping(user.workspaceId, user.id, params.id, input);
  return getControl(user.workspaceId, params.id, input.assessmentId);
});
