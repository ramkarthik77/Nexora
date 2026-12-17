"use client";
import * as React from "react";
import {
  AppWindow, BadgeCheck, Box, Boxes, Building2, Cloud, Cpu, Database, FileKey2, Fingerprint, Flame, GitBranch, Globe, HardDrive, HelpCircle,
  KeyRound, Layers, LifeBuoy, Link2, Network, Package, Plug, Router, Server, ShieldAlert, ShieldCheck, Siren, Tag, User, Users, Waypoints, Workflow,
  AlertTriangle, Clock, type LucideIcon,
} from "lucide-react";
import { ENTITY_TYPE_LABELS, type EntityType } from "@/lib/domain";
import { cn, titleCase } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";

export const ENTITY_ICONS: Record<string, LucideIcon> = {
  application: AppWindow, baid: Tag, business_owner: User, team: Users,
  domain: Globe, website: Globe, brand: BadgeCheck, region: Building2,
  platform: Layers, environment: Boxes, aem_tier: Server,
  hosting: Cloud, dispatcher: Router, cdn: Network, waf: Flame, dns_zone: Waypoints, load_balancer: Workflow,
  repository: GitBranch, component: Box, library: Package,
  integration: Plug, api: Link2, external_service: Plug,
  certificate: FileKey2, vulnerability: ShieldAlert,
  role: KeyRound, privileged_account: Fingerprint, service_identity: Cpu,
  monitor: Siren, alert: Siren, runbook: LifeBuoy, recovery_plan: LifeBuoy, backup: HardDrive,
  control: ShieldCheck, owner: User, person: User,
};

export const typeLabel = (t: string) => ENTITY_TYPE_LABELS[t as EntityType] ?? titleCase(t);

export function EntityIcon({ type, className }: { type: string; className?: string }) {
  const I = ENTITY_ICONS[type] ?? Database;
  return <I className={cn("size-4 shrink-0", className)} aria-hidden />;
}

/** Entity label with type icon, e.g. in lists and tables. */
export function EntityChip({ type, name, className }: { type: string; name: string; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      <span className="grid size-6 shrink-0 place-items-center rounded-md border border-border bg-bg-subtle text-fg-muted"><EntityIcon type={type} className="size-3.5" /></span>
      <span className="truncate">{name}</span>
    </span>
  );
}

const VERIFICATION: Record<string, { tone: Tone; label: string; hint: string }> = {
  confirmed: { tone: "ok", label: "Confirmed", hint: "Verified by a reviewer or corroborated by independent sources." },
  proposed: { tone: "accent", label: "Proposed", hint: "Extracted from evidence; awaiting human review." },
  conflicting: { tone: "high", label: "Conflicting", hint: "Sources disagree; both claims are preserved until resolved." },
  stale: { tone: "neutral", label: "Stale", hint: "No longer observed in the most recent evidence." },
};
export function VerificationBadge({ status }: { status: string }) {
  const v = VERIFICATION[status] ?? { tone: "neutral" as Tone, label: titleCase(status), hint: "" };
  return <span title={v.hint}><Badge tone={v.tone} dot>{v.label}</Badge></span>;
}

/** Relationship state with a line sample so the state is never conveyed by colour alone (matches the graph legend). */
export const REL_STATES: Record<string, { label: string; cls: string; dash: string; icon: LucideIcon; hint: string }> = {
  confirmed: { label: "Confirmed", cls: "text-ok border-ok/30 bg-ok/10", dash: "", icon: BadgeCheck, hint: "Confirmed by a reviewer or multiple consistent sources." },
  inferred: { label: "Inferred", cls: "text-accent border-accent/30 bg-accent-soft", dash: "4 3", icon: Link2, hint: "Derived from evidence; not yet confirmed." },
  conflicting: { label: "Conflicting", cls: "text-high border-high/35 bg-high/10", dash: "", icon: AlertTriangle, hint: "Sources disagree about this relationship." },
  stale: { label: "Stale", cls: "text-fg-subtle border-border bg-bg-subtle opacity-75", dash: "", icon: Clock, hint: "Not present in the latest evidence." },
  unknown: { label: "Unknown", cls: "text-fg-muted border-dashed border-border-strong bg-transparent", dash: "1 3", icon: HelpCircle, hint: "Mentioned but not established; never treated as confirmed." },
};
export function RelStateBadge({ state, className }: { state: string; className?: string }) {
  const s = REL_STATES[state] ?? REL_STATES.unknown;
  return (
    <span title={s.hint} data-state={state} className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap", s.cls, className)}>
      <svg width="14" height="6" aria-hidden className="shrink-0"><line x1="1" y1="3" x2="13" y2="3" stroke="currentColor" strokeWidth={state === "conflicting" ? 2.5 : 1.75} strokeDasharray={s.dash} strokeLinecap="round" /></svg>
      {s.label}
    </span>
  );
}

export function ConfidenceMeter({ value }: { value: number }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] tabular-nums text-fg-muted" title={`Confidence ${pct}%`}>
      <span className="h-1 w-10 overflow-hidden rounded-full bg-border" aria-hidden><span className="block h-full rounded-full bg-accent" style={{ width: `${pct}%` }} /></span>
      {pct}%
    </span>
  );
}

export function fmtValue(v: unknown): string {
  if (v == null) return "—";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(fmtValue).join(", ");
  if (typeof v === "object" && "value" in (v as any) && Object.keys(v as any).length <= 2) return fmtValue((v as any).value);
  return JSON.stringify(v);
}

export const relLabel = (t: string) => titleCase(t).replace(/\bBy\b/, "by").replace(/\bTo\b/, "to").replace(/\bOn\b/, "on");
