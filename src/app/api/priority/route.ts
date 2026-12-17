import { route } from "@/server/api";
import { getPriorityActions } from "@/server/dashboard/priority";
import { intParam } from "@/server/estate/common";

export const GET = route("viewer", async ({ user, req }) => {
  const limit = intParam(new URL(req.url).searchParams.get("limit"), 100, 1, 500);
  return getPriorityActions(user.workspaceId, limit);
});
