import { route } from "@/server/api";
import { HttpError } from "@/server/auth";
import { downstreamDependents } from "@/server/estate/graph";
import { intParam } from "@/server/estate/common";

/** GET /api/graph/blast?id=<entity>&depth=6 — downstream dependents (incident blast radius perspective). */
export const GET = route("viewer", async ({ user, req }) => {
  const sp = new URL(req.url).searchParams;
  const id = sp.get("id");
  if (!id) throw new HttpError(400, "id is required.");
  return downstreamDependents(user.workspaceId, id, intParam(sp.get("depth"), 6, 1, 10));
});
