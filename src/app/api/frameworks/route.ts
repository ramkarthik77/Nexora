import { route } from "@/server/api";
import { listFrameworks } from "@/server/assessments/frameworks";

export const GET = route("viewer", async ({ user }) => ({ frameworks: await listFrameworks(user.workspaceId) }));
