import { route } from "@/server/api";
import { deleteEvidenceRoot } from "@/server/pipeline/review-service";

export const DELETE = route<{ id: string }>("admin", async ({ user, params }) => deleteEvidenceRoot(user.workspaceId, user.id, params.id));
