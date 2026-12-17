import { route } from "@/server/api";
import { listFindings } from "@/server/security/findings";

export const GET = route("viewer", async ({ user }) => ({ findings: await listFindings(user.workspaceId) }));
