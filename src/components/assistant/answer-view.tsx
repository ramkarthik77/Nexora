"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { CheckCircle2, CircleDashed, CircleAlert, FileText, HelpCircle, ChevronDown, ExternalLink, Info } from "lucide-react";
import { cn } from "@/lib/utils";

export interface Metric { label: string; value: number | string; status: "verified" | "potential" | "missing"; detail?: string }
export interface Citation { documentId: string; fileName: string; locator: Record<string, unknown>; locatorLabel: string; snippet: string; segmentId?: string; entityId?: string; findingId?: string; controlId?: string }
export interface SectionItem { label: string; detail?: string; status?: Metric["status"]; entityId?: string; findingId?: string; controlId?: string; href?: string }
export interface Answer {
  intent: string; summary: string; sections: { title: string; body?: string; items?: SectionItem[] }[]; metrics: Metric[]; citations: Citation[];
  known: string[]; unknown: string[]; confidence: number; suggestions?: string[];
}

export const STATUS_STYLE: Record<Metric["status"], { label: string; icon: React.ComponentType<{ className?: string }>; chip: string; dot: string }> = {
  verified: { label: "Verified", icon: CheckCircle2, chip: "border-ok/30 bg-ok/8 text-ok", dot: "bg-ok" },
  potential: { label: "Potential", icon: CircleDashed, chip: "border-medium/35 bg-medium/8 text-medium", dot: "bg-medium" },
  missing: { label: "Missing evidence", icon: CircleAlert, chip: "border-critical/30 bg-critical/8 text-critical", dot: "bg-critical" },
};

export function MetricChip({ m }: { m: Metric }) {
  const s = STATUS_STYLE[m.status];
  return (
    <div className={cn("min-w-0 rounded-lg border px-3 py-2", s.chip)} title={m.detail}>
      <p className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide"><s.icon className="size-3 shrink-0" aria-hidden />{s.label}</p>
      <p className="mt-0.5 text-fg"><span className="text-lg font-semibold tabular-nums">{typeof m.value === "number" ? m.value.toLocaleString() : m.value}</span> <span className="text-[13px] text-fg-muted">{m.label}</span></p>
      {m.detail && <p className="mt-0.5 line-clamp-2 text-[11px] text-fg-subtle">{m.detail}</p>}
    </div>
  );
}

function hrefFor(i: SectionItem) {
  if (i.href) return i.href;
  if (i.findingId) return `/security/findings?finding=${i.findingId}`;
  if (i.controlId) return `/security/assessments?control=${i.controlId}`;
  if (i.entityId) return `/estate/inventory?entity=${i.entityId}`;
  return null;
}

