"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import {
  AppWindow, ArrowRight, ArrowUpRight, CircleDot, FileCheck2, FolderSearch, Globe, History, PlayCircle, ShieldAlert, Sparkles, Workflow, GitMerge, ListChecks,
} from "lucide-react";
import { useApi } from "@/lib/use-api";
import { PIPELINE_STAGES, STAGE_LABELS } from "@/lib/domain";
import { cn, fmtDate, fmtRelative, titleCase } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { ErrorState, Skeleton, EmptyState } from "@/components/ui/states";
import { EntityIcon } from "@/components/estate/entity-meta";
import { MiniGraph } from "@/components/graph/mini-graph";
import type { NodeData } from "@/components/graph/graph-theme";
import { InfoTip } from "./info-tip";
import { EChart, token } from "./echart";
import { PriorityRow, type PriorityItem } from "./priority-row";
import { AskBar } from "./ask-bar";

interface Kpi { value: number; formula: string; secondary: string; covered?: number; total?: number }
interface RunSummary { id: string; status: string; mode: string; currentStage: string | null; stats: Record<string, any>; error: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null; rootLabel: string; stages: { stage: string; status: string; message: string | null; startedAt: string | null; finishedAt: string | null }[] }
type Dashboard =
  | { hasData: false; counts: Record<string, number>; latestRun: null; tookMs: number }
  | {
    hasData: true; counts: Record<string, number>; tookMs: number;
    kpis: { websites: Kpi; applications: Kpi; openRisks: Kpi; coverage: Kpi };
    severity: Record<string, number>; coverageByCategory: { category: string; total: number; covered: number; pct: number }[];
    latestRun: RunSummary | null; recentChanges: { id: string; change: string; before: any; after: any; createdAt: string; userName: string | null; entity: { id: string; name: string; type: string } }[];
    miniGraph: { nodes: NodeData[]; edges: { id: string; source: string; target: string; type: string; state: string }[] }; priority: PriorityItem[];
  };

const fade = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 } };

