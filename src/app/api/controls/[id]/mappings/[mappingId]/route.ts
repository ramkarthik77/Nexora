import { z } from "zod";
import { route, body } from "@/server/api";
import { decideMapping, getControl } from "@/server/assessments/controls";

const Input = z.object({ status: z.enum(["approved", "rejected"]), rationale: z.string().max(2000).nullable().optional(), assessmentId: z.string().uuid().nullable().optional() });
export const PATCH = route<{ id: string; mappingId: string }>("analyst", async ({ user, req, params }) => {
  const input = await body(req, Input);
  await decideMapping(user.workspaceId, user.id, params.id, params.mappingId, input);
  return getControl(user.workspaceId, params.id, input.assessmentId);
});
