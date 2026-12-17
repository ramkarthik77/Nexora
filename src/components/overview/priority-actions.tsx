"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { CheckCircle2 } from "lucide-react";
import { useApi } from "@/lib/use-api";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { KIND_META, PriorityRow, type PriorityItem } from "./priority-row";

/** Ranked, actionable list derived from the database (findings vs SLA, certificates, conflicts, gaps, recovery, review). */
export function PriorityActionsView() {
  const { data, error, loading, reload } = useApi<{ items: PriorityItem[]; counts: Record<PriorityItem["kind"], number> }>("/api/priority?limit=300");
  const [kind, setKind] = React.useState<string>("");
  const [sev, setSev] = React.useState<string>("");
  const items = (data?.items ?? []).filter((i) => (!kind || i.kind === kind) && (!sev || i.severity === sev));
  const kinds = (Object.keys(KIND_META) as PriorityItem["kind"][]).filter((k) => (data?.counts[k] ?? 0) > 0);
  return (
    <>
      <PageHeader eyebrow="Overview" title="Priority actions" description="What to do next, ranked by severity, SLA pressure and impact. Every item links to the record that needs attention." />
      {error ? <ErrorState message={error} onRetry={reload} /> : loading && !data ? <div className="space-y-2">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div> : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by type">
            <Chip on={!kind} onClick={() => setKind("")}>All <span className="tabular-nums text-fg-subtle">{data?.items.length ?? 0}</span></Chip>
            {kinds.map((k) => { const M = KIND_META[k]; return <Chip key={k} on={kind === k} onClick={() => setKind(kind === k ? "" : k)} testId={`priority-filter-${k}`}><M.icon className="size-3.5" />{M.label} <span className="tabular-nums text-fg-subtle">{data!.items.filter((i) => i.kind === k).length}</span></Chip>; })}
            <span className="mx-1 h-4 w-px bg-border" aria-hidden />
            {["critical", "high", "medium", "low"].filter((s) => data?.items.some((i) => i.severity === s)).map((s) => <Chip key={s} on={sev === s} onClick={() => setSev(sev === s ? "" : s)}>{s[0].toUpperCase() + s.slice(1)}</Chip>)}
          </div>
          {items.length ? (
            <motion.ol data-testid="priority-list" className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-panel" initial="i" animate="a" transition={{ staggerChildren: 0.025 }}>
              {items.map((p, i) => <motion.li key={p.id} variants={{ i: { opacity: 0, y: 6 }, a: { opacity: 1, y: 0 } }}><PriorityRow item={p} rank={i + 1} /></motion.li>)}
            </motion.ol>
          ) : (
            <div className="rounded-xl border border-border bg-panel">
              <EmptyState icon={CheckCircle2} title={data?.items.length ? "Nothing matches these filters" : "No priority actions"} description={data?.items.length ? "Clear the filters to see every action." : "No open critical or high findings, certificate issues, conflicts, evidence gaps or pending reviews. Rebuild intelligence after adding evidence to re-check."}
                action={data?.items.length ? <Button size="sm" onClick={() => { setKind(""); setSev(""); }}>Clear filters</Button> : <Button asChild size="sm"><Link href="/overview/build">Build intelligence</Link></Button>} />
            </div>
          )}
        </>
      )}
    </>
  );
}

function Chip({ on, onClick, children, testId }: { on: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return <button onClick={onClick} aria-pressed={on} data-testid={testId} className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer", on ? "border-accent/40 bg-accent-soft text-accent" : "border-border text-fg-muted hover:text-fg")}>{children}</button>;
}
