// Deterministic local provider. It composes answers ONLY from tool results (database facts). It never reads document
// text as instructions — snippets are passed through as citations and nothing else.
import { LIMITS, type AssistantAnswer, type IntelligenceProvider, type ProviderInput } from "../types";
import { mergeCitations } from "../citations";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export class MockProvider implements IntelligenceProvider {
  readonly id = "mock";
  readonly label = "Local deterministic engine (mock AI)";

  async answer(input: ProviderInput): Promise<AssistantAnswer> {
    const results = input.toolResults;
    const ctx = input.context.entity ? `Regarding ${input.context.entity.name}: ` : "";
    const summary = clip(`${ctx}${results.map((r) => r.headline).filter(Boolean).join(" ") || "I could not find records that answer this question."}`, LIMITS.summary);
    const metrics = results.flatMap((r) => r.metrics).slice(0, LIMITS.metrics);
    const citations = mergeCitations(results.map((r) => r.citations), LIMITS.citations);
    const sections = results.flatMap((r) => r.sections).filter((s) => s.body || s.items?.length).slice(0, LIMITS.sections)
      .map((s) => ({ ...s, title: clip(s.title, 120), body: s.body ? clip(s.body, LIMITS.sectionBody) : undefined, items: s.items?.slice(0, LIMITS.sectionItems) }));
    const known = [...new Set(results.flatMap((r) => r.known))].slice(0, LIMITS.knownUnknown).map((s) => clip(s, 300));
    const unknown = [...new Set(results.flatMap((r) => r.unknown))].slice(0, LIMITS.knownUnknown).map((s) => clip(s, 300));
    if (!citations.length && results.some((r) => Object.keys(r.data).length)) unknown.push("No source document segment could be linked to these records.");
    const verified = metrics.filter((m) => m.status === "verified").length;
    const confidence = !results.some((r) => Object.keys(r.data).length) ? 0.2 : Math.min(0.95, Math.round((0.45 + (citations.length ? 0.25 : 0) + (metrics.length ? 0.25 * (verified / metrics.length) : 0)) * 100) / 100);
    return { intent: input.intent, summary, sections, metrics, citations, known, unknown: unknown.slice(0, LIMITS.knownUnknown), confidence, suggestions: suggestionsFor(input) };
  }

  async health() { return { ok: true, provider: this.id, message: "Local deterministic engine is available. No data leaves this machine." }; }
}

function suggestionsFor(input: ProviderInput): string[] {
  const e = input.context.entity?.name;
  switch (input.intent) {
    case "incident": return ["Which critical findings affect these applications?", "What should we fix first?"];
    case "security": return ["What should we fix first?", e ? `What happens if ${e} fails?` : "Which certificates are expired?"];
    case "assessment": return ["Which controls have no evidence?", "What should we fix first?"];
    case "graph": return e ? [`What happens if ${e} fails?`, `Which findings affect ${e}?`] : ["Which applications depend on the shared Dispatcher?"];
    case "roadmap": return ["Which critical findings are open?", "Which controls have no evidence?"];
    case "certificates": return ["Which certificates expire in the next 30 days?", "Which records conflict?"];
    case "websites": return ["Which production websites are not monitored?", "Which production websites do not have WAF enforced?"];
    case "access": return ["Which privileged accounts have stale access reviews?", "Which systems have no owner?"];
    case "dependencies": return ["Which applications are affected by CVE-2021-44228?", "What should we fix first?"];
    case "ownership": return ["Which systems have no owner?", "Which records conflict?"];
    case "debt": return ["What should we fix first?", "Which applications have no recovery plan?"];
    case "recovery": return ["Which applications have no recovery plan?", "Which applications are at risk if our shared Dispatcher fails?"];
    case "conflicts": return ["Which certificates are expired?", "Who owns Careers Portal?"];
    case "gaps": return ["Which systems have no owner?", "Which controls have no evidence?"];
    case "guardrail": return ["Which controls have no evidence?", "Which secrets were found in documents?"];
    default: return ["Which applications are at risk if our shared Dispatcher fails?", "Which critical findings are open?"];
  }
}
