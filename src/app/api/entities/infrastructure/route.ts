import { route } from "@/server/api";
import { listInfrastructure } from "@/server/estate/portfolio";

export const GET = route("viewer", async ({ user }) => listInfrastructure(user.workspaceId));
