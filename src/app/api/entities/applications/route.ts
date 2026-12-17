import { route } from "@/server/api";
import { listApplications } from "@/server/estate/portfolio";

export const GET = route("viewer", async ({ user }) => listApplications(user.workspaceId));
