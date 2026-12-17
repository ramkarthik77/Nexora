"use client";
import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { AnimatePresence, motion } from "motion/react";
import { Ban, Check, CircleDashed, Loader2, SkipForward, X } from "lucide-react";
import { CAPABILITIES, PIPELINE_STAGES, STAGE_LABELS, type PipelineStage } from "@/lib/domain";
import { cn, titleCase } from "@/lib/utils";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";

export interface RunStage { stage: string; status: string; stats: Record<string, any>; message: string | null; started_at: string | null; finished_at: string | null }
export interface RunCapability { capability: string; status: string; inputs: number; outputs: Record<string, any>; message: string | null }
export interface RunDocument { id: string; rel_path: string; file_name: string; format: string; classification: string | null; processing_status: string; processing_message: string | null; duplicate_of: string | null; change: string; status: string; message: string | null; claims: number; process: boolean }
export interface RunDetail {
  run: { id: string; status: string; mode: string; current_stage: string | null; stats: Record<string, any>; error: string | null; created_at: string; started_at: string | null; finished_at: string | null; root_label: string; root_path: string; cancel_requested: boolean };
  stages: RunStage[]; capabilities: RunCapability[]; documents: RunDocument[];
}

export function elapsed(a?: string | null, b?: string | null) {
  if (!a) return "";
  return fmtMs(Math.max(0, (b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime()));
}
export function fmtMs(ms: number) {
  return ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

/** Interesting numeric stats of a stage, excluding bookkeeping keys. */
function stageStats(stats: Record<string, any>) {
  return Object.entries(stats ?? {}).filter(([k, v]) => k !== "duration_ms" && k !== "progress" && (typeof v === "number" || typeof v === "boolean")).slice(0, 8);
}

/** The 9 pipeline stages as an animated vertical stepper with per-stage messages, stats and timing. */
export function StageStepper({ stages, runStatus }: { stages: RunStage[]; runStatus: string }) {
  const [, tick] = React.useState(0);
  const live = ["running", "queued", "cancelling"].includes(runStatus);
  React.useEffect(() => { if (!live) return; const t = setInterval(() => tick((x) => x + 1), 500); return () => clearInterval(t); }, [live]);
  const map = new Map(stages.map((s) => [s.stage, s]));
  return (
    <ol className="relative" data-testid="stage-stepper" aria-label="Pipeline stages">
      {PIPELINE_STAGES.map((id: PipelineStage, i) => {
        const s = map.get(id);
        const status = s?.status ?? "pending";
        const stats = stageStats(s?.stats ?? {});
        const progress = s?.stats?.progress as Record<string, any> | undefined;
        const last = i === PIPELINE_STAGES.length - 1;
        return (
          <li key={id} className="relative flex gap-3 pb-4 last:pb-0" data-testid={`stage-${id}`} data-status={status}>
            {!last && <span className={cn("absolute left-[13px] top-7 h-[calc(100%-1.5rem)] w-px", status === "completed" ? "bg-ok/50" : "bg-border")} aria-hidden />}
            <StageIcon status={status} n={i + 1} />
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("text-sm font-medium", status === "pending" || status === "skipped" ? "text-fg-muted" : "text-fg")}>{STAGE_LABELS[id].title}</span>
                {status !== "pending" && <StatusBadge status={status} />}
                {(s?.started_at) && <span className="ml-auto text-xs tabular-nums text-fg-subtle">{status === "running" ? elapsed(s.started_at) : s?.stats?.duration_ms != null ? fmtMs(Number(s.stats.duration_ms)) : elapsed(s.started_at, s.finished_at)}</span>}
              </div>
              <p className="text-xs text-fg-subtle">{STAGE_LABELS[id].description}</p>
              <AnimatePresence initial={false}>
                {(s?.message || stats.length > 0 || (status === "running" && progress)) && (
                  <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                    {s?.message && <p className={cn("mt-1.5 text-xs", status === "failed" ? "text-critical" : "text-fg-muted")}>{s.message}</p>}
                    {status === "running" && progress && <ProgressLine progress={progress} />}
                    {stats.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {stats.map(([k, v]) => <span key={k} className="rounded-md bg-bg-subtle px-1.5 py-0.5 text-[11px] text-fg-muted"><span className="font-medium tabular-nums text-fg">{typeof v === "number" ? v.toLocaleString() : String(v)}</span> {titleCase(k).toLowerCase()}</span>)}
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function ProgressLine({ progress }: { progress: Record<string, any> }) {
  const done = Number(progress.done ?? progress.processed ?? progress.current ?? NaN);
  const total = Number(progress.total ?? NaN);
  const label = progress.document ?? progress.file ?? progress.item ?? null;
  return (
    <div className="mt-1.5">
      {Number.isFinite(done) && Number.isFinite(total) && total > 0 && (
        <div className="flex items-center gap-2 text-[11px] text-fg-muted">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-border"><motion.div className="h-full rounded-full bg-accent" animate={{ width: `${Math.round((done / total) * 100)}%` }} transition={{ duration: 0.4 }} /></div>
          <span className="tabular-nums">{done}/{total}</span>
        </div>
      )}
      {label && <p className="mt-0.5 truncate font-mono text-[11px] text-fg-subtle">{String(label)}</p>}
    </div>
  );
}

function StageIcon({ status, n }: { status: string; n: number }) {
  const base = "relative z-10 grid size-7 shrink-0 place-items-center rounded-full border text-xs font-semibold transition-colors";
  if (status === "completed") return <motion.span initial={{ scale: 0.6 }} animate={{ scale: 1 }} className={cn(base, "border-ok/40 bg-ok/15 text-ok")}><Check className="size-3.5" /></motion.span>;
  if (status === "running") return <span className={cn(base, "border-accent/50 bg-accent-soft text-accent")}><span className="absolute inset-0 animate-ping rounded-full bg-accent/20" aria-hidden /><Loader2 className="size-3.5 animate-spin" /></span>;
  if (status === "failed") return <span className={cn(base, "border-critical/40 bg-critical/10 text-critical")}><X className="size-3.5" /></span>;
  if (status === "cancelled") return <span className={cn(base, "border-medium/40 bg-medium/10 text-medium")}><Ban className="size-3.5" /></span>;
  if (status === "skipped") return <span className={cn(base, "border-border bg-bg-subtle text-fg-subtle")}><SkipForward className="size-3.5" /></span>;
  return <span className={cn(base, "border-border bg-panel text-fg-subtle")}>{n}</span>;
}

/** Results for all 14 capabilities: applied / not applicable / failed with output counts. */
export function CapabilityResults({ capabilities }: { capabilities: RunCapability[] }) {
  const map = new Map(capabilities.map((c) => [c.capability, c]));
  return (
    <ul className="grid gap-2 sm:grid-cols-2" data-testid="capability-results">
      {CAPABILITIES.map((c, i) => {
        const r = map.get(c.id);
        const status = r?.status ?? "pending";
        const outputs = Object.entries(r?.outputs ?? {}).filter(([, v]) => typeof v === "number" && v > 0).slice(0, 4);
        return (
          <motion.li key={c.id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.015 }} data-testid={`capability-${c.id}`} data-status={status}
            className={cn("rounded-lg border p-2.5", status === "applied" ? "border-ok/25 bg-ok/5" : status === "failed" ? "border-critical/30 bg-critical/5" : "border-border")}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-medium"><span className="mr-1 text-xs tabular-nums text-fg-subtle">{String(c.no).padStart(2, "0")}</span>{c.name}</p>
              {r ? <StatusBadge status={status} label={status === "not_applicable" ? "Not applicable" : undefined} /> : <span className="flex items-center gap-1 text-[11px] text-fg-subtle"><CircleDashed className="size-3" />Pending</span>}
            </div>
            <p className="mt-0.5 text-xs text-fg-subtle">{c.output}</p>
            {r && (outputs.length > 0 || r.inputs > 0) && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {r.inputs > 0 && <Badge>{r.inputs} input{r.inputs === 1 ? "" : "s"}</Badge>}
                {outputs.map(([k, v]) => <Badge key={k} tone="accent">{Number(v).toLocaleString()} {titleCase(k).toLowerCase()}</Badge>)}
              </div>
            )}
            {r?.message && <p className="mt-1 line-clamp-2 text-[11px] text-fg-muted" title={r.message}>{r.message}</p>}
          </motion.li>
        );
      })}
    </ul>
  );
}

const PROBLEM = new Set(["unsupported", "encrypted", "unreadable", "empty", "rejected", "failed", "missing"]);

/** Per-document outcome of the run: change detection + processing status with explicit messages. */
export function RunDocuments({ documents, onOpen }: { documents: RunDocument[]; onOpen: (id: string) => void }) {
  const columns = React.useMemo<ColumnDef<RunDocument, any>[]>(() => [
    { id: "file", accessorFn: (d) => d.rel_path, header: "File", cell: ({ row }) => <div className="min-w-[200px] max-w-[360px]"><p className="truncate font-medium">{row.original.file_name}</p><p className="truncate text-[11px] text-fg-subtle">{row.original.rel_path}</p></div> },
    { id: "format", accessorFn: (d) => d.format, header: "Format", cell: ({ getValue }) => <span className="font-mono text-xs uppercase text-fg-muted">{getValue()}</span> },
    { id: "change", accessorFn: (d) => d.change, header: "Change", cell: ({ getValue }) => <Badge tone={getValue() === "new" ? "accent" : getValue() === "changed" ? "low" : getValue() === "missing" ? "high" : "neutral"}>{titleCase(getValue())}</Badge> },
    { id: "status", accessorFn: (d) => d.status, header: "Status", cell: ({ row }) => (
      <div className="max-w-[320px]">
        <StatusBadge status={row.original.status === "extracted" || row.original.status === "understood" ? "parsed" : row.original.status} label={row.original.status === "skipped" ? "Unchanged" : undefined} />
        {(row.original.message || row.original.processing_message) && <p className={cn("mt-0.5 line-clamp-2 text-[11px]", PROBLEM.has(row.original.status) ? "text-high" : "text-fg-subtle")} title={row.original.message ?? row.original.processing_message ?? ""}>{row.original.message ?? row.original.processing_message}</p>}
      </div>
    ) },
    { id: "claims", accessorFn: (d) => d.claims, header: "Claims", cell: ({ getValue }) => <span className="tabular-nums text-fg-muted">{getValue()}</span> },
  ], []);
  return <DataTable testId="run-documents" data={documents} columns={columns} getRowId={(d) => d.id} onRowClick={(d) => onOpen(d.id)} pageSize={10}
    facets={[{ columnId: "status", label: "Statuses" }, { columnId: "change", label: "Changes" }]} searchPlaceholder="Search files…" emptyTitle="No documents yet" emptyDescription="Documents appear as soon as the Discover stage finds them." />;
}
