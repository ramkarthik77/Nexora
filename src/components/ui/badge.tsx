import * as React from "react";
import { cn, titleCase } from "@/lib/utils";

const tones = {
  neutral: "bg-bg-subtle text-fg-muted border-border",
  accent: "bg-accent-soft text-accent border-accent/20",
  critical: "bg-critical/10 text-critical border-critical/25",
  high: "bg-high/10 text-high border-high/25",
  medium: "bg-medium/10 text-medium border-medium/25",
  low: "bg-low/10 text-low border-low/25",
  info: "bg-info/10 text-info border-info/25",
  ok: "bg-ok/10 text-ok border-ok/25",
} as const;
export type Tone = keyof typeof tones;

export function Badge({ tone = "neutral", className, children, dot }: { tone?: Tone; className?: string; children: React.ReactNode; dot?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap", tones[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

const severityTone: Record<string, Tone> = { critical: "critical", high: "high", medium: "medium", low: "low", info: "info" };
export function SeverityBadge({ severity }: { severity: string }) {
  return <Badge tone={severityTone[severity] ?? "neutral"} dot>{titleCase(severity)}</Badge>;
}

const stateTone: Record<string, Tone> = {
  confirmed: "ok", verified: "ok", pass: "ok", completed: "ok", resolved: "ok", validated: "ok", closed: "ok", enforced: "ok", compliant: "ok", approved: "ok", parsed: "ok", applied: "ok",
  inferred: "accent", proposed: "accent", running: "accent", reviewed: "accent", in_progress: "accent", planned: "accent", queued: "accent", remediated: "accent",
  conflicting: "high", fail: "critical", failed: "critical", violation: "critical", expired: "critical", open: "medium", partial: "medium", discovered: "medium", monitoring_only: "medium", manual_review: "medium", cancelling: "medium",
  stale: "neutral", unknown: "neutral", not_assessed: "neutral", unable_to_verify: "high", not_applicable: "neutral", cancelled: "neutral", duplicate: "neutral", unsupported: "neutral", encrypted: "high", unreadable: "high", false_positive: "neutral", accepted_risk: "info", rejected: "neutral", missing: "high",
};
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={stateTone[status] ?? "neutral"}>{label ?? titleCase(status)}</Badge>;
}
