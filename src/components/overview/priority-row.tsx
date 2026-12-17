"use client";
import * as React from "react";
import Link from "next/link";
import { ChevronRight, FileKey2, FileWarning, GitMerge, LifeBuoy, ListChecks, ShieldAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { SeverityBadge } from "@/components/ui/badge";

export interface PriorityItem {
  id: string; kind: "finding" | "certificate" | "conflict" | "gap" | "recovery" | "review"; severity: string; title: string; detail: string; reason: string;
  href: string; score: number; dueAt?: string | null; entity?: { id: string; name: string; type: string } | null; ref?: string | null;
}

export const KIND_META: Record<PriorityItem["kind"], { icon: LucideIcon; label: string }> = {
  finding: { icon: ShieldAlert, label: "Finding" }, certificate: { icon: FileKey2, label: "Certificate" }, conflict: { icon: GitMerge, label: "Conflict" },
  gap: { icon: FileWarning, label: "Evidence gap" }, recovery: { icon: LifeBuoy, label: "Recovery" }, review: { icon: ListChecks, label: "Review" },
};

export function PriorityRow({ item, compact, rank }: { item: PriorityItem; compact?: boolean; rank?: number }) {
  const m = KIND_META[item.kind];
  const urgent = /breached|Expired/.test(item.reason);
  return (
    <Link href={item.href} data-testid="priority-item" data-kind={item.kind} className={cn("group flex items-center gap-3 px-4 text-sm transition-colors hover:bg-bg-subtle", compact ? "py-2.5" : "py-3")}>
      {rank != null && <span className="w-5 shrink-0 text-right text-xs tabular-nums text-fg-subtle">{rank}</span>}
      <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg border", item.severity === "critical" ? "border-critical/25 bg-critical/10 text-critical" : item.severity === "high" ? "border-high/25 bg-high/10 text-high" : "border-border bg-bg-subtle text-fg-muted")}>
        <m.icon className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{item.title}</span>
        <span className="block truncate text-xs text-fg-muted">{m.label} · {item.detail}</span>
      </span>
      <span className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
        <SeverityBadge severity={item.severity} />
        <span className={cn("text-[11px]", urgent ? "font-medium text-critical" : "text-fg-subtle")}>{item.reason}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-fg-subtle transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}
