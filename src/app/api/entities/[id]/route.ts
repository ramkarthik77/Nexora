import { route } from "@/server/api";
import { getEntityDetail } from "@/server/estate/entities";

export const GET = route<{ id: string }>("viewer", async ({ user, params }) => getEntityDetail(user.workspaceId, params.id));