export function CommandCenter() {
  const { data, error, loading, reload } = useApi<Dashboard>("/api/dashboard");
  const running = data?.latestRun && ["queued", "running", "cancelling"].includes(data.latestRun.status);
  // Keep the run card live while a build is in progress.
  React.useEffect(() => { if (!running) return; const t = setInterval(reload, 3000); return () => clearInterval(t); }, [running, reload]);

  if (error) return <><Header /><ErrorState message={error} onRetry={reload} /></>;
  if (loading && !data) return <><Header /><DashboardSkeleton /></>;
  if (!data) return null;
  if (!data.hasData) return <FirstRun counts={data.counts} />;
  const d = data;
  return (
    <div data-testid="command-center">
      <Header run={d.latestRun} />
      <AskBar className="mb-5" />
      <motion.div className="grid grid-cols-2 gap-3 lg:grid-cols-4" initial="initial" animate="animate" transition={{ staggerChildren: 0.05 }}>
        <KpiTile testId="kpi-websites" label="Websites" icon={Globe} kpi={d.kpis.websites} href="/estate/inventory?type=website" />
        <KpiTile testId="kpi-applications" label="Applications" icon={AppWindow} kpi={d.kpis.applications} href="/estate/applications" />
        <KpiTile testId="kpi-risks" label="Open risks" icon={ShieldAlert} kpi={d.kpis.openRisks} href="/security/findings" tone={d.kpis.openRisks.value ? "critical" : "ok"} />
        <KpiTile testId="kpi-coverage" label="Evidence coverage" icon={FileCheck2} kpi={d.kpis.coverage} href="/estate/evidence?tab=gaps" suffix="%" tone={d.kpis.coverage.value >= 80 ? "ok" : d.kpis.coverage.value >= 50 ? "medium" : "critical"} />
      </motion.div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="overflow-hidden xl:col-span-7">
          <CardHeader title="Estate intelligence graph" description="Applications and the shared infrastructure they depend on. Select a node to explore it."
            action={<Button asChild size="sm" variant="ghost"><Link href="/estate/graph" data-testid="open-graph">Open graph<ArrowUpRight /></Link></Button>} />
          <div className="relative h-[340px] bg-bg [background-image:radial-gradient(hsl(var(--border))_1px,transparent_1px)] [background-size:20px_20px]">
            {d.miniGraph.nodes.length ? <div className="absolute inset-0"><MiniGraph nodes={d.miniGraph.nodes} edges={d.miniGraph.edges} className="h-full w-full" /></div>
              : <EmptyState title="No application dependencies yet" description="Relationships between applications and infrastructure appear once correlated." />}
            <div className="pointer-events-none absolute bottom-2 left-3 text-[11px] text-fg-subtle">{d.counts.entities.toLocaleString()} entities · {d.counts.relationships.toLocaleString()} relationships</div>
          </div>
        </Card>
        <Card className="flex flex-col xl:col-span-5">
          <CardHeader title="Priority attention" description="Highest-impact items from findings, certificates, conflicts and evidence."
            action={<Button asChild size="sm" variant="ghost"><Link href="/overview/actions">All actions<ArrowRight /></Link></Button>} />
          <div className="flex-1">
            {d.priority.length ? (
              <motion.ul className="divide-y divide-border" initial="initial" animate="animate" transition={{ staggerChildren: 0.04 }} data-testid="priority-attention">
                {d.priority.map((p) => <motion.li key={p.id} variants={fade}><PriorityRow item={p} compact /></motion.li>)}
              </motion.ul>
            ) : <EmptyState icon={ListChecks} title="Nothing needs attention" description="No critical findings, expiring certificates, conflicts or evidence gaps are open." />}
          </div>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-12">
        <Card className="xl:col-span-4">
          <CardHeader title="Open findings by severity" description="Discovered, reviewed, confirmed or awaiting validation." action={<InfoTip label="How findings are counted">{d.kpis.openRisks.formula}</InfoTip>} />
          <SeverityChart severity={d.severity} />
        </Card>
        <Card className="xl:col-span-4">
          <CardHeader title="Evidence coverage by category" description="Entities with source claims, no open gaps and not stale." action={<InfoTip label="Coverage formula">{d.kpis.coverage.formula}</InfoTip>} />
          <CoverageByCategory rows={d.coverageByCategory} />
        </Card>
        <Card className="lg:col-span-2 xl:col-span-4">
          <CardHeader title="Latest intelligence build" action={d.latestRun && <Button asChild size="sm" variant="ghost"><Link href={`/overview/build?run=${d.latestRun.id}`}>Details<ArrowRight /></Link></Button>} />
          <RunCard run={d.latestRun} />
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Recent changes" description="Lifecycle history across the estate (creations, updates, verifications, conflicts, stale records)." />
        <RecentChanges items={d.recentChanges} />
      </Card>
      <p className="mt-3 text-right text-[11px] text-fg-subtle">Computed from the database in {d.tookMs} ms</p>
    </div>
  );
}

function Header({ run }: { run?: RunSummary | null }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="mb-1 text-xs font-medium uppercase tracking-wider text-fg-subtle">Overview</p>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Security Command Center</h1>
        {run && <p className="mt-1 text-sm text-fg-muted">Last build {fmtRelative(run.finishedAt ?? run.startedAt ?? run.createdAt)} from <span className="font-medium text-fg">{run.rootLabel}</span></p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild><Link href="/overview/actions"><ListChecks />Priority actions</Link></Button>
        <Button asChild variant="primary" data-testid="build-intelligence-cta"><Link href="/overview/build"><Workflow />Build intelligence</Link></Button>
      </div>
    </div>
  );
}

