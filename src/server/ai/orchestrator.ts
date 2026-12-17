// Ask STRATUM orchestration: deterministic intent routing → tools over actual records → provider → schema validation
// → citation verification → persistence (conversations/messages) → audit.
import { q, one, tx } from "../db";
import { audit } from "../audit";
import { HttpError, type SessionUser } from "../auth";
import { log } from "../log";
import { AssistantAnswerSchema, LIMITS, ProviderError, type AskContext, type AssistantAnswer, type Citation, type IntelligenceProvider, type Intent, type ToolResult } from "./types";
import { assessmentTool, estateTool, graphTool, incidentTool, resolveEntities, roadmapTool, securityTool } from "./tools";
import { activeProvider } from "./provider";
import { accessTool, certificatesTool, conflictsTool, debtTool, dependencyTool, gapsTool, guardrailKind, guardrailTool, ownershipTool, recoveryTool, websitesTool } from "./posture-tools";
import { MockProvider } from "./providers/mock";
import type { Node } from "./graph";

/** Deterministic intent routing. Order matters: the guardrail first, then explicit framework/control phrasing, failure
 * scenarios, and the specific posture tools before the generic findings / inventory tools. */
export function routeIntent(question: string, entityCount: number): Intent {
  const s = question.toLowerCase();
  if (guardrailKind(question)) return "guardrail";
  if (/\b(controls?|frameworks?|assessments?|section \w+|compliance|requirements?|baseline)\b/.test(s)) return "assessment";
  if (/\b(fails?|failed|failure|outage|goes down|go down|is down|unavailable|blast radius|at risk if|impact(ed)? if|what happens if|compromised)\b/.test(s) && !/\b(restore|recovery) tests?\b/.test(s)) return "incident";
  if (/\b(conflict\w*|contradict\w*|disagree\w*|inconsisten\w*|mismatch\w*)\b/.test(s) && !/\bcert(ificate)?s?\b/.test(s)) return "conflicts";
  if (/\bcert(ificate)?s?\b|\bx\.?509\b/.test(s)) return "certificates";
  if (/cve-\d{4}-\d+/.test(s) || /\b(vulnerab\w*|outdated|cves?|insecure)\b[^?]{0,40}\b(dependenc\w*|librar\w*|packages?|components?)\b|\b(dependenc\w*|librar\w*|packages?)\b[^?]{0,40}\b(vulnerab\w*|cves?|outdated)\b|\b(log4j|log4shell|text4shell|supply chain)\b/.test(s)) return "dependencies";
  if (/\b(privileged|mfa|multi-?factor|2fa|admin accounts?|service (accounts?|identit\w*)|access reviews?|recertif\w*)\b/.test(s)) return "access";
  if (/\b(waf|unmonitored|not monitored|availability monitor\w*|origin protection|tls|per region|by region|regions?)\b/.test(s) || (/\b(websites?|sites?)\b/.test(s) && /\b(monitor\w*|production|prod|emea|apac|latam|na)\b/.test(s))) return "websites";
  if (/\b(recover\w*|restore|backups?|rto|rpo|disaster|dr plans?|resilien\w*)\b/.test(s)) return "recovery";
  if (/\b(technical debt|tech debt|debt register|debt)\b/.test(s)) return "debt";
  if (/\b(who owns|owners?|ownership|owned by|unowned|orphan\w*|accountable)\b/.test(s)) return "ownership";
  if (/\b(evidence gaps?|gaps?|missing evidence|undocumented)\b/.test(s)) return "gaps";
  if (/\b(path|paths|connected|connects?|between|depends? on|dependency|dependencies of|relationships?|linked|upstream|downstream|neighbou?rs)\b/.test(s) && entityCount > 0) return "graph";
  if (/\b(roadmap|priorit\w*|fix first|what should we|next steps|remediation plan|2027)\b/.test(s)) return "roadmap";
  if (/\b(findings?|vulnerab\w*|cve-\d|risks?|severity|critical|expired|expir\w*|exposure|exposed|secure|secrets?|patch\w*|weakness\w*)\b/.test(s)) return "security";
  return "estate";
}

