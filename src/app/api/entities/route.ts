import { route } from "@/server/api";
import { listEntities } from "@/server/estate/entities";
import { intParam, listParam } from "@/server/estate/common";

/** GET /api/entities?type=&category=&verification=&q=&page=&pageSize=&sort=&dir=&ids= — server-side filtered inventory. */
export const GET = route("viewer", async ({ user, req }) => {
  const sp = new URL(req.url).searchParams;
  const started = performance.now();
  const out = await listEntities(user.workspaceId, {
    type: listParam(sp.get("type")), category: listParam(sp.get("category")), verification: listParam(sp.get("verification")),
    q: sp.get("q")?.slice(0, 200) ?? "", page: intParam(sp.get("page"), 1, 1, 100000), pageSize: intParam(sp.get("pageSize"), 50, 1, 200),
    sort: sp.get("sort") ?? "name", dir: sp.get("dir") === "desc" ? "desc" : "asc", ids: listParam(sp.get("ids")),
  });
  return { ...out, tookMs: Math.round(performance.now() - started) };
});
