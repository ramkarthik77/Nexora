import { z } from "zod";
import { route } from "@/server/api";
import { HttpError } from "@/server/auth";
import { buildReport } from "@/server/reports/builders";
import { REPORT_KIND_IDS } from "@/server/reports/model";

const Query = z.object({
  kind: z.enum(REPORT_KIND_IDS),
  entityId: z.string().uuid().optional(), frameworkVersionId: z.string().uuid().optional(), sectionId: z.string().uuid().optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
});

// Live (not persisted) report model, computed from the database for on-screen dashboards. Read-only.
export const GET = route("viewer", async ({ user, req }) => {
  const parsed = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) throw new HttpError(400, "Invalid report parameters.", parsed.error.issues);
  const { kind, ...params } = parsed.data;
  return buildReport(user.workspaceId, kind, params, user);
});
