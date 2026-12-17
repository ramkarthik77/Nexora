import { route } from "@/server/api";
import { HttpError } from "@/server/auth";
import { diffVersions, getVersion } from "@/server/assessments/frameworks";

/** GET /api/frameworks/:id/diff?from=<versionId>&to=<versionId> */
export const GET = route<{ id: string }>("viewer", async ({ user, req, params }) => {
  const u = new URL(req.url);
  const from = u.searchParams.get("from"), to = u.searchParams.get("to");
  if (!from || !to) throw new HttpError(400, "Pass from and to version ids.");
  const v = await getVersion(user.workspaceId, from);
  if (v.framework_id !== params.id) throw new HttpError(404, "Framework version not found.");
  return diffVersions(user.workspaceId, from, to);
});
