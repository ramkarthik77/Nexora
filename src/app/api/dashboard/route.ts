import { route } from "@/server/api";
import { getDashboard } from "@/server/dashboard/dashboard";

export const GET = route("viewer", async ({ user }) => {
  const started = performance.now();
  const data = await getDashboard(user.workspaceId);
  return { ...data, tookMs: Math.round(performance.now() - started) };
});
