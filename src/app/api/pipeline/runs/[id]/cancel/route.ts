import { route } from "@/server/api";
import { requestCancel } from "@/server/pipeline";

export const POST = route<{ id: string }>("analyst", async ({ user, params }) => requestCancel(params.id, user.workspaceId, user.id));
