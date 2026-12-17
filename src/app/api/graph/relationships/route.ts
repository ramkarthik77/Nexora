import { route } from "@/server/api";
import { listRelationships } from "@/server/estate/graph";
import { intParam, listParam } from "@/server/estate/common";

/** GET /api/graph/relationships?state=unknown,conflicting&limit=300 */
export const GET = route("viewer", async ({ user, req }) => {
  const sp = new URL(req.url).searchParams;
  return { relationships: await listRelationships(user.workspaceId, { states: listParam(sp.get("state")), limit: intParam(sp.get("limit"), 300, 1, 1000) }) };
});
