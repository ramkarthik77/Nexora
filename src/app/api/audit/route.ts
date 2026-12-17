import { route } from "@/server/api";
import { AuditQuerySchema, queryAudit } from "@/server/settings";

export const GET = route("admin", async ({ user, req }) => {
  const sp = Object.fromEntries([...new URL(req.url).searchParams.entries()].filter(([, v]) => v !== ""));
  return queryAudit(user, AuditQuerySchema.parse(sp));
});
