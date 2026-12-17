import { route } from "@/server/api";
import { listRoadmap, regenerateRoadmap } from "@/server/roadmap";

export const GET = route("viewer", async ({ user }) => listRoadmap(user.workspaceId));
export const POST = route("analyst", async ({ user }) => {
  const result = await regenerateRoadmap(user.workspaceId, user.id);
  return { ...result, roadmap: await listRoadmap(user.workspaceId) };
});
