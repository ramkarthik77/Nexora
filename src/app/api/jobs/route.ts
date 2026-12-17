import { route } from "@/server/api";
import { jobStatus } from "@/server/settings";

export const GET = route("viewer", async ({ user }) => jobStatus(user.workspaceId));
