"use client";
import * as React from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Loader2, RotateCcw } from "lucide-react";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/estate/page-skeleton";
import { api, useApi } from "@/lib/use-api";
import { cn, fmtDate, fmtRelative, titleCase } from "@/lib/utils";
import { Feedback, useRole } from "./common";

interface Job { id: string; kind: string; status: string; attempts: number; max_attempts: number; last_error: string | null; locked_by: string | null; locked_until: string | null; run_after: string; created_at: string; updated_at: string; run_id: string | null }
interface Run { id: string; status: string; current_stage: string | null; mode: string; error: string | null; created_at: string; started_at: string | null; finished_at: string | null; root: string; stages: { stage: string; status: string; message: string | null }[] }
interface JobsData { counts: Record<string, number>; jobs: Job[]; runs: Run[] }

const STAGE_DOT: Record<string, string> = { completed: "bg-ok", running: "bg-accent animate-pulse", failed: "bg-critical", skipped: "bg-fg-subtle", pending: "bg-border-strong", queued: "bg-border-strong", cancelled: "bg-fg-subtle" };

function duration(a: string | null, b: string | null) {
  if (!a) return "—";
  const ms = (b ? new Date(b) : new Date()).getTime() - new Date(a).getTime();
  return ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

export function JobsView() {
  const { isAdmin } = useRole();
  const { data, error, loading, reload } = useApi<JobsData>("/api/jobs", { refreshMs: 5000 });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<{ error?: string; success?: string }>({});

  const retry = React.useCallback(async (j: Job) => {
    setBusy(j.id); setMsg({});
    try { await api(`/api/jobs/${j.id}/retry`, { method: "POST" }); setMsg({ success: `${titleCase(j.kind)} job re-queued.` }); reload(); }
    catch (e) { setMsg({ error: (e as Error).message }); }
    finally { setBusy(null); }
  }, [reload]);

  const columns = React.useMemo<ColumnDef<Job, any>[]>(() => [
    { id: "kind", accessorKey: "kind", header: "Job", cell: ({ row }) => <span className="font-medium">{titleCase(row.original.kind)}</span> },
    { id: "status", accessorKey: "status", header: "Status", cell: ({ row }) => <StatusBadge status={row.original.status} /> },
    { id: "attempts", accessorFn: (r) => r.attempts, header: "Attempts", cell: ({ row }) => <span className="tabular-nums">{row.original.attempts}/{row.original.max_attempts}</span> },
    { id: "worker", accessorFn: (r) => r.locked_by ?? "", header: "Worker", cell: ({ row }) => row.original.locked_by ? <span className="font-mono text-xs">{row.original.locked_by}</span> : <span className="text-fg-subtle">—</span> },
    { id: "updated", accessorKey: "updated_at", header: "Updated", cell: ({ row }) => <span className="whitespace-nowrap" title={fmtDate(row.original.updated_at, true)}>{fmtRelative(row.original.updated_at)}</span> },
    { id: "error", accessorFn: (r) => r.last_error ?? "", header: "Last error", cell: ({ row }) => row.original.last_error ? <span className="line-clamp-2 max-w-md text-xs text-critical" title={row.original.last_error}>{row.original.last_error}</span> : <span className="text-fg-subtle">—</span> },
    { id: "actions", header: "", enableSorting: false, cell: ({ row }) => isAdmin && ["failed", "cancelled"].includes(row.original.status) ? (
      <Button size="sm" variant="secondary" disabled={busy === row.original.id} onClick={(e) => { e.stopPropagation(); retry(row.original); }} data-testid={`retry-${row.original.id}`}>{busy === row.original.id ? <Loader2 className="animate-spin" /> : <RotateCcw />}Retry</Button>
    ) : null },
  ], [isAdmin, busy, retry]);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;
  const c = (k: string) => data.counts[k] ?? 0;
  return (
    <div data-testid="settings-jobs">
      <PageHeader eyebrow="Settings" title="Jobs" description="Background job queue processed by the worker (npm run worker), and recent Build Intelligence pipeline runs. Refreshes every 5 seconds." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Queued" value={c("queued")} />
        <StatTile label="Running" value={c("running")} />
        <StatTile label="Completed" value={c("completed")} tone="ok" />
        <StatTile label="Failed" value={c("failed")} tone={c("failed") ? "critical" : "ok"} hint={c("failed") && isAdmin ? "Retry from the table below" : undefined} />
      </div>
      <div className="mt-3"><Feedback error={msg.error} success={msg.success} /></div>
      <Card className="mt-5">
        <CardHeader title="Pipeline runs" description="Most recent 20 runs" action={<Button asChild size="sm" variant="ghost"><Link href="/overview/build">Build Intelligence</Link></Button>} />
        <CardBody>
          {data.runs.length === 0 ? <p className="text-[13px] text-fg-muted">No pipeline runs yet. Start one from Overview → Build Intelligence.</p> : (
            <ul className="divide-y divide-border" data-testid="pipeline-runs">
              {data.runs.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5 text-[13px]">
                  <Link href={`/overview/build?run=${r.id}`} className="min-w-40 font-medium text-accent hover:underline">{r.root}</Link>
                  <StatusBadge status={r.status} />
                  <span className="text-xs text-fg-muted">{titleCase(r.mode)} · {fmtRelative(r.created_at)} · {duration(r.started_at, r.finished_at)}</span>
                  <span className="flex items-center gap-1" aria-label={`Stages: ${r.stages.map((s) => `${s.stage} ${s.status}`).join(", ")}`}>
                    {r.stages.map((s) => <span key={s.stage} title={`${titleCase(s.stage)}: ${s.status}${s.message ? ` — ${s.message}` : ""}`} className={cn("size-2.5 rounded-full", STAGE_DOT[s.status] ?? "bg-border-strong")} />)}
                  </span>
                  {r.error && <span className="w-full truncate text-xs text-critical" title={r.error}>{r.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
      <section className="mt-5 space-y-2" aria-labelledby="jobs-title">
        <h2 id="jobs-title" className="text-sm font-semibold">Recent jobs</h2>
        <DataTable testId="jobs-table" data={data.jobs} columns={columns} getRowId={(r) => r.id} pageSize={25} facets={[{ columnId: "status", label: "Status" }, { columnId: "kind", label: "Job" }]}
          emptyTitle="No jobs" emptyDescription="Jobs appear when intelligence builds, analyses or exports are queued." />
      </section>
    </div>
  );
}
