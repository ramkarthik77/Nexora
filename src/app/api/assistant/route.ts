import { z } from "zod";
import { route, body } from "@/server/api";
import { ask, listConversations } from "@/server/ai/orchestrator";
import { suggestedQuestions } from "@/server/ai/suggestions";
import { getAiSettings, PROVIDERS, isApproved } from "@/server/ai/provider";

export const GET = route("viewer", async ({ user, req }) => {
  const entityId = new URL(req.url).searchParams.get("entity");
  const [conversations, suggestions, ai] = await Promise.all([
    listConversations(user),
    suggestedQuestions(user.workspaceId, entityId && /^[0-9a-f-]{36}$/i.test(entityId) ? entityId : null),
    getAiSettings(user.workspaceId),
  ]);
  const p = PROVIDERS.find((x) => x.id === ai.provider)!;
  return { conversations, suggestions, provider: { id: p.id, label: p.label, approved: isApproved(p.id), external: p.external } };
});

const Ask = z.object({
  question: z.string().trim().min(1).max(1000),
  conversationId: z.string().uuid().nullish(),
  context: z.object({ entityId: z.string().uuid().optional(), label: z.string().max(200).optional() }).nullish(),
});

// Viewers may ask: answering is read-only over workspace records (persisting the conversation is the user's own data).
export const POST = route("viewer", async ({ user, req }) => ask(user, await body(req, Ask)));
