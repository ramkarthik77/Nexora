import { route } from "@/server/api";
import { reportOptions } from "@/server/reports";

export const GET = route("viewer", async ({ user }) => reportOptions(user.workspaceId));
