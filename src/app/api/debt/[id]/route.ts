import { route, body } from "@/server/api";
import { getDebt, updateDebt } from "@/server/security/debt";
import { DebtPatch } from "@/server/security/debt-schema";

export const GET = route<{ id: string }>("viewer", async ({ user, params }) => getDebt(user.workspaceId, params.id));
export const PATCH = route<{ id: string }>("analyst", async ({ user, req, params }) => {
  await updateDebt(user.workspaceId, user.id, params.id, await body(req, DebtPatch));
  return getDebt(user.workspaceId, params.id);
});
