import { z } from "zod";
import { body, route } from "@/server/api";
import { decideClaims } from "@/server/pipeline/review-service";

const Decide = z.object({ decision: z.enum(["confirm", "reject"]), note: z.string().max(2000).nullable().optional() });

export const POST = route<{ id: string }>("analyst", async ({ user, req, params }) => {
  const b = await body(req, Decide);
  return decideClaims(user.workspaceId, user.id, [params.id], b.decision, b.note);
});
