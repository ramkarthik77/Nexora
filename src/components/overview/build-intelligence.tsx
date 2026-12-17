"use client";
import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, ArrowRight, Check, FolderOpen, FolderPlus, History, Loader2, Play, RefreshCcw, Square, Workflow, GitMerge } from "lucide-react";
import { api, ApiError, useApi } from "@/lib/use-api";
import { cn, fmtDate, fmtRelative, titleCase } from "@/lib/utils";
import { useShellUser } from "@/components/shell/app-shell";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/inputs";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DocumentDrawer } from "@/components/estate/document-drawer";
import { EntityDrawer } from "@/components/estate/entity-drawer";
import { useQueryParam, useQueryUpdater } from "@/components/estate/use-query-param";
import { CapabilityResults, RunDocuments, StageStepper, elapsed, type RunDetail } from "./pipeline-progress";
import { ReviewPanel } from "./review-panel";

interface Root { id: string; label: string; path: string; createdAt?: string; lastRun?: { id: string; status: string; finishedAt?: string | null; createdAt?: string } | null; authorized?: boolean; error?: string | null }
interface RunListItem { id: string; status: string; mode: string; rootLabel: string; createdAt: string; startedAt: string | null; finishedAt: string | null; stats: Record<string, any> }

const ACTIVE = ["queued", "running", "cancelling"];
const pick = <T,>(x: any, ...keys: string[]): T[] => { if (Array.isArray(x)) return x; for (const k of keys) if (Array.isArray(x?.[k])) return x[k]; return []; };
const normRoot = (r: any): Root => ({
  id: r.id, label: r.label, path: r.path, createdAt: r.createdAt ?? r.created_at, authorized: r.authorized ?? r.allowed, error: r.error ?? r.authorizationError ?? null,
  lastRun: r.lastRun ?? r.last_run ?? (r.last_run_id ? { id: r.last_run_id, status: r.last_run_status, finishedAt: r.last_run_finished_at } : null),
});
const normRun = (r: any): RunListItem => ({
  id: r.id, status: r.status, mode: r.mode, rootLabel: r.rootLabel ?? r.root_label ?? "", createdAt: r.createdAt ?? r.created_at,
  startedAt: r.startedAt ?? r.started_at ?? null, finishedAt: r.finishedAt ?? r.finished_at ?? null, stats: r.stats ?? {},
});

