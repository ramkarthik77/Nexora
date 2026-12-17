import { route } from "@/server/api";
import { listFrameworkVersions } from "@/server/settings";

export const GET = route("viewer", async ({ user }) => ({ versions: await listFrameworkVersions(user.workspaceId) }));
