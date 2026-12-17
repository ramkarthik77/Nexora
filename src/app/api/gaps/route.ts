import { route } from "@/server/api";
import { listGaps } from "@/server/estate/documents";
import { listParam } from "@/server/estate/common";

export const GET = route("viewer", async ({ user, req }) => {
  const sp = new URL(req.url).searchParams;
  return listGaps(user.workspaceId, {
    status: listParam(sp.get("status")), severity: listParam(sp.get("severity")), gapType: listParam(sp.get("type")),
    q: sp.get("q")?.slice(0, 200) ?? "", entityId: sp.get("entity"),
  });
});
