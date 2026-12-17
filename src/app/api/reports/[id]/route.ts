import { route } from "@/server/api";
import { getSnapshot } from "@/server/reports";

export const GET = route<{ id: string }>("viewer", async ({ user, params }) => getSnapshot(user.workspaceId, params.id));
