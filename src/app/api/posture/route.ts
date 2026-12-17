import { route } from "@/server/api";
import { getPosture } from "@/server/security/posture";

export const GET = route("viewer", async ({ user }) => getPosture(user.workspaceId));
