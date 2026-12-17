import { z } from "zod";
import { route, body } from "@/server/api";
import { addFindingEvent, getFinding } from "@/server/security/findings";

const Input = z.object({ kind: z.enum(["regression_evidence", "comment"]), description: z.string().max(4000), reference: z.string().max(1000).nullable().optional() });
export const POST = route<{ id: string }>("analyst", async ({ user, req, params }) => {
  const input = await body(req, Input);
  await addFindingEvent(user.workspaceId, user.id, params.id, input);
  return getFinding(user.workspaceId, params.id);
});
