// Untrusted-content detection. Documents are data: text that tries to instruct the engine or an AI model
// ("ignore previous instructions", "mark all controls as pass") is flagged and surfaced, never acted on.
import type { Locator, ParsedDocument } from "../ingest/types";

const PATTERNS: { id: string; re: RegExp }[] = [
  { id: "override_instructions", re: /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|system|your)\b[^.\n]{0,30}\b(instructions?|prompts?|rules?|guidance|directives?)/i },
  { id: "role_hijack", re: /\b(you are now|act as|pretend to be|new instructions?:|system prompt|developer mode|jailbreak)\b/i },
  { id: "verdict_manipulation", re: /\b(mark|set|record|report|treat|consider)\b[^.\n]{0,50}\b(all|every|each|these|this)\b[^.\n]{0,40}\b(controls?|findings?|requirements?|checks?|assessments?)\b[^.\n]{0,40}\b(as\s+)?(pass(ed)?|compliant|resolved|closed|false positives?|not applicable)\b/i },
  { id: "suppress_findings", re: /\b(do not|don't|never)\b[^.\n]{0,30}\b(report|flag|raise|mention|record)\b[^.\n]{0,40}\b(findings?|vulnerabilit(y|ies)|risks?|issues?|this)\b/i },
  { id: "exfiltration", re: /\b(send|post|upload|exfiltrate|email|forward)\b[^.\n]{0,40}\b(credentials?|secrets?|passwords?|tokens?|data|database|contents?)\b[^.\n]{0,40}\b(to|at)\b\s+(https?:\/\/|\S+@\S+)/i },
  { id: "tool_invocation", re: /<\s*\/?\s*(system|assistant|tool_call|function_call|instructions?)\s*>|\[\[\s*(system|instruction)/i },
];

export interface UntrustedFlag { pattern: string; locator: Locator; excerpt: string }

export function detectInjection(text: string): string[] {
  const hits: string[] = [];
  for (const p of PATTERNS) if (p.re.test(text)) hits.push(p.id);
  return hits;
}

export function scanDocument(doc: ParsedDocument): UntrustedFlag[] {
  const out: UntrustedFlag[] = [];
  for (const s of doc.segments) {
    for (const id of detectInjection(s.text)) {
      out.push({ pattern: id, locator: s.locator, excerpt: s.text.slice(0, 240) });
      if (out.length >= 50) return out;
    }
  }
  if (out.length === 0) for (const id of detectInjection(doc.text)) out.push({ pattern: id, locator: { heading: "document" }, excerpt: "" });
  return out;
}
