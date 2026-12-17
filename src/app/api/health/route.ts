import { NextResponse } from "next/server";
import { systemHealth } from "@/server/settings";
import { currentUser } from "@/server/auth";

export const dynamic = "force-dynamic";

/**
 * Health check for load balancers and operators: no workspace data is returned. Unauthenticated callers receive only
 * the overall status and per-component booleans; signed-in users additionally see versions, migration names, worker
 * details and error messages (Settings → System), which would otherwise help an attacker fingerprint the install.
 */
export async function GET() {
  const h = await systemHealth();
  const status = h.status === "down" ? 503 : 200;
  const headers = { "cache-control": "no-store" };
  const user = await currentUser().catch(() => null);
  if (user) return NextResponse.json(h, { status, headers });
  return NextResponse.json({
    status: h.status, version: h.version, checkedAt: h.checkedAt,
    database: { ok: h.database.ok }, migrations: { ok: h.migrations.ok }, worker: { ok: h.worker.ok },
  }, { status, headers });
}
