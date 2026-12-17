import { NextResponse } from "next/server";
import { systemHealth } from "@/server/settings";

export const dynamic = "force-dynamic";

/** Unauthenticated health check for load balancers and operators: no workspace data is returned. */
export async function GET() {
  const h = await systemHealth();
  return NextResponse.json(h, { status: h.status === "down" ? 503 : 200, headers: { "cache-control": "no-store" } });
}
