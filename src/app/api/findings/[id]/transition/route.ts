import { z } from "zod";
import { route, body } from "@/server/api";
import { FINDING_STATUSES } from "@/lib/domain";
import { getFinding, transitionFinding } from "@/server/security/findings";

const Input = z.object({ to: z.enum(FINDING_STATUSES), note: z.string().max(4000).nullable().optional(), acceptedUntil: z.string().max(40).nullable().optional() });
export const POST = route<{ id: string }>("analyst", async ({ user, req, params }) => {
  const input = await body(req, Input);
  await transitionFinding(user.workspaceId, user.id, params.id, input);
  return getFinding(user.workspaceId, params.id);
});
