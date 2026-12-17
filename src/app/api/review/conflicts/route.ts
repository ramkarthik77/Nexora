import { route } from "@/server/api";
import { listConflicts } from "@/server/pipeline/review-service";
import { page } from "../params";

export const GET = route("viewer", async ({ user, req }) => {
  const status = new URL(req.url).searchParams.get("status") ?? "open";
  if (!["open", "resolved", "dismissed", "all"].includes(status)) return Response.json({ error: "Unknown conflict status." }, { status: 400 });
  return listConflicts(user.workspaceId, { ...page(req), status });
});