function KpiTile({ label, icon: I, kpi, href, tone, suffix, testId }: { label: string; icon: React.ComponentType<{ className?: string }>; kpi: Kpi; href: string; tone?: "critical" | "ok" | "medium"; suffix?: string; testId: string }) {
  const color = tone === "critical" ? "text-critical" : tone === "ok" ? "text-ok" : tone === "medium" ? "text-medium" : "text-fg";
  return (
    <motion.div variants={fade} data-testid={testId} className="group relative rounded-xl border border-border bg-panel p-4 transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-sm">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-xs font-medium text-fg-muted"><I className="size-3.5" />{label}</p>
        <span className="relative z-10"><InfoTip label={`How ${label.toLowerCase()} is calculated`}>{kpi.formula}</InfoTip></span>
      </div>
      <p className={cn("mt-2 text-3xl font-semibold tabular-nums tracking-tight", color)} data-testid={`${testId}-value`}>
        <CountUp value={kpi.value} decimals={suffix === "%" && kpi.value % 1 ? 1 : 0} />{suffix}
      </p>
      <p className="mt-1 text-xs text-fg-subtle">{kpi.secondary}</p>
      {suffix === "%" && <div className="mt-2 h-1 overflow-hidden rounded-full bg-border" aria-hidden><motion.div className={cn("h-full rounded-full", tone === "ok" ? "bg-ok" : tone === "medium" ? "bg-medium" : "bg-critical")} initial={{ width: 0 }} animate={{ width: `${kpi.value}%` }} transition={{ duration: 0.8, ease: "easeOut" }} /></div>}
      <Link href={href} className="absolute inset-0 rounded-xl focus-visible:outline-2" aria-label={`Open ${label.toLowerCase()}`} />
    </motion.div>
  );
}

