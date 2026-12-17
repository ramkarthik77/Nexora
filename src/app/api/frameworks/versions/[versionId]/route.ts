import { route } from "@/server/api";
import { getVersionStructure } from "@/server/assessments/frameworks";

export const GET = route<{ versionId: string }>("viewer", async ({ user, params }) => getVersionStructure(user.workspaceId, params.versionId));
