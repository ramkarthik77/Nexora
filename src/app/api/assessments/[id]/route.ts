import { route } from "@/server/api";
import { getAssessment } from "@/server/assessments/assessments";

export const GET = route<{ id: string }>("viewer", async ({ user, params }) => getAssessment(user.workspaceId, params.id));
