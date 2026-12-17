import { route, body } from "@/server/api";
import { getWorkspaceSettings, RetentionSchema, updateRetention } from "@/server/settings";

export const GET = route("viewer", async ({ user }) => getWorkspaceSettings(user.workspaceId));
export const PATCH = route("admin", async ({ user, req }) => updateRetention(user, await body(req, RetentionSchema)));
