// Provider selection and AI governance (spec §17, §21): only approved providers run; an unavailable provider yields
// an explicit error unless the workspace has opted into the approved local fallback.
import { one } from "../db";
import { MockProvider } from "./providers/mock";
import { AnthropicProvider, ANTHROPIC_MODEL, anthropicApproved } from "./providers/anthropic";
import { ProviderError, type IntelligenceProvider } from "./types";

export const PROVIDERS = [
  { id: "mock", label: "Local deterministic engine (mock AI)", external: false },
  { id: "anthropic", label: `Anthropic Claude (${ANTHROPIC_MODEL})`, external: true },
] as const;
export type ProviderId = (typeof PROVIDERS)[number]["id"];

export interface AiSettings { provider: ProviderId; fallbackToMock: boolean }

export async function getAiSettings(workspaceId: string): Promise<AiSettings> {
  const row = await one<{ settings: any }>(`select settings from workspaces where id = $1`, [workspaceId]);
  const ai = row?.settings?.ai ?? {};
  return { provider: ai.provider === "anthropic" ? "anthropic" : "mock", fallbackToMock: ai.fallbackToMock === true };
}

export function isApproved(id: ProviderId): boolean {
  return id === "mock" ? true : anthropicApproved();
}

export function providerById(id: ProviderId): IntelligenceProvider {
  if (id === "anthropic") {
    if (!anthropicApproved()) throw new ProviderError("not_approved", "Provider not approved: the Anthropic provider requires NEXORA_AI_PROVIDER=anthropic and NEXORA_AI_PROVIDER_APPROVED=true. Ask an administrator or switch to the local engine in Settings → AI provider.");
    return new AnthropicProvider();
  }
  return new MockProvider();
}

/** The provider a workspace uses for Ask STRATUM. Throws ProviderError("not_approved") for unapproved selections. */
export async function activeProvider(workspaceId: string): Promise<{ provider: IntelligenceProvider; settings: AiSettings }> {
  const settings = await getAiSettings(workspaceId);
  return { provider: providerById(settings.provider), settings };
}
