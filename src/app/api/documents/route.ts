import { route } from "@/server/api";
import { listDocuments } from "@/server/estate/documents";
import { intParam, listParam } from "@/server/estate/common";

export const GET = route("viewer", async ({ user, req }) => {
  const sp = new URL(req.url).searchParams;
  return listDocuments(user.workspaceId, {
    q: sp.get("q")?.slice(0, 200) ?? "", status: listParam(sp.get("status")), format: listParam(sp.get("format")),
    page: intParam(sp.get("page"), 1, 1, 100000), pageSize: intParam(sp.get("pageSize"), 50, 1, 200),
    sort: sp.get("sort") ?? "path", dir: sp.get("dir") === "desc" ? "desc" : "asc",
  });
});
