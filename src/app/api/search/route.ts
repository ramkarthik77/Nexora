import { route } from "@/server/api";
import { globalSearch } from "@/server/search";

export const GET = route("viewer", async ({ user, req }) => {
  const term = new URL(req.url).searchParams.get("q")?.slice(0, 200) ?? "";
  const started = performance.now();
  const hits = await globalSearch(user.workspaceId, term);
  return { hits, tookMs: Math.round(performance.now() - started) };
});
