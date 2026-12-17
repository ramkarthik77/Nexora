import { z } from "zod";
import { route, body } from "@/server/api";
import { generateSnapshot, listSnapshots, REPORT_KINDS } from "@/server/reports";
import { REPORT_KIND_IDS, EXPORT_FORMATS } from "@/server/reports/model";

export const GET = route("viewer", async ({ user }) => ({ catalog: REPORT_KINDS, formats: EXPORT_FORMATS, snapshots: await listSnapshots(user.workspaceId) }));

const Generate = z.object({
  kind: z.enum(REPORT_KIND_IDS),
  params: z.object({
    entityId: z.string().uuid().optional(), frameworkVersionId: z.string().uuid().optional(), sectionId: z.string().uuid().optional(), days: z.number().int().min(1).max(3650).optional(),
  }).strict().default({}),
  format: z.enum(EXPORT_FORMATS).optional(),
});

// Generating a snapshot persists data, so it requires the analyst role; viewers can read and export existing snapshots.
export const POST = route("analyst", async ({ user, req }) => {
  const input = await body(req, Generate);
  const snap = await generateSnapshot(user, input.kind, input.params);
  return { id: snap.id, createdAt: snap.createdAt, title: snap.model.title, kind: snap.model.kind, metrics: snap.model.metrics, exportUrl: input.format ? `/api/reports/${snap.id}/export?format=${input.format}` : null };
});
