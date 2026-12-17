import { route } from "@/server/api";
import { getControl } from "@/server/assessments/controls";

export const GET = route<{ id: string }>("viewer", async ({ user, req, params }) =>
  getControl(user.workspaceId, params.id, new URL(req.url).searchParams.get("assessment")));
