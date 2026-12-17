import { z } from "zod";
import { body, route } from "@/server/api";
import { startRun } from "@/server/pipeline";
import { listRuns } from "@/server/pipeline/review-service";

export const GET = route("viewer", async ({ user, req }) => {
  const limit = Number(new URL(req.url).searchParams.get("limit") ?? 50);
  return listRuns(user.workspaceId, Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 200) : 50);
});

const Start = z.object({ rootId: z.string().uuid(), mode: z.enum(["incremental", "full"]).default("incremental") });

export const POST = route("analyst", async ({ user, req }) => {
  const b = await body(req, Start);
  const r = await startRun({ workspaceId: user.workspaceId, rootId: b.rootId, userId: user.id, mode: b.mode });
  return Response.json({ id: r.id, runId: r.id, jobId: r.jobId, status: "queued" }, { status: 202 });
});
