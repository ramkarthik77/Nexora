import { z } from "zod";
import { route, body } from "@/server/api";
import { getFinding, linkDuplicate } from "@/server/security/findings";

const Input = z.object({ duplicateOf: z.string().uuid().nullable(), note: z.string().max(2000).nullable().optional() });
export const POST = route<{ id: string }>("analyst", async ({ user, req, params }) => {
  const input = await body(req, Input);
  await linkDuplicate(user.workspaceId, user.id, params.id, input.duplicateOf, input.note);
  return getFinding(user.workspaceId, params.id);
});