function Section({ s, defaultOpen }: { s: Answer["sections"][number]; defaultOpen: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen);
  const id = React.useId();
  const items = s.items ?? [];
  return (
    <div className="rounded-lg border border-border">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-[13px] font-medium hover:bg-bg-subtle/70">
        <span className="truncate">{s.title}{items.length ? <span className="ml-1.5 font-normal text-fg-subtle">{items.length}</span> : null}</span>
        <ChevronDown className={cn("size-3.5 shrink-0 text-fg-subtle transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div id={id} className="border-t border-border px-3 py-2">
          {s.body && <p className="whitespace-pre-line text-[13px] text-fg-muted">{s.body}</p>}
          {items.length > 0 && (
            <ul className="space-y-1">
              {items.map((i, k) => {
                const href = hrefFor(i);
                const inner = (
                  <>
                    {i.status && <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", STATUS_STYLE[i.status].dot)} aria-label={STATUS_STYLE[i.status].label} role="img" />}
                    <span className="min-w-0 flex-1"><span className="block truncate text-[13px] text-fg">{i.label}</span>{i.detail && <span className="block truncate text-[11.5px] text-fg-subtle">{i.detail}</span>}</span>
                  </>
                );
                return (
                  <li key={k}>
                    {href ? <Link href={href} className="flex items-start gap-2 rounded-md px-1.5 py-1 hover:bg-bg-subtle">{inner}</Link> : <div className="flex items-start gap-2 px-1.5 py-1">{inner}</div>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function AnswerView({ answer, provider, onAsk }: { answer: Answer; provider?: string | null; onAsk?: (q: string) => void }) {
  const [showAllCites, setShowAllCites] = React.useState(false);
  // Several claims can cite the same passage (e.g. one row naming 12 websites); show each passage once.
  const unique = React.useMemo(() => {
    const seen = new Set<string>();
    return answer.citations.filter((c) => { const k = `${c.documentId}|${c.locatorLabel}|${c.snippet}`; if (seen.has(k)) return false; seen.add(k); return true; });
  }, [answer.citations]);
  const cites = showAllCites ? unique : unique.slice(0, 5);
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22 }} className="space-y-3" data-testid="assistant-answer">
      <p className="text-[13.5px] leading-relaxed text-fg">{answer.summary}</p>
      {answer.metrics.length > 0 && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="assistant-metrics">
          {answer.metrics.map((m, i) => <MetricChip key={i} m={m} />)}
        </div>
      )}
      {answer.sections.length > 0 && <div className="space-y-1.5">{answer.sections.map((s, i) => <Section key={i} s={s} defaultOpen={i === 0} />)}</div>}
      {(answer.known.length > 0 || answer.unknown.length > 0) && (
        <div className="grid gap-2 sm:grid-cols-2">
          {answer.known.length > 0 && (
            <div className="rounded-lg bg-bg-subtle px-3 py-2">
              <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-fg-muted"><CheckCircle2 className="size-3 text-ok" aria-hidden />Known</p>
              <ul className="space-y-0.5 text-[12px] text-fg-muted">{answer.known.map((k, i) => <li key={i}>{k}</li>)}</ul>
            </div>
          )}
          {answer.unknown.length > 0 && (
            <div className="rounded-lg bg-bg-subtle px-3 py-2">
              <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-fg-muted"><HelpCircle className="size-3 text-medium" aria-hidden />Unknown / unverified</p>
              <ul className="space-y-0.5 text-[12px] text-fg-muted">{answer.unknown.map((k, i) => <li key={i}>{k}</li>)}</ul>
            </div>
          )}
        </div>
      )}
      <div>
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">Source references</p>
        {unique.length === 0 ? (
          <p className="flex items-center gap-1.5 text-[12px] text-fg-subtle"><Info className="size-3.5" aria-hidden />No document segment supports this answer — treat it as unverified.</p>
        ) : (
          <ol className="space-y-1.5" data-testid="assistant-citations">
            {cites.map((c, i) => (
              <li key={i} className="rounded-lg border border-border px-2.5 py-2">
                <div className="flex items-start gap-2">
                  <FileText className="mt-0.5 size-3.5 shrink-0 text-fg-subtle" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <Link href={`/estate/evidence?document=${c.documentId}`} className="text-[12.5px] font-medium text-fg hover:text-accent hover:underline">{c.fileName}</Link>
                    <span className="text-[12px] text-fg-subtle"> — {c.locatorLabel}</span>
                    <blockquote className="mt-0.5 line-clamp-3 border-l-2 border-border pl-2 text-[12px] text-fg-muted">{c.snippet}</blockquote>
                    {(c.entityId || c.findingId) && (
                      <Link href={c.findingId ? `/security/findings?finding=${c.findingId}` : `/estate/inventory?entity=${c.entityId}`} className="mt-0.5 inline-flex items-center gap-1 text-[11.5px] text-accent hover:underline">
                        Open {c.findingId ? "finding" : "entity"}<ExternalLink className="size-3" aria-hidden />
                      </Link>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
        {unique.length > 5 && (
          <button type="button" onClick={() => setShowAllCites((s) => !s)} className="mt-1.5 cursor-pointer text-[12px] text-accent hover:underline">
            {showAllCites ? "Show fewer" : `Show all ${unique.length} references`}
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-subtle">
        <span className="inline-flex items-center gap-1.5">Confidence
          <span className="inline-block h-1 w-14 overflow-hidden rounded-full bg-border" role="img" aria-label={`${Math.round(answer.confidence * 100)} percent`}><span className="block h-full rounded-full bg-accent" style={{ width: `${answer.confidence * 100}%` }} /></span>
          {Math.round(answer.confidence * 100)}%</span>
        {provider && <span>Answered by {provider === "mock" ? "local engine" : provider}</span>}
      </div>
      {onAsk && answer.suggestions && answer.suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {answer.suggestions.map((s) => (
            <button key={s} type="button" onClick={() => onAsk(s)} className="cursor-pointer rounded-full border border-border px-2.5 py-1 text-[12px] text-fg-muted hover:border-accent/40 hover:text-accent">{s}</button>
          ))}
        </div>
      )}
    </motion.div>
  );
}
