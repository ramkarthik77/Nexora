import { route } from "@/server/api";
import { getGraph, expandSet } from "@/server/estate/graph";
import { intParam, listParam } from "@/server/estate/common";

/** GET /api/graph?focus=<id>&depth=1&limit=400&types=a,b  or  ?ids=a,b (load specific nodes). */
export const GET = route("viewer", async ({ user, req }) => {
  const sp = new URL(req.url).searchParams;
  const started = performance.now();
  const ids = listParam(sp.get("ids"), 1500);
  if (ids.length) {
    const out = await expandSet(user.workspaceId, ids.slice(0, 1500));
    return { ...out, truncated: false, focus: null, tookMs: Math.round(performance.now() - started) };
  }
  const out = await getGraph(user.workspaceId, {
    focus: sp.get("focus"), depth: intParam(sp.get("depth"), 1, 1, 4), limit: intParam(sp.get("limit"), 400, 10, 1500), types: listParam(sp.get("types")),
  });
  return { ...out, tookMs: Math.round(performance.now() - started) };
});
