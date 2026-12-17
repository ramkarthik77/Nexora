import { route } from "@/server/api";
import { HttpError } from "@/server/auth";
import { audit } from "@/server/audit";
import { downloadResponse, exportReport, getSnapshot } from "@/server/reports";
import { EXPORT_FORMATS, type ExportFormat } from "@/server/reports/model";

export const GET = route<{ id: string }>("viewer", async ({ user, params, req }) => {
  const url = new URL(req.url);
  const format = (url.searchParams.get("format") ?? "html") as ExportFormat;
  if (!EXPORT_FORMATS.includes(format)) throw new HttpError(400, `Format must be one of ${EXPORT_FORMATS.join(", ")}.`);
  const snap = await getSnapshot(user.workspaceId, params.id);
  const file = await exportReport(snap.model, format);
  await audit({ workspaceId: user.workspaceId, userId: user.id, action: "report.exported", targetType: "report_snapshot", targetId: snap.id, details: { format } });
  return downloadResponse(file, url.searchParams.get("inline") === "1" && format === "html");
});
