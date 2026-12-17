import { z } from "zod";
import { route, body } from "@/server/api";
import { aiInfo, AiSettingsSchema, providerHealth, updateAiSettings } from "@/server/ai/admin";

export const GET = route("viewer", async ({ user }) => aiInfo(user.workspaceId));
export const PUT = route("admin", async ({ user, req }) => updateAiSettings(user, await body(req, AiSettingsSchema)));
export const POST = route("analyst", async ({ user, req }) => {
  const { provider } = await body(req, z.object({ provider: z.enum(["mock", "anthropic"]) }));
  return providerHealth(user, provider);
});
