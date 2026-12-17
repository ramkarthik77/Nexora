"use client";
import * as React from "react";
import Link from "next/link";
import { Bot, ClipboardList, FileText, Quote, ScanSearch, ShieldCheck, Clock, AlertTriangle, CheckCircle2, MinusCircle, HelpCircle, XCircle, CircleDashed, Eye, type LucideIcon } from "lucide-react";
import { OUTCOME_LABELS, type ControlOutcome } from "@/lib/domain";
import { SOURCE_KIND_LABELS } from "@/lib/security-domains";
import { cn, fmtDate, titleCase } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";
import { capabilityName } from "@/components/estate/claim-card";

/** Finding provenance kind. Each kind has its own icon + label so it is never conveyed by colour alone (spec §12). */
const SOURCE_ICON: Record<string, { icon: LucideIcon; cls: string }> = {
  document_reported: { icon: FileText, cls: "border-border bg-bg-subtle text-fg-muted" },
  scanner: { icon: ScanSearch, cls: "border-low/30 bg-low/10 text-low" },
  verified: { icon: ShieldCheck, cls: "border-ok/30 bg-ok/10 text-ok" },
  ai_suggested: { icon: Bot, cls: "border-dashed border-accent/50 bg-accent-soft text-accent" },
};
export function SourceKindBadge({ kind, className }: { kind: string; className?: string }) {
  const s = SOURCE_ICON[kind] ?? SOURCE_ICON.document_reported;
  const meta = SOURCE_KIND_LABELS[kind] ?? { label: titleCase(kind), description: "" };
  const Icon = s.icon;
  return (
    <span title={meta.description} data-source-kind={kind} className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap", s.cls, className)}>
      <Icon className="size-3" aria-hidden />{meta.label}
    </span>
  );
}

const SLA: Record<string, { tone: Tone; label: string; icon: LucideIcon }> = {
  overdue: { tone: "critical", label: "Overdue", icon: AlertTriangle },
  at_risk: { tone: "medium", label: "At risk", icon: Clock },
  on_track: { tone: "ok", label: "On track", icon: CheckCircle2 },
  no_sla: { tone: "neutral", label: "No SLA", icon: HelpCircle },
  not_applicable: { tone: "neutral", label: "—", icon: MinusCircle },
};
export function SlaBadge({ state, due }: { state: string; due?: string | null }) {
  const s = SLA[state] ?? SLA.no_sla;
  if (state === "not_applicable") return <span className="text-xs text-fg-subtle">—</span>;
  const Icon = s.icon;
  return <span title={due ? `Due ${fmtDate(due)}` : undefined}><Badge tone={s.tone}><Icon className="size-3" aria-hidden />{s.label}{due && state !== "no_sla" ? ` · ${fmtDate(due)}` : ""}</Badge></span>;
}

/** Outcome colours: status palette with an icon per outcome (never colour alone). */
export const OUTCOME_META: Record<ControlOutcome, { tone: Tone; icon: LucideIcon; color: string }> = {
  pass: { tone: "ok", icon: CheckCircle2, color: "ok" },
  fail: { tone: "critical", icon: XCircle, color: "critical" },
  partial: { tone: "medium", icon: AlertTriangle, color: "medium" },
  unable_to_verify: { tone: "high", icon: HelpCircle, color: "high" },
  manual_review: { tone: "accent", icon: Eye, color: "accent" },
  not_applicable: { tone: "neutral", icon: MinusCircle, color: "fg-subtle" },
  not_assessed: { tone: "neutral", icon: CircleDashed, color: "border-strong" },
};
export function OutcomeBadge({ outcome, suggested, className }: { outcome: string; suggested?: boolean; className?: string }) {
  const m = OUTCOME_META[outcome as ControlOutcome] ?? OUTCOME_META.not_assessed;
  const Icon = m.icon;
  return (
    <Badge tone={m.tone} className={cn(suggested && "border-dashed", className)}>
      <Icon className="size-3" aria-hidden />{suggested && <span className="sr-only">Suggested: </span>}{OUTCOME_LABELS[outcome as ControlOutcome] ?? titleCase(outcome)}
    </Badge>
  );
}

export interface SourceRef { claimId: string; documentId: string; fileName: string; relPath?: string; locator: unknown; locatorText: string; snippet: string | null; predicate?: string; value?: unknown; status?: string; confidence?: number; capability?: string }

/** A citable source: document, locator and the cited text. */
export function SourceRefCard({ r, className, children }: { r: SourceRef; className?: string; children?: React.ReactNode }) {
  return (
    <div className={cn("rounded-lg border border-border bg-panel p-3 text-sm", className)} data-testid="source-ref">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
        <Link href={`/estate/evidence?document=${r.documentId}`} className="inline-flex min-w-0 items-center gap-1 font-medium text-accent hover:underline">
          <FileText className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{r.fileName}</span>
        </Link>
        {r.locatorText && <span className="rounded bg-bg-subtle px-1.5 py-0.5 font-mono text-[11px]">{r.locatorText}</span>}
        {r.capability && <span>· {capabilityName(r.capability)}</span>}
      </div>
      {r.snippet && (
        <blockquote className="mt-2 flex gap-2 rounded-md border-l-2 border-accent/40 bg-bg-subtle/70 px-2.5 py-1.5 text-xs text-fg-muted">
          <Quote className="mt-0.5 size-3 shrink-0 text-fg-subtle" aria-hidden />
          <span className="line-clamp-4 whitespace-pre-wrap break-words">{r.snippet}</span>
        </blockquote>
      )}
      {children}
    </div>
  );
}

export function SectionTitle({ icon: Icon, title, description, action, className }: { icon?: LucideIcon; title: string; description?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("mb-3 flex flex-wrap items-end justify-between gap-2", className)}>
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-sm font-semibold">{Icon && <Icon className="size-4 text-fg-muted" aria-hidden />}{title}</h2>
        {description && <p className="mt-0.5 text-xs text-fg-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}

/** Small labelled key/value row used inside drawers. */
export function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-fg-subtle">{label}</dt>
      <dd className="mt-0.5 text-sm text-fg">{children}</dd>
    </div>
  );
}

/** Thin segmented bar (status distribution) with an accessible text alternative. */
export function SegmentBar({ segments, className, label }: { segments: { key: string; value: number; color: string; label: string }[]; className?: string; label: string }) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  return (
    <div className={cn("flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-bg-subtle", className)} role="img" aria-label={`${label}: ${segments.filter((s) => s.value).map((s) => `${s.label} ${s.value}`).join(", ") || "none"}`}>
      {total > 0 && segments.filter((s) => s.value > 0).map((s) => (
        <span key={s.key} title={`${s.label}: ${s.value}`} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(s.value / total) * 100}%`, background: `hsl(var(--${s.color}))` }} />
      ))}
    </div>
  );
}

export const SEVERITY_COLORS: Record<string, string> = { critical: "critical", high: "high", medium: "medium", low: "low", info: "info" };

export function UserStamp({ name, at }: { name?: string | null; at: string }) {
  return <span className="text-[11px] text-fg-subtle">{name ?? "System"} · {fmtDate(at, true)}</span>;
}

export const ClipboardIcon = ClipboardList;
