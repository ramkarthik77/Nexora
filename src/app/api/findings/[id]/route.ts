import { z } from "zod";
import { route, body } from "@/server/api";
import { getFinding, updateFinding } from "@/server/security/findings";

export const GET = route<{ id: string }>("viewer", async ({ user, params }) => getFinding(user.workspaceId, params.id));

const Patch = z.object({ owner: z.string().max(200).nullable().optional(), remediation: z.string().max(4000).nullable().optional() });
export const PATCH = route<{ id: string }>("analyst", async ({ user, req, params }) => {
  const input = await body(req, Patch);
  await updateFinding(user.workspaceId, user.id, params.id, input);
  return getFinding(user.workspaceId, params.id);
});
