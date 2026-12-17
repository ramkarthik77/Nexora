import { z } from "zod";
import { route, body } from "@/server/api";
import { getInvestigation, updateInvestigation } from "@/server/response/investigations";

export const GET = route<{ id: string }>("viewer", async ({ user, params }) => getInvestigation(user.workspaceId, params.id));
const Input = z.object({ refresh: z.boolean().optional(), status: z.enum(["open", "closed"]).optional() });
export const PATCH = route<{ id: string }>("analyst", async ({ user, req, params }) => updateInvestigation(user.workspaceId, user.id, params.id, await body(req, Input)));
