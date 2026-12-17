import { route } from "@/server/api";
import { searchTargets } from "@/server/response/investigations";

export const GET = route("viewer", async ({ user, req }) => ({ hits: await searchTargets(user.workspaceId, new URL(req.url).searchParams.get("q")?.slice(0, 200) ?? "") }));
