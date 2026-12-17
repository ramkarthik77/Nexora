import { z } from "zod";
import { body, route } from "@/server/api";
import { addEvidenceRoot, listEvidenceRoots } from "@/server/pipeline/review-service";

export const GET = route("viewer", async ({ user }) => listEvidenceRoots(user.workspaceId));

const Add = z.object({ path: z.string().trim().min(1, "Folder path is required.").max(1024), label: z.string().trim().max(200).nullable().optional() });

export const POST = route("admin", async ({ user, req }) => {
  const b = await body(req, Add);
  return Response.json(await addEvidenceRoot(user.workspaceId, user.id, b), { status: 201 });
});
