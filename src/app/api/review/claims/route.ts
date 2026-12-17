import { z } from "zod";
import { body, route } from "@/server/api";
import { decideClaims, listClaims } from "@/server/pipeline/review-service";
import { page } from "../params";

export const GET = route("viewer", async ({ user, req }) => {
  const sp = new URL(req.url).searchParams;
  const status = sp.get("status") ?? "proposed";
  if (!["proposed", "confirmed", "rejected", "conflicting", "superseded"].includes(status)) return Response.json({ error: "Unknown claim status." }, { status: 400 });
  return listClaims(user.workspaceId, { ...page(req), status, q: sp.get("q") ?? undefined });
});

const Bulk = z.object({ ids: z.array(z.string().uuid()).min(1).max(1000), decision: z.enum(["confirm", "reject"]), note: z.string().max(2000).nullable().optional() });

export const POST = route("analyst", async ({ user, req }) => {
  const b = await body(req, Bulk);
  return decideClaims(user.workspaceId, user.id, [...new Set(b.ids)], b.decision, b.note);
});
