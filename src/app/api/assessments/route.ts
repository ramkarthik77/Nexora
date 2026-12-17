import { z } from "zod";
import { route, body } from "@/server/api";
import { createAssessment, listAssessments } from "@/server/assessments/assessments";

export const GET = route("viewer", async ({ user }) => ({ assessments: await listAssessments(user.workspaceId) }));

const Input = z.object({ frameworkVersionId: z.string().uuid(), name: z.string().trim().min(3).max(200), scopeEntityId: z.string().uuid().nullable().optional() });
export const POST = route("analyst", async ({ user, req }) => createAssessment(user.workspaceId, user.id, await body(req, Input)));
