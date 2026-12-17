import { route } from "@/server/api";
import { HttpError } from "@/server/auth";
import { getImpact } from "@/server/response/impact";
import { computeBlastRadius } from "@/server/response/blast-radius";

/** GET /api/impact/:entityId?depth=3 — dependency trees; add &scenario=unavailable|compromised|degraded for a what-if blast radius (not persisted). */
export const GET = route<{ entityId: string }>("viewer", async ({ user, req, params }) => {
  const u = new URL(req.url);
  const scenario = u.searchParams.get("scenario");
  if (scenario) {
    if (!["unavailable", "compromised", "degraded"].includes(scenario)) throw new HttpError(400, "Unknown scenario.");
    return computeBlastRadius(user.workspaceId, params.entityId, scenario as any);
  }
  return getImpact(user.workspaceId, params.entityId, Number(u.searchParams.get("depth") ?? 3) || 3);
});