function CountUp({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const [v, setV] = React.useState(0);
  React.useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setV(value); return; }
    let raf = 0; const start = performance.now(); const dur = 650;
    const step = (t: number) => { const p = Math.min(1, (t - start) / dur); setV(value * (1 - Math.pow(1 - p, 3))); if (p < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{v.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</>;
}

const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;

function SeverityChart({ severity }: { severity: Record<string, number> }) {
  const router = useRouter();
  const total = SEVERITIES.reduce((s, k) => s + (severity[k] ?? 0), 0);
  if (!total) return <EmptyState icon={ShieldAlert} title="No open findings" description="No open security findings were derived from the evidence." className="py-8" />;
  return (
    <div className="px-2 pb-2">
      <EChart className="h-[250px] w-full" ariaLabel={`Open findings: ${SEVERITIES.map((s) => `${severity[s] ?? 0} ${s}`).join(", ")}`}
        onClick={(p) => router.push(`/security/findings?severity=${SEVERITIES[p.dataIndex]}`)}
        build={() => ({
          animationDuration: 600,
          grid: { left: 64, right: 40, top: 12, bottom: 8, containLabel: false },
          tooltip: { trigger: "item", backgroundColor: token("panel-raised"), borderColor: token("border"), textStyle: { color: token("fg"), fontSize: 12 }, formatter: (p: any) => `${p.name}: <b>${p.value}</b> open (${Math.round((p.value / total) * 100)}%)` },
          xAxis: { type: "value", show: true, splitLine: { lineStyle: { color: token("border"), opacity: 0.6 } }, axisLabel: { color: token("fg-subtle"), fontSize: 10 }, minInterval: 1 },
          yAxis: { type: "category", inverse: true, data: SEVERITIES.map(titleCase), axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: token("fg-muted"), fontSize: 12 } },
          series: [{
            type: "bar", barWidth: 14, cursor: "pointer",
            data: SEVERITIES.map((s) => ({ value: severity[s] ?? 0, itemStyle: { color: token(s), borderRadius: [0, 4, 4, 0] } })),
            label: { show: true, position: "right", color: token("fg"), fontSize: 12, fontWeight: 600 },
            emphasis: { itemStyle: { opacity: 0.85 } },
          }],
        })} />
      <p className="px-2 text-[11px] text-fg-subtle">{total} open · select a bar to filter findings</p>
    </div>
  );
}

function CoverageByCategory({ rows }: { rows: { category: string; total: number; covered: number; pct: number }[] }) {
  if (!rows.length) return <EmptyState title="No entities yet" description="Coverage is computed once entities exist." className="py-8" />;
  return (
    <ul className="space-y-2 p-4" data-testid="coverage-by-category">
      {rows.map((r, i) => (
        <li key={r.category} className="grid grid-cols-[minmax(0,7.5rem)_1fr_auto] items-center gap-3 text-sm">
          <Link href={`/estate/inventory?category=${encodeURIComponent(r.category)}`} className="truncate text-fg-muted hover:text-accent" title={`${r.covered} of ${r.total} covered`}>{r.category}</Link>
          <div className="h-1.5 overflow-hidden rounded-full bg-border" aria-hidden>
            <motion.div className={cn("h-full rounded-full", r.pct >= 80 ? "bg-ok" : r.pct >= 50 ? "bg-medium" : "bg-high")} initial={{ width: 0 }} animate={{ width: `${r.pct}%` }} transition={{ duration: 0.6, delay: i * 0.04, ease: "easeOut" }} />
          </div>
          <span className="w-20 text-right tabular-nums"><span className="font-medium">{r.pct}%</span> <span className="text-xs text-fg-subtle">{r.covered}/{r.total}</span></span>
        </li>
      ))}
    </ul>
  );
}

function duration(a?: string | null, b?: string | null) {
  if (!a) return "—";
  const ms = (b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime();
  return ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

export function RunCard({ run }: { run: RunSummary | null }) {
  if (!run) return <EmptyState icon={PlayCircle} title="No builds yet" description="Start a build to process your evidence folder." className="py-8" />;
  const stageMap = new Map(run.stages.map((s) => [s.stage, s]));
  const stats = run.stats ?? {};
  const statItems = ([["documents", "Documents"], ["parsed", "Parsed"], ["claims", "Claims"], ["entities", "Entities"], ["relationships", "Relationships"], ["conflicts", "Conflicts"], ["findings", "Findings"]] as const)
    .filter(([k]) => typeof stats[k] === "number").slice(0, 6);
  return (
    <div className="space-y-3 p-4" data-testid="latest-run">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={run.status} />
        <Badge>{titleCase(run.mode)}</Badge>
        <span className="text-xs text-fg-muted">{fmtDate(run.startedAt ?? run.createdAt, true)} · {duration(run.startedAt, run.finishedAt)}</span>
      </div>
      <ol className="flex items-center gap-1" aria-label="Pipeline stages">
        {PIPELINE_STAGES.map((s) => {
          const st = stageMap.get(s)?.status ?? "pending";
          return (
            <li key={s} className="flex-1" title={`${STAGE_LABELS[s].title}: ${titleCase(st)}`}>
              <span className={cn("block h-1.5 rounded-full", st === "completed" ? "bg-ok" : st === "running" ? "animate-pulse bg-accent" : st === "failed" ? "bg-critical" : st === "cancelled" ? "bg-medium" : st === "skipped" ? "bg-border-strong" : "bg-border")} />
              <span className="sr-only">{STAGE_LABELS[s].title}: {st}</span>
            </li>
          );
        })}
      </ol>
      {run.currentStage && ["running", "queued", "cancelling"].includes(run.status) && <p className="flex items-center gap-1.5 text-xs text-accent"><CircleDot className="size-3 animate-pulse" />{STAGE_LABELS[run.currentStage as keyof typeof STAGE_LABELS]?.title ?? run.currentStage} in progress</p>}
      {run.error && <p className="rounded-md bg-critical/5 px-2 py-1.5 text-xs text-critical">{run.error}</p>}
      {statItems.length > 0 && (
        <dl className="grid grid-cols-3 gap-2">
          {statItems.map(([k, l]) => <div key={k} className="rounded-lg bg-bg-subtle px-2 py-1.5"><dt className="text-[10px] text-fg-muted">{l}</dt><dd className="text-sm font-semibold tabular-nums">{Number(stats[k]).toLocaleString()}</dd></div>)}
        </dl>
      )}
      <p className="truncate text-xs text-fg-subtle">Source: {run.rootLabel}</p>
    </div>
  );
}

const CHANGE_STYLE: Record<string, { cls: string; label: string }> = {
  created: { cls: "bg-accent", label: "Discovered" }, updated: { cls: "bg-low", label: "Updated" }, verified: { cls: "bg-ok", label: "Verified" },
  conflict: { cls: "bg-high", label: "Conflict detected" }, stale: { cls: "bg-fg-subtle", label: "Marked stale" },
};

function RecentChanges({ items }: { items: { id: string; change: string; before: any; after: any; createdAt: string; userName: string | null; entity: { id: string; name: string; type: string } }[] }) {
  if (!items.length) return <EmptyState icon={History} title="No changes recorded" description="Entity lifecycle changes appear here after each build or review decision." className="py-8" />;
  return (
    <ul className="grid divide-y divide-border md:grid-cols-2 md:divide-y-0" data-testid="recent-changes">
      {items.map((h) => {
        const s = CHANGE_STYLE[h.change] ?? { cls: "bg-border-strong", label: titleCase(h.change) };
        const changed = Object.keys(h.after ?? {}).filter((k) => JSON.stringify(h.after?.[k]) !== JSON.stringify(h.before?.[k])).slice(0, 3);
        return (
          <li key={h.id} className="md:border-b md:border-border md:[&:nth-last-child(-n+2)]:border-b-0 md:odd:border-r">
            <Link href={`/estate/inventory?entity=${h.entity.id}`} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-bg-subtle">
              <span className={cn("size-2 shrink-0 rounded-full", s.cls)} aria-hidden />
              <EntityIcon type={h.entity.type} className="text-fg-muted" />
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{h.entity.name}</span>
                <span className="block truncate text-xs text-fg-muted">{s.label}{changed.length && h.change === "updated" ? ` · ${changed.map(titleCase).join(", ")}` : ""}{h.userName ? ` · by ${h.userName}` : ""}</span></span>
              <span className="shrink-0 text-xs text-fg-subtle">{fmtRelative(h.createdAt)}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-busy className="space-y-4">
      <Skeleton className="h-12" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28" />)}</div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12"><Skeleton className="h-96 xl:col-span-7" /><Skeleton className="h-96 xl:col-span-5" /></div>
    </div>
  );
}

function FirstRun({ counts }: { counts: Record<string, number> }) {
  const steps = [
    { icon: FolderSearch, title: "Select an evidence folder", text: "Point STRATUM at an authorized folder of existing documentation — spreadsheets, Word, PDF, PowerPoint, JSON, XML, Markdown, HTML. No templates required." },
    { icon: Workflow, title: "Build estate intelligence", text: "Nine stages discover, understand, extract, correlate and validate claims across documents, with live progress you can cancel." },
    { icon: GitMerge, title: "Review discoveries", text: "Resolve conflicting claims side by side and confirm proposed information. Nothing is marked verified without you." },
    { icon: Sparkles, title: "Explore and act", text: "Inventory, knowledge graph, findings, assessments, incident impact, reports and an assistant — all backed by source evidence." },
  ];
  return (
    <div data-testid="first-run" className="mx-auto max-w-5xl">
      <p className="mb-1 text-xs font-medium uppercase tracking-wider text-fg-subtle">Overview</p>
      <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Security Command Center</h1>
      <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }}
        className="relative mt-5 overflow-hidden rounded-2xl border border-border bg-panel p-6 sm:p-10">
        <div className="pointer-events-none absolute inset-0 opacity-60 [background-image:radial-gradient(hsl(var(--border))_1px,transparent_1px)] [background-size:22px_22px] [mask-image:radial-gradient(ellipse_at_top_right,black,transparent_70%)]" aria-hidden />
        <div className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-accent/15 blur-3xl" aria-hidden />
        <div className="relative max-w-2xl">
          <Badge tone="accent">Start here</Badge>
          <h2 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">Turn your documentation into estate intelligence</h2>
          <p className="mt-3 text-fg-muted">STRATUM hasn&apos;t built any intelligence for this workspace yet. Choose an authorized evidence folder and build — you&apos;ll get an evidence-backed inventory, knowledge graph, findings and assessments, each traceable to its source document.</p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button asChild size="lg" variant="primary" data-testid="build-intelligence-cta"><Link href="/overview/build"><Workflow />Build Estate Intelligence</Link></Button>
            <span className="text-sm text-fg-muted">{counts.roots ? `${counts.roots} authorized evidence location${counts.roots > 1 ? "s" : ""} ready` : "An administrator can add evidence locations in Settings"}</span>
          </div>
        </div>
      </motion.section>
      <ol className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => (
          <motion.li key={s.title} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.07 }} className="rounded-xl border border-border bg-panel p-4">
            <div className="flex items-center gap-2"><span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent"><s.icon className="size-4" /></span><span className="text-xs font-medium text-fg-subtle">Step {i + 1}</span></div>
            <h3 className="mt-3 text-sm font-semibold">{s.title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-fg-muted">{s.text}</p>
          </motion.li>
        ))}
      </ol>
      <AskBar className="mt-5" />
    </div>
  );
}