export function BuildIntelligence() {
  const user = useShellUser();
  const canRun = user?.role === "admin" || user?.role === "analyst";
  const [step, setStep] = useQueryParam("step");
  const [runParam, setRunParam] = useQueryParam("run");
  const [docId, setDocId] = useQueryParam("document");
  const [entityId, setEntityId] = useQueryParam("entity");
  const updateQuery = useQueryUpdater();
  const roots = useApi<any>("/api/evidence-roots");
  const runs = useApi<any>("/api/pipeline/runs");
  const rootList = pick<any>(roots.data, "roots", "items").map(normRoot);
  const runList = pick<any>(runs.data, "runs", "items").map(normRun);
  const [rootId, setRootId] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<"incremental" | "full">("incremental");
  const [starting, setStarting] = React.useState(false);
  const [startError, setStartError] = React.useState<string | null>(null);
  React.useEffect(() => { if (!rootId && rootList.length) setRootId(rootList[0].id); }, [rootId, rootList]);

  const activeRunId = runParam ?? runList[0]?.id ?? null;
  const [poll, setPoll] = React.useState(true);
  const detail = useApi<RunDetail>(activeRunId ? `/api/pipeline/runs/${activeRunId}` : null, { refreshMs: poll ? 1000 : 0 });
  const d = detail.data && detail.data.run?.id === activeRunId ? detail.data : null;
  const live = !!d && ACTIVE.includes(d.run.status);
  // Poll ~1s while the run is active; stop once it reaches a terminal state, then refresh history once.
  React.useEffect(() => { setPoll(!d || live); if (d && !live) runs.reload(); }, [d?.run.status, live]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    if (!rootId) return;
    setStarting(true); setStartError(null);
    try {
      const res = await api<any>("/api/pipeline/runs", { method: "POST", json: { rootId, mode } });
      const id = res?.id ?? res?.run?.id ?? res?.runId;
      updateQuery({ run: id, step: "build" });
      setPoll(true);
      runs.reload();
    } catch (e) {
      const err = e as ApiError;
      const existing = (err.details as any)?.runId;
      setStartError(err.message);
      if (existing) updateQuery({ run: existing, step: "build" });
    } finally { setStarting(false); }
  };
  const cancel = async () => {
    if (!d) return;
    try { await api(`/api/pipeline/runs/${d.run.id}/cancel`, { method: "POST", json: {} }); detail.reload(); }
    catch (e) { setStartError((e as Error).message); }
  };

  const reviewCount = d ? Number(d.stages.find((s) => s.stage === "review")?.stats?.review_queue ?? 0) : 0;
  const currentStep = step === "review" ? "review" : "build";

  return (
    <>
      <PageHeader eyebrow="Overview" title="Build Intelligence" description="Point STRATUM at an authorized evidence folder. Nine stages turn your documentation into evidence-backed estate intelligence; you review what needs a human decision." />
      <Tabs value={currentStep} onValueChange={(v) => setStep(v === "build" ? null : v)}>
        <TabsList className="mb-5">
          <TabsTrigger value="build" data-testid="step-build"><span className="mr-1.5 inline-grid size-4 place-items-center rounded-full bg-accent-soft text-[10px] text-accent">1</span>Select &amp; build</TabsTrigger>
          <TabsTrigger value="review" data-testid="step-review"><span className="mr-1.5 inline-grid size-4 place-items-center rounded-full bg-accent-soft text-[10px] text-accent">2</span>Review discoveries</TabsTrigger>
        </TabsList>

        <TabsContent value="build">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="min-w-0 space-y-4 lg:col-span-4">
              <Card>
                <CardHeader title="Evidence location" description="Authorized folders only. Files are read, never modified." />
                <div className="space-y-3 p-4">
                  {roots.error ? <ErrorState message={roots.error} onRetry={roots.reload} /> : roots.loading && !roots.data ? <Skeleton className="h-20" /> : rootList.length === 0 ? (
                    <p className="text-sm text-fg-muted">No evidence locations yet.{user?.role === "admin" ? " Add an authorized folder below." : " Ask an administrator to add one."}</p>
                  ) : (
                    <div role="radiogroup" aria-label="Evidence location" className="space-y-2">
                      {rootList.map((r) => (
                        <button key={r.id} role="radio" aria-checked={rootId === r.id} onClick={() => setRootId(r.id)} data-testid="evidence-root"
                          className={cn("flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors cursor-pointer", rootId === r.id ? "border-accent bg-accent-soft/50 ring-2 ring-accent/15" : "border-border hover:border-border-strong")}>
                          <FolderOpen className={cn("mt-0.5 size-4 shrink-0", rootId === r.id ? "text-accent" : "text-fg-muted")} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{r.label}</span>
                            <span className="block truncate font-mono text-[11px] text-fg-subtle" title={r.path}>{r.path}</span>
                            {r.lastRun && <span className="mt-1 block text-[11px] text-fg-muted">Last build {titleCase(r.lastRun.status)} · {fmtRelative(r.lastRun.finishedAt ?? r.lastRun.createdAt)}</span>}
                            {r.authorized === false && <span className="mt-1 flex items-center gap-1 text-[11px] text-critical"><AlertTriangle className="size-3" />{r.error ?? "No longer inside the authorized roots"}</span>}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  {user?.role === "admin" && <AddRoot onAdded={(id) => { roots.reload(); setRootId(id); }} />}
                </div>
              </Card>
              <Card>
                <CardHeader title="Build mode" />
                <div role="radiogroup" aria-label="Build mode" className="grid gap-2 p-4">
                  {([["incremental", "Incremental", "Process new and changed documents only; unchanged files are skipped and nothing is duplicated."], ["full", "Full rebuild", "Re-process every document from scratch. Existing records are reconciled, not duplicated."]] as const).map(([m, t, desc]) => (
                    <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)} data-testid={`mode-${m}`}
                      className={cn("flex items-start gap-2.5 rounded-lg border p-3 text-left cursor-pointer", mode === m ? "border-accent bg-accent-soft/50" : "border-border hover:border-border-strong")}>
                      <span className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border", mode === m ? "border-accent bg-accent text-accent-fg" : "border-border-strong")}>{mode === m && <Check className="size-2.5" />}</span>
                      <span><span className="block text-sm font-medium">{t}</span><span className="block text-xs text-fg-muted">{desc}</span></span>
                    </button>
                  ))}
                  <Button variant="primary" size="lg" className="mt-1 w-full" onClick={start} disabled={!canRun || !rootId || starting || live} data-testid="start-build">
                    {starting ? <Loader2 className="animate-spin" /> : <Play />}{live ? "Build in progress…" : "Build Estate Intelligence"}
                  </Button>
                  {!canRun && <p className="text-xs text-fg-muted">Your role ({user?.role}) can view builds but not start them. Ask an analyst or administrator.</p>}
                  {startError && <p role="alert" className="rounded-md border border-critical/30 bg-critical/5 px-2.5 py-2 text-xs text-critical" data-testid="build-error">{startError}</p>}
                </div>
              </Card>
              <RunHistory runs={runList} loading={runs.loading && !runs.data} error={runs.error} onRetry={runs.reload} selected={activeRunId} onSelect={(id) => setRunParam(id)} />
            </div>

            <div className="min-w-0 space-y-4 lg:col-span-8">
              {!activeRunId ? (
                <Card><EmptyState icon={Workflow} title="No builds yet" description="Choose an evidence location and start a build. You'll see each stage, every document and all 14 intelligence capabilities as they run." /></Card>
              ) : detail.error && !d ? <ErrorState message={detail.error} onRetry={detail.reload} /> : !d ? <Skeleton className="h-[520px]" /> : (
                <>
                  <Card data-testid="run-panel">
                    <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-semibold">Build {fmtDate(d.run.created_at, true)}</h2>
                          <span data-testid="run-status"><StatusBadge status={d.run.status} /></span><Badge>{titleCase(d.run.mode)}</Badge>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-fg-muted">{d.run.root_label} · {d.run.started_at ? `${live ? "running for" : "took"} ${elapsed(d.run.started_at, live ? null : d.run.finished_at)}` : "waiting for a worker"}</p>
                      </div>
                      {live && canRun && <Button variant="danger" size="sm" onClick={cancel} disabled={d.run.status === "cancelling" || d.run.cancel_requested} data-testid="cancel-build"><Square />{d.run.status === "cancelling" ? "Cancelling…" : "Cancel"}</Button>}
                      {!live && <Button size="sm" onClick={() => detail.reload()}><RefreshCcw />Refresh</Button>}
                    </div>
                    <RunOutcome d={d} reviewCount={reviewCount} onReview={() => setStep("review")} />
                    <div className="grid gap-6 p-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                      <StageStepper stages={d.stages} runStatus={d.run.status} />
                      <RunTotals d={d} />
                    </div>
                  </Card>
                  <Card>
                    <CardHeader title="Documents" description={`${d.documents.length} files discovered in this run, with change detection and processing outcome. Unsupported, encrypted or unreadable files are reported, never silently skipped.`} />
                    <div className="p-4"><RunDocuments documents={d.documents} onOpen={(id) => setDocId(id)} /></div>
                  </Card>
                  <Card>
                    <CardHeader title="Intelligence capabilities" description="Selected automatically from document contents. Each capability is applied only where it is relevant." />
                    <div className="p-4"><CapabilityResults capabilities={d.capabilities} /></div>
                  </Card>
                </>
              )}
            </div>
          </div>
        </TabsContent>
        <TabsContent value="review">
          <ReviewPanel canDecide={canRun} onOpenEntity={(id) => setEntityId(id)} onOpenDocument={(id) => setDocId(id)} />
        </TabsContent>
      </Tabs>
      <DocumentDrawer documentId={docId} onClose={() => setDocId(null)} onSelectEntity={(id) => updateQuery({ document: null, entity: id })} />
      <EntityDrawer entityId={entityId} onClose={() => setEntityId(null)} onSelectEntity={setEntityId} />
    </>
  );
}

function RunOutcome({ d, reviewCount, onReview }: { d: RunDetail; reviewCount: number; onReview: () => void }) {
  const s = d.run.status;
  const problems = d.documents.filter((x) => ["unsupported", "encrypted", "unreadable", "empty", "rejected", "failed"].includes(x.status)).length;
  return (
    <AnimatePresence mode="wait">
      {!ACTIVE.includes(s) && (
        <motion.div key={s} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className={cn("flex flex-wrap items-center gap-3 border-b px-4 py-3 text-sm",
          s === "completed" ? "border-ok/20 bg-ok/5" : s === "partial" ? "border-medium/25 bg-medium/5" : s === "cancelled" ? "border-border bg-bg-subtle" : "border-critical/25 bg-critical/5")} data-testid="run-outcome">
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {s === "completed" && "Build completed — every document was processed."}
              {s === "partial" && `Build completed with limitations — ${problems} document${problems === 1 ? "" : "s"} could not be fully processed.`}
              {s === "cancelled" && "Build cancelled — completed work was kept; nothing partial was committed."}
              {s === "failed" && "Build failed."}
            </p>
            {d.run.error && <p className="mt-0.5 text-xs text-critical">{d.run.error}</p>}
            {s === "partial" && <p className="mt-0.5 text-xs text-fg-muted">See the documents table below for the reason each file was limited.</p>}
          </div>
          {(s === "completed" || s === "partial") && (
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" size="sm" onClick={onReview} data-testid="go-review"><GitMerge />Review discoveries{reviewCount > 0 && <Badge className="ml-0.5 border-transparent bg-accent-fg text-accent">{reviewCount}</Badge>}</Button>
              <Button asChild size="sm"><Link href="/overview">Command Center<ArrowRight /></Link></Button>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function RunTotals({ d }: { d: RunDetail }) {
  const by = (k: keyof RunDetail["documents"][number], v: string) => d.documents.filter((x) => x[k] === v).length;
  const applied = d.capabilities.filter((c) => c.status === "applied").length;
  const items: [string, number | string, string?][] = [
    ["Documents found", d.documents.length], ["New", by("change", "new")], ["Changed", by("change", "changed")], ["Unchanged", by("change", "unchanged")],
    ["Claims extracted", d.documents.reduce((s, x) => s + (x.claims ?? 0), 0)], ["Capabilities applied", `${applied} / 14`],
    ["Duplicates", d.documents.filter((x) => x.change === "duplicate" || x.status === "duplicate").length],
    ["Limitations", d.documents.filter((x) => ["unsupported", "encrypted", "unreadable", "empty", "rejected", "failed"].includes(x.status)).length, "high"],
  ];
  const explore = d.stages.find((s) => s.stage === "explore")?.stats ?? {};
  const extra = Object.entries(explore).filter(([k, v]) => typeof v === "number" && k !== "duration_ms").slice(0, 6);
  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">This run</h3>
      <dl className="grid grid-cols-2 gap-2">
        {items.map(([l, v, tone]) => (
          <div key={l} className="rounded-lg border border-border px-3 py-2">
            <dt className="text-[11px] text-fg-muted">{l}</dt>
            <dd className={cn("text-lg font-semibold tabular-nums", tone === "high" && Number(v) > 0 && "text-high")}>{typeof v === "number" ? v.toLocaleString() : v}</dd>
          </div>
        ))}
      </dl>
      {extra.length > 0 && (
        <>
          <h3 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Estate after this run</h3>
          <dl className="grid grid-cols-2 gap-2">{extra.map(([k, v]) => <div key={k} className="rounded-lg bg-bg-subtle px-3 py-2"><dt className="text-[11px] text-fg-muted">{titleCase(k)}</dt><dd className="font-semibold tabular-nums">{Number(v).toLocaleString()}</dd></div>)}</dl>
        </>
      )}
    </div>
  );
}

function RunHistory({ runs, loading, error, onRetry, selected, onSelect }: { runs: RunListItem[]; loading: boolean; error: string | null; onRetry: () => void; selected: string | null; onSelect: (id: string) => void }) {
  return (
    <Card>
      <CardHeader title="Run history" />
      {error ? <div className="p-4"><ErrorState message={error} onRetry={onRetry} /></div> : loading ? <div className="space-y-2 p-4"><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : runs.length === 0 ? (
        <EmptyState icon={History} title="No previous runs" description="Each build is kept with its stages, documents and capability results." className="py-6" />
      ) : (
        <ul className="max-h-80 divide-y divide-border overflow-y-auto scrollbar-thin" data-testid="run-history">
          {runs.map((r) => (
            <li key={r.id}>
              <button onClick={() => onSelect(r.id)} aria-current={selected === r.id || undefined} className={cn("flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm cursor-pointer", selected === r.id ? "bg-accent-soft/60" : "hover:bg-bg-subtle")}>
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{fmtDate(r.createdAt, true)}</span><span className="block truncate text-xs text-fg-muted">{r.rootLabel} · {titleCase(r.mode)}{r.startedAt ? ` · ${elapsed(r.startedAt, r.finishedAt)}` : ""}</span></span>
                <StatusBadge status={r.status} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AddRoot({ onAdded }: { onAdded: (id: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const [label, setLabel] = React.useState("");
  const [path, setPath] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true); setError(null);
    try {
      const res = await api<any>("/api/evidence-roots", { method: "POST", json: { label: label.trim() || path.trim().split("/").filter(Boolean).pop(), path: path.trim() } });
      setOpen(false); setLabel(""); setPath("");
      onAdded(res?.id ?? res?.root?.id);
    } catch (err) { setError((err as Error).message); } finally { setSaving(false); }
  };
  if (!open) return <Button size="sm" variant="ghost" onClick={() => setOpen(true)} data-testid="add-root"><FolderPlus />Add folder path</Button>;
  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border border-dashed border-border-strong p-3" data-testid="add-root-form">
      <div><Label htmlFor="root-path">Folder path</Label><Input id="root-path" value={path} onChange={(e) => setPath(e.target.value)} placeholder="/srv/evidence/estate" required aria-invalid={!!error} aria-describedby={error ? "root-error" : "root-help"} className="font-mono text-xs" /></div>
      <div><Label htmlFor="root-label">Label (optional)</Label><Input id="root-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Enterprise documentation" /></div>
      {error ? <p id="root-error" role="alert" className="rounded-md border border-critical/30 bg-critical/5 px-2.5 py-2 text-xs text-critical" data-testid="root-error"><AlertTriangle className="mr-1 inline size-3.5" />{error}</p>
        : <p id="root-help" className="text-[11px] text-fg-subtle">Must be inside a root authorized by NEXORA_ALLOWED_ROOTS. Paths outside are rejected.</p>}
      <div className="flex justify-end gap-2"><Button type="button" size="sm" variant="ghost" onClick={() => { setOpen(false); setError(null); }}>Cancel</Button><Button type="submit" size="sm" variant="primary" disabled={!path.trim() || saving}>{saving && <Loader2 className="animate-spin" />}Add folder</Button></div>
    </form>
  );
}