async function runTools(workspaceId: string, intent: Intent, question: string, entities: Node[]): Promise<ToolResult[]> {
  switch (intent) {
    case "guardrail": return guardrailTool(workspaceId, question);
    case "incident": return [await incidentTool(workspaceId, question, entities)];
    case "graph": return [await graphTool(workspaceId, entities)];
    case "security": return [await securityTool(workspaceId, question, entities)];
    case "assessment": return [await assessmentTool(workspaceId, question)];
    case "roadmap": return [await roadmapTool(workspaceId)];
    case "certificates": return [await certificatesTool(workspaceId, question, entities)];
    case "websites": return [await websitesTool(workspaceId, question)];
    case "access": return [await accessTool(workspaceId, question)];
    case "dependencies": return [await dependencyTool(workspaceId, question)];
    case "ownership": return [await ownershipTool(workspaceId, question, entities)];
    case "debt": return [await debtTool(workspaceId, question)];
    case "recovery": return [await recoveryTool(workspaceId, question, entities)];
    case "conflicts": return [await conflictsTool(workspaceId, entities)];
    case "gaps": return [await gapsTool(workspaceId, question, entities)];
    default: return [await estateTool(workspaceId, question, entities)];
  }
}

/** Remove any citation that is not one of the tool-produced citations or whose document is outside the workspace. */
async function verifyCitations(workspaceId: string, answer: AssistantAnswer, allowed: Citation[]): Promise<Citation[]> {
  const key = (c: Citation) => `${c.documentId}|${JSON.stringify(c.locator)}`;
  const allow = new Map(allowed.map((c) => [key(c), c]));
  const kept = answer.citations.map((c) => allow.get(key(c))).filter((c): c is Citation => !!c);
  if (!kept.length) return [];
  const docs = await q<{ id: string }>(`select id from documents where workspace_id = $1 and id = any($2::uuid[])`, [workspaceId, [...new Set(kept.map((c) => c.documentId))]]);
  const ok = new Set(docs.map((d) => d.id));
  return kept.filter((c) => ok.has(c.documentId)).slice(0, LIMITS.citations);
}

export interface AskInput { question: string; conversationId?: string | null; context?: AskContext | null }
export interface AskOptions { provider?: IntelligenceProvider; fallbackToMock?: boolean }

export interface StoredMessage {
  id: string; role: "user" | "assistant"; content: string; answer: AssistantAnswer | null; citations: Citation[]; provider: string | null; created_at: string; error?: string | null;
}

export class AssistantError extends HttpError {
  constructor(status: number, message: string, public conversationId: string, public code: string) { super(status, message, { conversationId, code }); }
}

