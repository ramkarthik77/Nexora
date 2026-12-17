import { route, body } from "@/server/api";
import { createDebt, listDebt } from "@/server/security/debt";
import { DebtCreate } from "@/server/security/debt-schema";

export const GET = route("viewer", async ({ user }) => ({ items: await listDebt(user.workspaceId) }));
export const POST = route("analyst", async ({ user, req }) => createDebt(user.workspaceId, user.id, await body(req, DebtCreate)));
