import { z } from "zod";
import { route, body } from "@/server/api";
import { createInvestigation, listInvestigations } from "@/server/response/investigations";

export const GET = route("viewer", async ({ user }) => ({ investigations: await listInvestigations(user.workspaceId) }));
const Input = z.object({ entityId: z.string().uuid(), scenario: z.enum(["unavailable", "compromised", "degraded"]), title: z.string().max(200).nullable().optional() });
export const POST = route("analyst", async ({ user, req }) => createInvestigation(user.workspaceId, user.id, await body(req, Input)));
