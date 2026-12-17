import { route } from "@/server/api";
import { getRecoveryReadiness } from "@/server/response/recovery";

export const GET = route("viewer", async ({ user }) => getRecoveryReadiness(user.workspaceId));
