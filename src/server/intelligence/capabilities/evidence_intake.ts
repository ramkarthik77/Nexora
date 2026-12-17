// Capability 3 — Evidence intake: normalises evidence trackers (control ref → evidence item, status, date, reviewer),
// and records provenance for every document (owner, version, review/issue date) plus safety signals: secrets that
// were redacted at intake and instruction-like text that is kept as untrusted data (never acted on).
import type { Capability, ExtractInput } from "../types";
import type { Locator } from "../../ingest/types";
import { clean, isBlankish, parseDate, sha256 } from "../normalize";
import { REDACTION_MARKER_RE } from "../redact";
import { detectInjection } from "../safety";
import { CONF, ClaimSink, roleRows } from "./helpers";

const PROVENANCE: [string, RegExp][] = [
  ["document_owner", /\b(?:document owner|prepared by|author|issued by|maintained by)\s*[:\-]?\s*([A-Z][^|\n;,.]{2,60})/],
  ["document_version", /\bversion\s*[:\-]?\s*v?(\d+(?:\.\d+){0,2})\b/i],
  ["last_reviewed", /\b(?:last reviewed|reviewed on|review date|last updated|updated on|as of|issued|effective date|exported|generated)\b[^0-9A-Za-z]{0,4}(?:by [^,]{1,40}, )?(\d{4}-\d{2}-\d{2}|\d{1,2} [A-Z][a-z]+ \d{4}|[A-Z][a-z]+ \d{1,2},? \d{4})/i],
  ["classification_label", /\bclassification\s*[:\-]\s*(public|internal|confidential|restricted|secret)\b/i],
];
const EXPORT_KEYS = /^(?:[\w.]*\.)?(exportedAt|exported|generatedAt|generated|scanDate|reportDate|snapshotDate|asOf)$/i;

export const evidenceIntake: Capability = {
  id: "evidence_intake",
  applies: () => true,
  extract(doc: ExtractInput) {
    const sink = new ClaimSink("evidence_intake");
    const dk = doc.relPath;
    const first: Locator = doc.parsed.segments[0]?.locator ?? { path: "$" };
    // Evidence tracker rows.
    for (const t of roleRows(doc, ["evidence_tracker"], ["control_id", "evidence", "evidence_status", "evidence_date", "reviewer", "notes", "owner"])) {
      for (const r of t.rows) {
        const control = r.get("control_id");
        if (isBlankish(control)) continue;
        const evidence = r.get("evidence");
        const key = `${control}|${sha256(`${dk}|${control}|${evidence}`).slice(0, 10)}`;
        const name = isBlankish(evidence) ? `${control}: (no evidence)` : `${control}: ${evidence}`;
        sink.entityKeyed("evidence_item", key, name, r.locator, CONF.table);
        const a = (p: string, v: unknown) => sink.attr("evidence_item", key, name, p, v, r.locator, CONF.table);
        a("control_id", control);
        a("evidence", isBlankish(evidence) ? null : evidence);
        a("evidence_status", r.get("evidence_status") || (isBlankish(evidence) ? "missing" : null));
        a("evidence_date", parseDate(r.get("evidence_date")));
        a("reviewer", r.get("reviewer"));
        a("comments", Object.entries(r.values).find(([k]) => /comment|remark|note/i.test(k))?.[1]);
      }
    }
    // Document provenance from the first segments.
    const head = doc.parsed.segments.slice(0, 8).filter((s) => s.kind !== "row").map((s) => s.text).join("\n").slice(0, 2500);
    for (const [pred, re] of PROVENANCE) {
      const m = head.match(re);
      if (!m) continue;
      const v = pred === "last_reviewed" ? parseDate(m[1]) : clean(m[1]);
      if (v) sink.attr("document", dk, doc.fileName, pred, v, first, CONF.record);
    }
    for (const s of doc.parsed.segments) {
      if (s.kind !== "record") continue;
      const m = s.text.match(/^([\w.]+):\s*(.+)$/);
      if (m && EXPORT_KEYS.test(m[1])) { const d = parseDate(m[2]); if (d) { sink.attr("document", dk, doc.fileName, "exported_at", d, s.locator, CONF.record); break; } }
    }
    // Secrets redacted at intake: type and location only (the value was never stored).
    const bySeg = new Map<string, { locator: Locator; types: Map<string, number> }>();
    for (const s of doc.parsed.segments) {
      for (const m of s.text.matchAll(REDACTION_MARKER_RE)) {
        const k = JSON.stringify(s.locator);
        const e = bySeg.get(k) ?? { locator: s.locator, types: new Map<string, number>() };
        e.types.set(m[1], (e.types.get(m[1]) ?? 0) + 1);
        bySeg.set(k, e);
      }
    }
    for (const e of bySeg.values()) for (const [type, count] of e.types) sink.attr("document", dk, doc.fileName, "secret_exposure", { type, count }, e.locator, CONF.record);
    // Instruction-like content: recorded as untrusted data, never followed.
    for (const s of doc.parsed.segments) {
      if (s.kind === "slide" || s.kind === "page") continue;
      for (const h of detectInjection(s.text)) sink.attr("document", dk, doc.fileName, "untrusted_instruction", { pattern: h, excerpt: s.text.slice(0, 160) }, s.locator, CONF.record);
    }
    return sink.claims;
  },
};