export async function ask(user: SessionUser, input: AskInput, opts: AskOptions = {}): Promise<{ conversationId: string; message: StoredMessage }> {
  const question = input.question.trim();
  if (!question) throw new HttpError(400, "Ask a question about your estate.");
  if (question.length > LIMITS.question) throw new HttpError(400, `Questions are limited to ${LIMITS.question} characters.`);
  const ws = user.workspaceId;

  // Conversation: always owned by this user in this workspace.
  let conversationId = input.conversationId ?? null;
  let storedContext: AskContext = {};
  if (conversationId) {
    const conv = await one<{ id: string; context: any }>(`select id, context from conversations where id = $1 and workspace_id = $2 and user_id = $3`, [conversationId, ws, user.id]);
    if (!conv) throw new HttpError(404, "Conversation not found.");
    storedContext = conv.context ?? {};
  }
  const ctxEntityId = input.context?.entityId ?? storedContext.entityId;
  const entities = await resolveEntities(ws, question, ctxEntityId);
  const contextEntity = ctxEntityId ? entities.find((e) => e.id === ctxEntityId) ?? null : null;
  if (ctxEntityId && !contextEntity) throw new HttpError(404, "The selected entity is not in this workspace.");
  const intent = routeIntent(question, entities.length);
  const toolResults = await runTools(ws, intent, question, entities);
  const allowedCitations = toolResults.flatMap((r) => r.citations);

  if (!conversationId) {
    const conv = await one<{ id: string }>(`insert into conversations(workspace_id, user_id, title, context) values ($1,$2,$3,$4) returning id`,
      [ws, user.id, question.slice(0, 120), JSON.stringify(contextEntity ? { entityId: contextEntity.id, label: contextEntity.name } : {})]);
    conversationId = conv!.id;
  }

  let providerId = "mock";
  let answer: AssistantAnswer | null = null;
  let errorMessage: string | null = null;
  let errorCode = "";
  const providerInput = { question, intent, context: { entity: contextEntity ? { id: contextEntity.id, name: contextEntity.name, type: contextEntity.type } : null }, toolResults };
  try {
    let provider = opts.provider;
    let fallback = opts.fallbackToMock ?? false;
    if (!provider) { const a = await activeProvider(ws); provider = a.provider; fallback = opts.fallbackToMock ?? a.settings.fallbackToMock; }
    providerId = provider.id;
    try {
      const raw = await provider.answer(providerInput);
      const parsed = AssistantAnswerSchema.safeParse(raw);
      if (!parsed.success) throw new ProviderError("invalid_output", `The AI provider returned an answer that failed validation (${parsed.error.issues.slice(0, 3).map((i) => i.path.join(".")).join(", ")}).`);
      answer = parsed.data;
    } catch (e) {
      if (!(e instanceof ProviderError) || e.code === "not_approved" || !fallback) throw e;
      log.warn("assistant provider failed; using approved local fallback", { provider: provider.id, err: e.message });
      answer = await new MockProvider().answer(providerInput);
      answer.unknown = [...answer.unknown, `The ${provider.label} was unavailable; this answer comes from the approved local engine.`].slice(0, LIMITS.knownUnknown);
      providerId = `mock (fallback from ${provider.id})`;
    }
    answer.citations = await verifyCitations(ws, answer, allowedCitations);
    answer.intent = intent;
  } catch (e) {
    if (e instanceof ProviderError) { errorMessage = e.message; errorCode = e.code; }
    else throw e;
  }

  const toolLog = toolResults.map((r) => ({ tool: r.tool, input: r.input, data: r.data, headline: r.headline, metrics: r.metrics, citationCount: r.citations.length }));
  const message = await tx(async (c) => {
    await q(`insert into messages(workspace_id, conversation_id, role, content) values ($1,$2,'user',$3)`, [ws, conversationId, question], c);
    const m = await one<any>(`insert into messages(workspace_id, conversation_id, role, content, answer, citations, tool_results, provider)
       values ($1,$2,'assistant',$3,$4,$5,$6,$7) returning id, role, content, answer, citations, provider, created_at`,
      [ws, conversationId, answer ? answer.summary : `Error: ${errorMessage}`, answer ? JSON.stringify(answer) : JSON.stringify({ error: errorMessage, code: errorCode }), JSON.stringify(answer?.citations ?? []), JSON.stringify(toolLog), providerId], c);
    await q(`update conversations set updated_at = now() where id = $1 and workspace_id = $2`, [conversationId, ws], c);
    await audit({ workspaceId: ws, userId: user.id, action: answer ? "assistant.answered" : "assistant.failed", targetType: "conversation", targetId: conversationId!,
      details: { intent, tools: toolResults.map((r) => r.tool), provider: providerId, citations: answer?.citations.length ?? 0, ...(errorMessage ? { error: errorMessage } : {}) } }, c);
    return m;
  });
  if (!answer) throw new AssistantError(errorCode === "not_approved" ? 403 : 503, errorMessage!, conversationId!, errorCode);
  return { conversationId: conversationId!, message: toStored(message) };
}

function toStored(m: any): StoredMessage {
  const isErr = m.answer && typeof m.answer === "object" && "error" in m.answer;
  return { id: m.id, role: m.role, content: m.content, answer: isErr ? null : m.answer, citations: m.citations ?? [], provider: m.provider, created_at: m.created_at, error: isErr ? m.answer.error : null };
}

export async function listConversations(user: SessionUser) {
  return q<any>(`select c.id, c.title, c.context, c.created_at, c.updated_at, (select count(*)::int from messages m where m.conversation_id = c.id and m.role = 'user') as questions
     from conversations c where c.workspace_id = $1 and c.user_id = $2 order by c.updated_at desc limit 50`, [user.workspaceId, user.id]);
}

export async function getConversation(user: SessionUser, id: string) {
  const conv = await one<any>(`select id, title, context, created_at, updated_at from conversations where id = $1 and workspace_id = $2 and user_id = $3`, [id, user.workspaceId, user.id]);
  if (!conv) throw new HttpError(404, "Conversation not found.");
  const messages = await q<any>(`select id, role, content, answer, citations, provider, created_at from messages where conversation_id = $1 and workspace_id = $2 order by created_at, role desc`, [id, user.workspaceId]);
  return { ...conv, messages: messages.map(toStored) };
}

export async function deleteConversation(user: SessionUser, id: string) {
  const r = await q(`delete from conversations where id = $1 and workspace_id = $2 and user_id = $3 returning id`, [id, user.workspaceId, user.id]);
  if (!r.length) throw new HttpError(404, "Conversation not found.");
  await audit({ workspaceId: user.workspaceId, userId: user.id, action: "assistant.conversation_deleted", targetType: "conversation", targetId: id });
}
