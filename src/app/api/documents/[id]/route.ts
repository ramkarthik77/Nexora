import { route } from "@/server/api";
import { getDocumentDetail } from "@/server/estate/documents";
import { intParam } from "@/server/estate/common";

/** GET /api/documents/[id]?version=<versionId>&segmentPage=1&segmentPageSize=25&segmentQ= */
export const GET = route<{ id: string }>("viewer", async ({ user, params, req }) => {
  const sp = new URL(req.url).searchParams;
  return getDocumentDetail(user.workspaceId, params.id, {
    versionId: sp.get("version"), segmentPage: intParam(sp.get("segmentPage"), 1, 1, 100000),
    segmentPageSize: intParam(sp.get("segmentPageSize"), 25, 5, 200), segmentQuery: sp.get("segmentQ")?.slice(0, 200) ?? null,
  });
});
