import { route } from "@/server/api";
import { getRunDetail } from "@/server/pipeline";

export const GET = route<{ id: string }>("viewer", async ({ user, params }) => getRunDetail(params.id, user.workspaceId, { includeRootPath: user.role === "admin" }));
