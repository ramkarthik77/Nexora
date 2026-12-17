// Secret redaction. Document content is untrusted and may contain credentials; STRATUM must never retain
// credential values (spec §21). Every segment, table cell and text body passes through redact() before it is
// stored. Only a marker "[REDACTED:<type>]" and the type are kept — never the value, a hash of it, or a prefix.
import type { ParsedDocument } from "../ingest/types";

export interface Redaction { type: string; count: number }

interface Rule { type: string; re: RegExp; group?: number }

// Order matters: specific credential formats first, then generic key=value assignments.
const RULES: Rule[] = [
  { type: "private_key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----|$)/g },
  { type: "aws_access_key", re: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA)[A-Z0-9]{16}\b/g },
  { type: "aws_secret_key", re: /(aws_?secret_?(?:access_?)?key\s*["']?\s*[:=]\s*["']?)([A-Za-z0-9/+=]{40})/gi, group: 2 },
  { type: "github_token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/g },
  { type: "slack_token", re: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g },
  { type: "google_api_key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { type: "stripe_key", re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { type: "jwt", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { type: "bearer_token", re: /(\bbearer\s+)([A-Za-z0-9._~+/=-]{20,})/gi, group: 2 },
  { type: "basic_auth_header", re: /(\bauthorization\s*[:=]\s*basic\s+)([A-Za-z0-9+/=]{12,})/gi, group: 2 },
  // scheme://user:password@host — keep scheme/user/host, drop the password.
  { type: "connection_string", re: /(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@'"]{1,64}:)([^\s@'"]{3,})(@[^\s'"]+)/gi, group: 2 },
  { type: "connection_string", re: /((?:password|pwd)\s*=\s*)([^;'"\s]{3,})(?=;|$|\s|'|")/gi, group: 2 },
  { type: "azure_storage_key", re: /(AccountKey\s*=\s*)([A-Za-z0-9+/=]{40,})/gi, group: 2 },
  { type: "api_key", re: /(\b(?:api[_-]?key|x-api-key|apikey|client[_-]?secret|access[_-]?token|auth[_-]?token|secret[_-]?key|private[_-]?token)\s*["']?\s*[:=]\s*["']?)([A-Za-z0-9._~+/=-]{12,})/gi, group: 2 },
  { type: "password", re: /(\b(?:password|passwd|passphrase|pass|pwd|secret)\s*["']?\s*(?:[:=]|\bis\b)\s*["']?)([^\s"',;]{4,})/gi, group: 2 },
];

const MARKER_RE = /^\[REDACTED:[a-z_]+\]$/;

/** Redact secrets in a string. Returns the safe text and the types found. */
export function redactText(input: string, found?: Map<string, number>): string {
  if (!input) return input;
  let out = input;
  for (const rule of RULES) {
    out = out.replace(rule.re, (...args: any[]) => {
      const match: string = args[0];
      if (rule.group === undefined) {
        bump(found, rule.type);
        return `[REDACTED:${rule.type}]`;
      }
      const groups: string[] = args.slice(1, args.length - 2).filter((g: unknown) => typeof g === "string" || g === undefined) as string[];
      const secret = groups[rule.group - 1];
      if (!secret || MARKER_RE.test(secret) || secret.startsWith("[REDACTED") || isPlaceholder(secret)) return match;
      // Generic "password: word" needs credential-like entropy (digit, symbol or length) to avoid prose.
      if (rule.type === "password" && !/[\d!@#$%^&*?+=~]/.test(secret) && secret.length < 10) return match;
      bump(found, rule.type);
      const pre = groups.slice(0, rule.group - 1).join("");
      const post = groups.slice(rule.group).filter(Boolean).join("");
      return `${pre}[REDACTED:${rule.type}]${post}`;
    });
  }
  return out;
}

/** Values that look like documentation placeholders, not credentials. */
function isPlaceholder(v: string): boolean {
  return /^(\*+|x+|<[^>]*>|\$\{[^}]*\}|\{\{[^}]*\}\}|%[A-Z_]+%|redacted|changeme?|example|placeholder|none|null|n\/?a|required|optional|true|false|yes|no|policy|rotation|manager|vault|managed|stored|reset|expiry|expires|length)$/i.test(v)
    || /^(vault|secret|keyvault|ssm|env):/i.test(v);
}

function bump(m: Map<string, number> | undefined, type: string) {
  if (m) m.set(type, (m.get(type) ?? 0) + 1);
}

/** Header names whose cell values are credentials regardless of their shape. */
const SECRET_HEADER = /^(password|passwd|pwd|secret|client secret|api key|apikey|access key|secret key|token|access token|private key|credential|credentials)$/i;

export function isSecretHeader(h: string): boolean {
  return SECRET_HEADER.test(h.trim().replace(/[_-]+/g, " "));
}

/** Redact a whole parsed document in place-safe fashion (returns a new object). */
export function redactDocument(doc: ParsedDocument): { doc: ParsedDocument; redactions: Redaction[] } {
  const found = new Map<string, number>();
  const removed = new Set<string>();
  const cell = (h: string, v: string) => {
    if (isSecretHeader(h) && v && v.trim().length >= 4 && !isPlaceholder(v.trim()) && !/^\[REDACTED/.test(v)) { bump(found, "credential_field"); removed.add(v); return "[REDACTED:credential_field]"; }
    return redactText(v, found);
  };
  const safe: ParsedDocument = {
    ...doc,
    title: doc.title ? redactText(doc.title) : doc.title,
    text: redactText(doc.text, new Map()),
    segments: doc.segments.map((s) => {
      const data = s.data ? Object.fromEntries(Object.entries(s.data).map(([k, v]) => [k, cell(k, v)])) : undefined;
      let text = redactText(s.text, new Map());
      if (data) for (const [k, v] of Object.entries(s.data ?? {})) if (data[k] !== v && v) text = text.split(v).join(data[k]);
      return data ? { ...s, text, data } : { ...s, text };
    }),
    tables: doc.tables.map((t) => ({
      ...t,
      rows: t.rows.map((r) => ({ ...r, values: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, cell(k, v)])) })),
    })),
  };
  // Count once, from the table/segment view (text duplicates segment content).
  if (found.size === 0) redactText(doc.text, found);
  // Final safety net: stored text must not contain any value that redaction removed from a cell.
  for (const v of removed) {
    safe.text = safe.text.split(v).join("[REDACTED:credential_field]");
    for (const s of safe.segments) if (s.text.includes(v)) s.text = s.text.split(v).join("[REDACTED:credential_field]");
  }
  return { doc: safe, redactions: [...found.entries()].map(([type, count]) => ({ type, count })) };
}

export const REDACTION_MARKER_RE = /\[REDACTED:([a-z_]+)\]/g;
