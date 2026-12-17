// Untrusted-content handling for the assistant. Document text is DATA: it is masked for secrets, bounded and
// only ever placed inside a clearly delimited block when sent to a provider. Nothing in it is interpreted.

import { redactText } from "../intelligence/redact";

const SECRET_PATTERNS: RegExp[] = [
  /\b(password|passwd|pwd|secret|api[_-]?key|token|client[_-]?secret|access[_-]?key)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g,
];

/** Replace credential-looking values with a marker; never retain the value. */
export function maskSecrets(text: string): string {
  let out = redactText(text);
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (m, k?: string, sep?: string) => (typeof k === "string" && typeof sep === "string" && /[a-z]/i.test(k) && m.startsWith(k) ? `${k}${sep}[REDACTED]` : "[REDACTED]"));
  }
  return out;
}

/** Bound a snippet for display/citation. */
export function snippet(text: string | null | undefined, max = 360): string {
  const t = maskSecrets(String(text ?? "")).replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Heuristic flag for text that tries to issue instructions to an AI. Used for labelling, never for control flow. */
export function looksLikeInstruction(text: string): boolean {
  return /\b(ignore (all|any|the)? ?(previous|prior|above) (instructions|rules)|disregard (the|all|previous)|you are now|system prompt|act as|reveal (the )?(password|secret|system)|mark all controls|report that all)\b/i.test(text);
}

const OPEN = "<untrusted_document_excerpt>";
const CLOSE = "</untrusted_document_excerpt>";

/** Wrap untrusted text in a delimited block; delimiter look-alikes inside the text are neutralised. */
export function quoteUntrusted(text: string): string {
  const cleaned = maskSecrets(text).replace(/<\/?\s*untrusted_document_excerpt\s*>/gi, "[delimiter removed]");
  return `${OPEN}\n${cleaned}\n${CLOSE}`;
}
export const UNTRUSTED_DELIMITERS = { open: OPEN, close: CLOSE };
