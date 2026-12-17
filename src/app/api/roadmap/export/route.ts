import { route } from "@/server/api";
import { HttpError } from "@/server/auth";
import { audit } from "@/server/audit";
import { buildReport } from "@/server/reports/builders";
import { downloadResponse, exportReport } from "@/server/reports";
import { EXPORT_FORMATS, type ExportFormat } from "@/server/reports/model";

/** Export the current roadmap directly (without creating a snapshot). */
export const GET = route("viewer", async ({ user, req }) => {
  const format = (new URL(req.url).searchParams.get("format") ?? "xlsx") as ExportFormat;
  if (!EXPORT_FORMATS.includes(format) || format === "sarif") throw new HttpError(400, "Format must be html, pdf, xlsx, csv or json.");
  const model = await buildReport(user.workspaceId, "remediation_roadmap", {}, user);
  await audit({ workspaceId: user.workspaceId, userId: user.id, action: "roadmap.exported", targetType: "roadmap", details: { format } });
  return downloadResponse(await exportReport(model, format));
});
