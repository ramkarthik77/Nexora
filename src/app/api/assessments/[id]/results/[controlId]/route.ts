import { z } from "zod";
import { route, body } from "@/server/api";
import { CONTROL_OUTCOMES } from "@/lib/domain";
import { decideControl } from "@/server/assessments/assessments";
import { getControl } from "@/server/assessments/controls";

const Input = z.object({ outcome: z.enum(CONTROL_OUTCOMES), rationale: z.string().max(4000).nullable().optional() });
export const POST = route<{ id: string; controlId: string }>("analyst", async ({ user, req, params }) => {
  const input = await body(req, Input);
  const r = await decideControl(user.workspaceId, user.id, params.id, params.controlId, input);
  return { ...(await getControl(user.workspaceId, params.controlId, params.id)), reflected: r.reflected };
});
