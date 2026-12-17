import { z } from "zod";
import { q } from "../db";
import { audit } from "../audit";
import { HttpError, type SessionUser } from "../auth";
import { requireAdmin } from "../settings";
import { getAiSettings, isApproved, PROVIDERS, providerById, type ProviderId } from "./provider";
import { ProviderError } from "./types";

export const DATA_HANDLING = {
  mock: ["Runs entirely inside STRATUM; no data leaves this machine.", "Answers are composed deterministically from database records and cite their source segments.", "Suitable for local functional acceptance; it does not perform natural-language reasoning."],
  anthropic: ["Sends the question, the selected entity and tool results (record names, counts, bounded document excerpts with secrets masked) to the approved provider.", "Document excerpts are wrapped as untrusted data; provider output is schema-validated and citations are restricted to records STRATUM retrieved.", "Requires organisational approval (NEXORA_AI_PROVIDER=anthropic and NEXORA_AI_PROVIDER_APPROVED=true) and an ANTHROPIC_API_KEY on the server."],
} as const;

export async function aiInfo(workspaceId: string) {
  const s = await getAiSettings(workspaceId);
  const usage = await q<{ provider: string; n: number }>(`select provider, count(*)::int n from messages where workspace_id = $1 and role = 'assistant' and created_at > now() - interval '30 days' group by provider order by n desc`, [workspaceId]);
  return {
    current: s.provider, fallbackToMock: s.fallbackToMock,
    providers: PROVIDERS.map((p) => ({ ...p, approved: isApproved(p.id), dataHandling: DATA_HANDLING[p.id] })),
    env: { NEXORA_AI_PROVIDER: process.env.NEXORA_AI_PROVIDER ?? null, approvalFlag: process.env.NEXORA_AI_PROVIDER_APPROVED === "true", apiKeyConfigured: !!process.env.ANTHROPIC_API_KEY },
    usage,
  };
}

export const AiSettingsSchema = z.object({ provider: z.enum(["mock", "anthropic"]), fallbackToMock: z.boolean() });

export async function updateAiSettings(actor: SessionUser, input: z.infer<typeof AiSettingsSchema>) {
  requireAdmin(actor);
  if (!isApproved(input.provider)) {
    await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: "ai.provider_change_refused", targetType: "workspace", targetId: actor.workspaceId, details: { provider: input.provider } });
    throw new HttpError(403, `Provider not approved: ${input.provider} cannot be selected until an administrator sets NEXORA_AI_PROVIDER=${input.provider} and NEXORA_AI_PROVIDER_APPROVED=true on the server after organisational approval.`);
  }
  const before = await getAiSettings(actor.workspaceId);
  await q(`update workspaces set settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{ai}', coalesce(settings->'ai','{}'::jsonb) || $2::jsonb) where id = $1`, [actor.workspaceId, JSON.stringify(input)]);
  await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: "ai.settings_updated", targetType: "workspace", targetId: actor.workspaceId, details: { before, after: input } });
  return aiInfo(actor.workspaceId);
}

export async function providerHealth(actor: SessionUser, id: ProviderId) {
  let result;
  try { result = await providerById(id).health(); }
  catch (e) { result = { ok: false, provider: id, message: e instanceof ProviderError ? e.message : (e as Error).message }; }
  await audit({ workspaceId: actor.workspaceId, userId: actor.id, action: "ai.health_checked", targetType: "ai_provider", targetId: id, details: { ok: result.ok } });
  return { ...result, checkedAt: new Date().toISOString() };
}
