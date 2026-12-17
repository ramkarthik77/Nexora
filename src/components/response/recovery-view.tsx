"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "motion/react";
import type { ColumnDef } from "@tanstack/react-table";
import { CheckCircle2, CircleAlert, LifeBuoy, MinusCircle, Siren } from "lucide-react";
import { useApi } from "@/lib/use-api";
import { cn, titleCase } from "@/lib/utils";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/drawer";
import { Badge, SeverityBadge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { useQueryParam } from "@/components/estate/use-query-param";
import { SourceRefCard, type SourceRef } from "@/components/security/common";

interface Factor { id: string; label: string; points: number; max: number; status: "met" | "partial" | "missing"; detail: string; entityId?: string | null; evidence?: SourceRef | null }
interface App {
  id: string; name: string; key: string; score: number; grade: "ready" | "at_risk" | "not_ready"; plan: { id: string; name: string } | null; rto: string | null; rpo: string | null;
  lastRestoreTest: string | null; restoreAgeDays: number | null; restoreFreshness: string; runbooks: { id: string; name: string }[]; monitors: { id: string; name: string; stage: string | null }[];
  backups: { id: string; name: string }[]; factors: Factor[]; gaps: { type: string; description: string; severity: string }[];
}
interface Data { applications: App[]; summary: { total: number; average: number | null; ready: number; atRisk: number; notReady: number; withoutPlan: number; staleRestore: number }; weights: Record<string, number> }

const GRADE: Record<App["grade"], { label: string; tone: Tone; color: string }> = {
  ready: { label: "Ready", tone: "ok", color: "ok" }, at_risk: { label: "At risk", tone: "medium", color: "medium" }, not_ready: { label: "Not ready", tone: "critical", color: "critical" },
};
const FRESH: Record<string, Tone> = { fresh: "ok", aging: "medium", stale: "critical", unknown: "neutral" };

function ScoreBar({ a }: { a: App }) {
  return (
    <div className="flex min-w-[140px] items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-bg-subtle" role="meter" aria-valuenow={a.score} aria-valuemin={0} aria-valuemax={100} aria-label={`Readiness ${a.score} of 100`}>
        <div className="h-full rounded-full" style={{ width: `${a.score}%`, background: `hsl(var(--${GRADE[a.grade].color}))` }} />
      </div>
      <span className="w-8 text-right text-sm font-semibold tabular-nums">{a.score}</span>
    </div>
  );
}

export function RecoveryView() {
  const { data, error, loading, reload } = useApi<Data>("/api/recovery");
  const [appId, setAppId] = useQueryParam("app");
  const apps = data?.applications ?? [];
  const selected = apps.find((a) => a.id === appId) ?? null;
  const columns = React.useMemo<ColumnDef<App, any>[]>(() => [
    { accessorKey: "name", header: "Application", cell: ({ getValue }) => <span className="font-medium">{getValue()}</span> },
    { accessorKey: "score", header: "Readiness", cell: ({ row }) => <ScoreBar a={row.original} /> },
    { id: "grade", accessorFn: (a) => GRADE[a.grade].label, header: "Grade", filterFn: "equals", cell: ({ row }) => <Badge tone={GRADE[row.original.grade].tone}>{GRADE[row.original.grade].label}</Badge> },
    { id: "plan", accessorFn: (a) => (a.plan ? "Yes" : "No"), header: "Recovery plan", filterFn: "equals", cell: ({ row }) => row.original.plan ? <span className="inline-flex items-center gap-1 text-sm"><CheckCircle2 className="size-3.5 text-ok" />{row.original.plan.name}</span> : <Badge tone="critical">Missing</Badge> },
    { id: "rto", accessorFn: (a) => `${a.rto ?? "—"} / ${a.rpo ?? "—"}`, header: "RTO / RPO" },
    { id: "restore", accessorFn: (a) => a.restoreAgeDays ?? 99999, header: "Last restore test", cell: ({ row }) => row.original.lastRestoreTest ? <Badge tone={FRESH[row.original.restoreFreshness]}>{row.original.lastRestoreTest} · {row.original.restoreAgeDays}d</Badge> : <Badge>Unknown</Badge> },
    { id: "runbooks", accessorFn: (a) => a.runbooks.length, header: "Runbooks" },
    { id: "monitors", accessorFn: (a) => a.monitors.length, header: "Monitors" },
  ], []);
  return (
    <>
      <PageHeader eyebrow="Response" title="Recovery readiness" description="Per application: recovery plan, RTO/RPO, restore-test freshness, runbook coverage, monitoring and alert delivery evidence, and backups — scored with an explanation." />
      {error ? <ErrorState message={error} onRetry={reload} /> : loading && !data ? <Skeleton className="h-96" /> : !apps.length ? (
        <EmptyState icon={LifeBuoy} title="No applications to assess" description="Recovery readiness is computed per application once applications, recovery plans and runbooks are discovered from evidence." action={<Button asChild size="sm" variant="primary"><Link href="/overview/build">Build Estate Intelligence</Link></Button>} />
      ) : data && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatTile label="Average readiness" value={data.summary.average ?? "—"} hint="out of 100" />
            <StatTile label="Ready" value={data.summary.ready} tone="ok" hint="score ≥ 75" />
            <StatTile label="At risk" value={data.summary.atRisk} tone={data.summary.atRisk ? "medium" : undefined} hint="45–74" />
            <StatTile label="Not ready" value={data.summary.notReady} tone={data.summary.notReady ? "critical" : undefined} hint="below 45" />
            <StatTile label="No recovery plan" value={data.summary.withoutPlan} tone={data.summary.withoutPlan ? "critical" : "ok"} hint={`${data.summary.staleRestore} with stale or unknown restore test`} />
          </div>
          <DataTable testId="recovery-table" data={apps} columns={columns} getRowId={(a) => a.id} onRowClick={(a) => setAppId(a.id)} searchPlaceholder="Search applications…"
            facets={[{ columnId: "grade", label: "Grades" }, { columnId: "plan", label: "Plan states" }]} initialSorting={[{ id: "score", desc: false }]} />
          <p className="mt-3 text-xs text-fg-muted">Scoring weights: {Object.entries(data.weights).map(([k, v]) => `${titleCase(k)} ${v}`).join(" · ")}. Restore tests older than 6 months earn half, older than 12 months a quarter.</p>
        </>
      )}
      <Drawer open={!!selected} onOpenChange={(o) => !o && setAppId(null)} title={selected?.name ?? "Application"} description={selected ? `Recovery readiness ${selected.score}/100 · ${GRADE[selected.grade].label}` : undefined} width="max-w-xl"
        footer={selected ? <div className="flex flex-wrap gap-2"><Button asChild size="sm" variant="primary"><Link href={`/response/investigations?target=${selected.id}`}><Siren />Investigate outage</Link></Button><Button asChild size="sm"><Link href={`/estate/inventory?entity=${selected.id}`}>Entity details</Link></Button></div> : undefined}>
        {selected && (
          <motion.div key={selected.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="space-y-4" data-testid="recovery-drawer">
            <ScoreBar a={selected} />
            <ol className="space-y-2">
              {selected.factors.map((f) => {
                const Icon = f.status === "met" ? CheckCircle2 : f.status === "partial" ? CircleAlert : MinusCircle;
                return (
                  <li key={f.id} className="rounded-lg border border-border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex items-center gap-2 text-sm font-medium"><Icon className={cn("size-4", f.status === "met" ? "text-ok" : f.status === "partial" ? "text-medium" : "text-critical")} aria-hidden />{f.label}<span className="sr-only">: {f.status}</span></p>
                      <span className="text-xs tabular-nums text-fg-muted">{f.points}/{f.max}</span>
                    </div>
                    <p className="mt-1 text-sm text-fg-muted">{f.detail}</p>
                    {f.entityId && <Link href={`/estate/inventory?entity=${f.entityId}`} className="mt-1 inline-block text-xs text-accent hover:underline">Open record</Link>}
                    {f.evidence && <SourceRefCard r={f.evidence} className="mt-2" />}
                  </li>
                );
              })}
            </ol>
            {selected.gaps.length > 0 && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Open evidence gaps</h3>
                <ul className="space-y-1.5">{selected.gaps.map((g, i) => <li key={i} className="flex items-center gap-2 text-sm"><SeverityBadge severity={g.severity} />{g.description}</li>)}</ul>
              </section>
            )}
          </motion.div>
        )}
      </Drawer>
    </>
  );
}
