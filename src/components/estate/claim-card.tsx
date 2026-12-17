"use client";
import * as React from "react";
import Link from "next/link";
import { FileText, Quote } from "lucide-react";
import { CAPABILITIES } from "@/lib/domain";
import { cn, describeLocator, titleCase } from "@/lib/utils";
import { StatusBadge } from "@/components/ui/badge";
import { ConfidenceMeter, fmtValue } from "./entity-meta";

export interface Claim {
  id: string; capability: string; predicate: string; value: unknown; confidence: number; status: string;
  subjectType?: string; subjectKey?: string; objectType?: string | null; objectKey?: string | null;
  documentId: string; documentName: string; relPath?: string; versionNo?: number | null; locator: unknown; segmentText?: string | null;
}

export const capabilityName = (id: string) => CAPABILITIES.find((c) => c.id === id)?.name ?? titleCase(id);

export function predicateLabel(c: Pick<Claim, "predicate" | "objectType" | "objectKey">) {
  if (c.predicate === "exists") return "Exists";
  if (c.predicate.startsWith("rel:")) return `${titleCase(c.predicate.slice(4))} → ${c.objectKey ?? ""}`;
  return titleCase(c.predicate);
}

/** One source claim with its document, locator, segment text, capability and confidence (provenance). */
export function ClaimCard({ claim, showSubject, className, highlight, children }: { claim: Claim; showSubject?: boolean; className?: string; highlight?: boolean; children?: React.ReactNode }) {
  const isRel = claim.predicate.startsWith("rel:");
  return (
    <div data-testid="claim-card" className={cn("rounded-lg border border-border bg-panel p-3 text-sm", highlight && "border-accent/40 ring-2 ring-accent/15", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          {showSubject && claim.subjectKey && <p className="truncate text-[11px] text-fg-subtle">{titleCase(claim.subjectType ?? "")} · {claim.subjectKey}</p>}
          <p className="font-medium">
            {predicateLabel(claim)}
            {!isRel && claim.predicate !== "exists" && <><span className="text-fg-subtle"> = </span><span className="break-all font-semibold">{fmtValue(claim.value)}</span></>}
          </p>
        </div>
        <div className="flex items-center gap-2"><ConfidenceMeter value={claim.confidence} /><StatusBadge status={claim.status} /></div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
        <Link href={`/estate/evidence?document=${claim.documentId}`} className="inline-flex min-w-0 items-center gap-1 font-medium text-accent hover:underline">
          <FileText className="size-3.5 shrink-0" /><span className="truncate">{claim.documentName}</span>
        </Link>
        {describeLocator(claim.locator) && <span className="rounded bg-bg-subtle px-1.5 py-0.5 font-mono text-[11px]">{describeLocator(claim.locator)}</span>}
        {claim.versionNo != null && <span>v{claim.versionNo}</span>}
        <span>· {capabilityName(claim.capability)}</span>
      </div>
      {claim.segmentText && (
        <blockquote className="mt-2 flex gap-2 rounded-md border-l-2 border-accent/40 bg-bg-subtle/70 px-2.5 py-1.5 text-xs text-fg-muted">
          <Quote className="mt-0.5 size-3 shrink-0 text-fg-subtle" aria-hidden />
          <span className="line-clamp-3 whitespace-pre-wrap break-words">{claim.segmentText}</span>
        </blockquote>
      )}
      {children}
    </div>
  );
}
