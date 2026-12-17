"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { BookOpen, ClipboardCheck, FileText, GitCompare, History, Layers, ListTree, Plus, Search, X } from "lucide-react";
import { api, useApi } from "@/lib/use-api";
import { CONTROL_OUTCOMES, OUTCOME_LABELS, type ControlOutcome } from "@/lib/domain";
import { cn, fmtDate, titleCase } from "@/lib/utils";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/inputs";
import { Modal } from "@/components/ui/drawer";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useShellUser } from "@/components/shell/app-shell";
import { useQueryParam, useQueryUpdater } from "@/components/estate/use-query-param";
import { Chart, axisStyle, type ChartColors } from "./chart";
import { OUTCOME_META, OutcomeBadge, SegmentBar } from "./common";
import { ControlDrawer } from "./control-drawer";
import { FrameworkTree, type TreeSection } from "./framework-tree";
import { EntityPicker } from "./pickers";

interface Version { id: string; framework_id: string; version_no: number; status: string; imported_at: string; document_id: string | null; document_name: string | null; document_path: string | null; document_version: number | null; section_count: number; control_count: number; assessment_count: number }
interface Framework { id: string; key: string; name: string; description: string | null; versions: Version[]; current: Version | null }
interface Rollup { total: number; counts: Record<ControlOutcome, number>; assessed: number; pctAssessed: number; pctPass: number | null }
interface AssessmentRow { id: string; name: string; status: string; created_at: string; framework_version_id: string; version_no: number; framework_id: string; framework_name: string; scope_entity_id: string | null; scope_name: string | null; scope_type: string | null; created_by_name: string | null; rollup: Rollup }
interface AssessmentDetail { assessment: any; overall: Rollup; sections: { id: string; originalId: string; title: string; depth: number; parentId: string | null; rollup: Rollup }[]; tree: TreeSection[]; unsectioned: any[] }

const OUTCOME_ORDER: ControlOutcome[] = ["pass", "partial", "fail", "unable_to_verify", "manual_review", "not_applicable", "not_assessed"];
export const outcomeSegments = (r: Rollup) => OUTCOME_ORDER.map((o) => ({ key: o, value: r.counts[o] ?? 0, color: OUTCOME_META[o].color, label: OUTCOME_LABELS[o] }));

export function AssessmentsView() {
  const fw = useApi<{ frameworks: Framework[] }>("/api/frameworks");
  const as = useApi<{ assessments: AssessmentRow[] }>("/api/assessments");
  const [assessmentId] = useQueryParam("assessment");
  const [versionId] = useQueryParam("version");
  const [controlId, setControlId] = useQueryParam("control");
  const [tab, setTab] = useQueryParam("tab");
  const update = useQueryUpdater();
  const [creating, setCreating] = React.useState(false);
  const user = useShellUser();
  const canEdit = user?.role !== "viewer";
  const [detailTick, setDetailTick] = React.useState(0);

  const assessments = as.data?.assessments ?? [];
  const frameworks = fw.data?.frameworks ?? [];
  const selected = assessmentId ?? (versionId ? null : assessments[0]?.id ?? null);
  const activeTab = tab ?? (assessments.length || !frameworks.length ? "assessments" : "registry");
  const loading = (fw.loading && !fw.data) || (as.loading && !as.data);
  const error = fw.error ?? as.error;

  return (
    <>
      <PageHeader eyebrow="Security" title="Assessments" description="Dynamic assessment frameworks discovered from your documents. Sections, controls and versions come from the source — nothing is hard-coded."
        actions={canEdit && frameworks.length > 0 ? <Button variant="primary" size="sm" onClick={() => setCreating(true)} data-testid="new-assessment"><Plus />New assessment</Button> : undefined} />
      {error ? <ErrorState message={error} onRetry={() => { fw.reload(); as.reload(); }} /> : loading ? <div className="space-y-3"><Skeleton className="h-8 w-72" /><Skeleton className="h-64" /></div> : !frameworks.length ? (
        <EmptyState icon={BookOpen} title="No assessment frameworks discovered" description="Frameworks are imported automatically from framework workbooks or requirement documents in your evidence folder. Add one and rebuild intelligence."
          action={<Button asChild variant="primary" size="sm"><Link href="/overview/build">Build Estate Intelligence</Link></Button>} />
      ) : (
        <Tabs value={activeTab} onValueChange={(v) => update({ tab: v, version: null })}>
          <TabsList className="mb-4">
            <TabsTrigger value="assessments" data-testid="tab-assessments"><ClipboardCheck className="mr-1 inline size-3.5" />Assessments ({assessments.length})</TabsTrigger>
            <TabsTrigger value="registry" data-testid="tab-registry"><Layers className="mr-1 inline size-3.5" />Framework registry ({frameworks.length})</TabsTrigger>
          </TabsList>
          <TabsContent value="assessments">
            {assessments.length === 0 ? (
              <EmptyState icon={ClipboardCheck} title="No assessments yet" description="Create an assessment for a framework version to record control decisions. Optionally scope it to an application or other entity."
                action={canEdit ? <Button variant="primary" size="sm" onClick={() => setCreating(true)}><Plus />New assessment</Button> : undefined} />
            ) : (
              <div className="grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
                <AssessmentList rows={assessments} selected={selected} onSelect={(id) => update({ assessment: id, version: null })} />
                {selected ? <AssessmentDetailView key={selected} id={selected} refreshKey={detailTick} onSelectControl={setControlId} selectedControl={controlId} /> : null}
              </div>
            )}
          </TabsContent>
          <TabsContent value="registry">
            <Registry frameworks={frameworks} versionId={versionId} onBrowse={(v) => update({ version: v, tab: "registry" })} onSelectControl={setControlId} selectedControl={controlId} />
          </TabsContent>
        </Tabs>
      )}
      <ControlDrawer controlId={controlId} assessmentId={activeTab === "assessments" ? selected : null} onClose={() => setControlId(null)} onChanged={() => { as.reload(); setDetailTick((t) => t + 1); }} />
      <NewAssessment open={creating} onOpenChange={setCreating} frameworks={frameworks} onCreated={(id) => { setCreating(false); as.reload(); fw.reload(); update({ assessment: id, tab: "assessments", version: null }); }} />
    </>
  );
}

function AssessmentList({ rows, selected, onSelect }: { rows: AssessmentRow[]; selected: string | null; onSelect: (id: string) => void }) {
  return (
    <ul className="flex gap-2 overflow-x-auto pb-1 xl:flex-col xl:overflow-visible" aria-label="Assessments" data-testid="assessment-list">
      {rows.map((a) => (
        <li key={a.id} className="min-w-[260px] xl:min-w-0">
          <button onClick={() => onSelect(a.id)} aria-current={a.id === selected ? "true" : undefined}
            className={cn("w-full rounded-xl border bg-panel p-3 text-left transition-colors cursor-pointer", a.id === selected ? "border-accent/50 ring-2 ring-accent/15" : "border-border hover:border-border-strong")}>
            <p className="truncate text-sm font-semibold">{a.name}</p>
            <p className="mt-0.5 truncate text-xs text-fg-muted">{a.framework_name} · v{a.version_no}{a.scope_name ? ` · ${a.scope_name}` : " · whole estate"}</p>
            <SegmentBar label={`${a.name} outcomes`} className="mt-2" segments={outcomeSegments(a.rollup)} />
            <p className="mt-1.5 text-[11px] tabular-nums text-fg-muted">{a.rollup.pctAssessed}% assessed{a.rollup.pctPass != null ? ` · ${a.rollup.pctPass}% pass` : ""} · {a.rollup.total} controls</p>
          </button>
        </li>
      ))}
    </ul>
  );
}

function AssessmentDetailView({ id, refreshKey, onSelectControl, selectedControl }: { id: string; refreshKey: number; onSelectControl: (id: string) => void; selectedControl: string | null }) {
  const { data, error, loading, reload } = useApi<AssessmentDetail>(`/api/assessments/${id}`);
  const [filter, setFilter] = React.useState("");
  const [outcomeFilter, setOutcomeFilter] = React.useState("");
  // Refresh rollups whenever the control drawer records a change.
  React.useEffect(() => { if (refreshKey) reload(); }, [refreshKey, reload]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <Skeleton className="h-96" />;
  if (!data) return null;
  const a = data.assessment, o = data.overall;
  const rollups = new Map(data.sections.map((s) => [s.id, s.rollup]));
  const top = data.sections.filter((s) => s.depth === 0);
  const filteredTree = outcomeFilter ? filterTree(data.tree, outcomeFilter) : data.tree;
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="min-w-0 space-y-4" data-testid="assessment-detail">
      <Card>
        <CardHeader title={a.name} description={<>{a.framework_name} · version {a.version_no} · {a.scope_name ? <>scoped to <Link className="text-accent hover:underline" href={`/estate/inventory?entity=${a.scope_entity_id}`}>{a.scope_name}</Link></> : "whole estate"} · created {fmtDate(a.created_at)}</>}
          action={<Button asChild size="sm" variant="ghost"><Link href={`/reports/assessments?assessment=${a.id}`}><FileText />Report</Link></Button>} />
        <CardBody>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="Controls" value={o.total} hint={`${data.sections.length} sections`} />
            <StatTile label="Assessed" value={`${o.pctAssessed}%`} hint={`${o.assessed} of ${o.total}`} />
            <StatTile label="Pass among assessed" value={o.pctPass == null ? "—" : `${o.pctPass}%`} tone={o.pctPass != null && o.pctPass >= 80 ? "ok" : o.pctPass != null && o.pctPass < 50 ? "critical" : undefined} hint="Excludes not applicable" />
            <StatTile label="Fail / partial" value={`${o.counts.fail} / ${o.counts.partial}`} tone={o.counts.fail ? "critical" : undefined} hint={`${o.counts.unable_to_verify} unable to verify`} />
          </div>
          <div className="mt-4">
            <SegmentBar label="Framework outcomes" className="h-2.5" segments={outcomeSegments(o)} />
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Outcome legend">
              {OUTCOME_ORDER.map((k) => (
                <li key={k}><button onClick={() => setOutcomeFilter(outcomeFilter === k ? "" : k)} aria-pressed={outcomeFilter === k} className={cn("inline-flex items-center gap-1.5 rounded px-1 cursor-pointer", outcomeFilter === k ? "bg-accent-soft text-fg" : "text-fg-muted hover:text-fg")}>
                  <span className="size-2 rounded-sm" style={{ background: `hsl(var(--${OUTCOME_META[k].color}))` }} aria-hidden />{OUTCOME_LABELS[k]} <span className="font-medium tabular-nums text-fg">{o.counts[k]}</span>
                </button></li>
              ))}
            </ul>
          </div>
        </CardBody>
      </Card>

      {top.length > 0 && (
        <Card>
          <CardHeader title="Outcomes by section" description="Every section rolls up its subsections and controls." />
          <CardBody><SectionChart sections={top} /></CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title="Framework browser" description="Select a control to review evidence and record a decision."
          action={outcomeFilter ? <Badge tone="accent">{OUTCOME_LABELS[outcomeFilter as ControlOutcome]}<button aria-label="Clear outcome filter" className="cursor-pointer" onClick={() => setOutcomeFilter("")}><X className="size-3" /></button></Badge> : undefined} />
        <CardBody>
          <div className="relative mb-3 max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
            <Input aria-label="Filter controls" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by control ID or text…" className="pl-8" data-testid="control-filter" />
          </div>
          <FrameworkTree roots={filteredTree} unsectioned={outcomeFilter ? data.unsectioned.filter((c) => c.outcome === outcomeFilter) : data.unsectioned} onSelectControl={onSelectControl} selectedControl={selectedControl} filter={filter} rollups={rollups} />
        </CardBody>
      </Card>

      <Card className="overflow-x-auto">
        <CardHeader title="Section rollups" />
        <table className="w-full min-w-[620px] text-sm" data-testid="section-rollups">
          <thead className="border-b border-border bg-bg-subtle/60 text-left text-xs text-fg-muted"><tr><th className="px-3 py-2 font-medium">Section</th><th className="px-3 py-2 font-medium">Distribution</th><th className="px-3 py-2 text-right font-medium">Controls</th><th className="px-3 py-2 text-right font-medium">Assessed</th><th className="px-3 py-2 text-right font-medium">Pass</th></tr></thead>
          <tbody>
            {data.sections.map((s) => (
              <tr key={s.id} className="border-b border-border last:border-0">
                <td className="px-3 py-2" style={{ paddingLeft: 12 + s.depth * 16 }}><span className="font-mono text-xs text-fg-muted">{s.originalId}</span> <span className={s.depth === 0 ? "font-medium" : ""}>{s.title}</span></td>
                <td className="w-48 px-3 py-2"><SegmentBar label={`${s.title} outcomes`} segments={outcomeSegments(s.rollup)} /></td>
                <td className="px-3 py-2 text-right tabular-nums">{s.rollup.total}</td>
                <td className="px-3 py-2 text-right tabular-nums">{s.rollup.pctAssessed}%</td>
                <td className="px-3 py-2 text-right tabular-nums">{s.rollup.pctPass == null ? "—" : `${s.rollup.pctPass}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </motion.div>
  );
}

function filterTree(nodes: TreeSection[], outcome: string): TreeSection[] {
  return nodes.map((n) => ({ ...n, children: filterTree(n.children, outcome), controls: n.controls.filter((c) => (c.outcome ?? "not_assessed") === outcome) }))
    .filter((n) => n.controls.length || n.children.length);
}

function SectionChart({ sections }: { sections: AssessmentDetail["sections"] }) {
  const option = (c: ChartColors) => ({
    grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: c.border, opacity: 0.25 } } },
    xAxis: { type: "value", minInterval: 1, ...axisStyle(c) },
    yAxis: { type: "category", inverse: true, data: sections.map((s) => `${s.originalId} ${s.title.length > 28 ? s.title.slice(0, 27) + "…" : s.title}`), ...axisStyle(c), splitLine: { show: false } },
    series: OUTCOME_ORDER.map((o) => ({ name: OUTCOME_LABELS[o], type: "bar", stack: "o", barWidth: 14, data: sections.map((s) => s.rollup.counts[o] || null),
      itemStyle: { color: (c as any)[OUTCOME_META[o].color] ?? c["border-strong"], borderColor: c.panel, borderWidth: 1, borderRadius: 2 } })),
  });
  return <Chart label="Control outcomes per top-level section" height={Math.max(140, sections.length * 30 + 30)} option={option} />;
}

function Registry({ frameworks, versionId, onBrowse, onSelectControl, selectedControl }: { frameworks: Framework[]; versionId: string | null; onBrowse: (v: string) => void; onSelectControl: (id: string) => void; selectedControl: string | null }) {
  const [diffFor, setDiffFor] = React.useState<Framework | null>(null);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 lg:grid-cols-2 [&>*]:min-w-0" data-testid="framework-registry">
        {frameworks.map((f) => (
          <Card key={f.id} className="p-4" data-testid="framework-card">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><h3 className="truncate text-sm font-semibold">{f.name}</h3>{f.description && <p className="mt-0.5 line-clamp-2 text-xs text-fg-muted">{f.description}</p>}</div>
              {f.current && <Badge tone="accent">v{f.current.version_no}</Badge>}
            </div>
            {f.current && (
              <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-md bg-bg-subtle/70 py-1.5"><dt className="text-[10px] text-fg-muted">Sections</dt><dd className="text-sm font-semibold tabular-nums">{f.current.section_count}</dd></div>
                <div className="rounded-md bg-bg-subtle/70 py-1.5"><dt className="text-[10px] text-fg-muted">Controls</dt><dd className="text-sm font-semibold tabular-nums">{f.current.control_count}</dd></div>
                <div className="rounded-md bg-bg-subtle/70 py-1.5"><dt className="text-[10px] text-fg-muted">Assessments</dt><dd className="text-sm font-semibold tabular-nums">{f.current.assessment_count}</dd></div>
              </dl>
            )}
            {f.current?.document_id && <p className="mt-2 flex items-center gap-1.5 text-xs text-fg-muted"><FileText className="size-3.5" />Imported from <Link href={`/estate/evidence?document=${f.current.document_id}`} className="truncate text-accent hover:underline">{f.current.document_name}</Link>{f.current.document_version ? ` (doc v${f.current.document_version})` : ""}</p>}
            <ul className="mt-3 divide-y divide-border rounded-lg border border-border text-sm" aria-label={`${f.name} versions`}>
              {f.versions.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <History className="size-3.5 text-fg-subtle" aria-hidden /><span className="font-medium">Version {v.version_no}</span><StatusBadge status={v.status === "active" ? "confirmed" : "stale"} label={titleCase(v.status)} />
                  <span className="text-xs text-fg-muted">{fmtDate(v.imported_at)} · {v.section_count} sections · {v.control_count} controls</span>
                  <Button size="sm" variant={versionId === v.id ? "primary" : "ghost"} className="ml-auto" onClick={() => onBrowse(v.id)} data-testid="browse-version"><ListTree />Browse</Button>
                </li>
              ))}
            </ul>
            {f.versions.length > 1 && <Button size="sm" className="mt-3" onClick={() => setDiffFor(f)} data-testid="compare-versions"><GitCompare />Compare versions</Button>}
          </Card>
        ))}
      </div>
      {versionId && <VersionBrowser versionId={versionId} onSelectControl={onSelectControl} selectedControl={selectedControl} />}
      {diffFor && <DiffModal framework={diffFor} onClose={() => setDiffFor(null)} />}
    </div>
  );
}

function VersionBrowser({ versionId, onSelectControl, selectedControl }: { versionId: string; onSelectControl: (id: string) => void; selectedControl: string | null }) {
  const { data, error, loading, reload } = useApi<{ version: any; source: any; sectionCount: number; controlCount: number; depth: number; roots: TreeSection[]; unsectioned: any[] }>(`/api/frameworks/versions/${versionId}`);
  const [filter, setFilter] = React.useState("");
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <Skeleton className="h-64" />;
  if (!data) return null;
  return (
    <Card data-testid="version-browser">
      <CardHeader title={`${data.version.framework_name} · version ${data.version.version_no}`} description={`${data.sectionCount} sections · ${data.controlCount} controls · ${data.depth} level(s) deep${data.source ? ` · from ${data.source.file_name}` : ""}`} />
      <CardBody>
        <div className="relative mb-3 max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
          <Input aria-label="Filter controls" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by control ID or text…" className="pl-8" />
        </div>
        {data.controlCount === 0 ? <p className="text-sm text-fg-muted">This version has no controls.</p> : <FrameworkTree roots={data.roots} unsectioned={data.unsectioned} onSelectControl={onSelectControl} selectedControl={selectedControl} filter={filter} />}
      </CardBody>
    </Card>
  );
}

interface Diff { from: { versionNo: number }; to: { versionNo: number }; sections: DiffPart; controls: DiffPart }
interface DiffPart { added: any[]; removed: any[]; changed: { originalId: string; before: any; after: any; fields: string[] }[]; unchanged: number }

function DiffModal({ framework, onClose }: { framework: Framework; onClose: () => void }) {
  const sorted = [...framework.versions].sort((a, b) => a.version_no - b.version_no);
  const [from, setFrom] = React.useState(sorted[sorted.length - 2]?.id ?? "");
  const [to, setTo] = React.useState(sorted[sorted.length - 1]?.id ?? "");
  const { data, error, loading, reload } = useApi<Diff>(from && to && from !== to ? `/api/frameworks/${framework.id}/diff?from=${from}&to=${to}` : null);
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Compare ${framework.name}`} description="Sections and controls matched by their original identifiers." footer={<Button size="sm" onClick={onClose}>Close</Button>}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select aria-label="From version" value={from} onChange={(e) => setFrom(e.target.value)}>{sorted.map((v) => <option key={v.id} value={v.id}>Version {v.version_no}</option>)}</Select>
        <span className="text-xs text-fg-muted">→</span>
        <Select aria-label="To version" value={to} onChange={(e) => setTo(e.target.value)}>{sorted.map((v) => <option key={v.id} value={v.id}>Version {v.version_no}</option>)}</Select>
      </div>
      <div className="max-h-[55vh] overflow-y-auto" data-testid="version-diff">
        {from === to ? <p className="text-sm text-fg-muted">Choose two different versions.</p> : error ? <ErrorState message={error} onRetry={reload} /> : loading || !data ? <Skeleton className="h-40" /> : (
          <div className="space-y-4">
            <DiffSection title="Sections" part={data.sections} label={(x) => `${x.original_id} ${x.title}`} />
            <DiffSection title="Controls" part={data.controls} label={(x) => `${x.original_id} ${x.title}`} />
          </div>
        )}
      </div>
    </Modal>
  );
}

function DiffSection({ title, part, label }: { title: string; part: DiffPart; label: (x: any) => string }) {
  return (
    <section>
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">{title} · +{part.added.length} −{part.removed.length} ~{part.changed.length} · {part.unchanged} unchanged</h3>
      <ul className="space-y-1 text-sm">
        {part.added.map((x) => <li key={"a" + x.original_id} className="rounded bg-ok/10 px-2 py-1"><span className="mr-1.5 font-mono text-ok">+</span>{label(x)}</li>)}
        {part.removed.map((x) => <li key={"r" + x.original_id} className="rounded bg-critical/10 px-2 py-1"><span className="mr-1.5 font-mono text-critical">−</span>{label(x)}</li>)}
        {part.changed.map((x) => (
          <li key={"c" + x.originalId} className="rounded bg-medium/10 px-2 py-1">
            <span className="mr-1.5 font-mono text-medium">~</span><span className="font-mono text-xs">{x.originalId}</span> {x.fields.join(", ")} changed
            {x.fields.includes("title") && <p className="text-xs text-fg-muted"><s>{x.before.title}</s> → {x.after.title}</p>}
          </li>
        ))}
        {!part.added.length && !part.removed.length && !part.changed.length && <li className="text-xs text-fg-muted">No differences.</li>}
      </ul>
    </section>
  );
}

function NewAssessment({ open, onOpenChange, frameworks, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; frameworks: Framework[]; onCreated: (id: string) => void }) {
  const versions = frameworks.flatMap((f) => f.versions.map((v) => ({ ...v, framework: f.name })));
  const [versionId, setVersionId] = React.useState("");
  const [name, setName] = React.useState("");
  const [scope, setScope] = React.useState<{ id: string; title: string; subtitle: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => { if (open) { const v = frameworks[0]?.current; setVersionId(v?.id ?? ""); setName(""); setScope(null); setErr(null); } }, [open, frameworks]);
  const fwName = versions.find((v) => v.id === versionId)?.framework;
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="New assessment" description="Assess a framework version for the whole estate or a single scope (e.g. an application)."
      footer={<><Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button size="sm" variant="primary" form="new-assessment-form" type="submit" disabled={busy || !versionId} data-testid="create-assessment">Create assessment</Button></>}>
      <form id="new-assessment-form" className="space-y-3" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(null);
        try {
          const r = await api<{ id: string }>("/api/assessments", { method: "POST", json: { frameworkVersionId: versionId, name: name.trim() || `${fwName}${scope ? ` — ${scope.title}` : ""} assessment`, scopeEntityId: scope?.id ?? null } });
          onCreated(r.id);
        } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
      }}>
        <div><Label htmlFor="na-version">Framework version</Label>
          <Select id="na-version" className="w-full" value={versionId} onChange={(e) => setVersionId(e.target.value)} data-testid="assessment-version">
            {versions.map((v) => <option key={v.id} value={v.id}>{v.framework} · version {v.version_no}{v.status !== "active" ? ` (${v.status})` : ""} · {v.control_count} controls</option>)}
          </Select>
        </div>
        <div><Label htmlFor="na-name">Name</Label><Input id="na-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={`${fwName ?? "Framework"}${scope ? ` — ${scope.title}` : ""} assessment`} data-testid="assessment-name" /></div>
        <div><Label>Scope (optional)</Label>
          {scope ? <div className="flex items-center gap-2 rounded-md border border-border bg-bg-subtle px-2 py-1.5 text-sm"><span className="flex-1 truncate">{scope.title}</span><span className="text-xs text-fg-subtle">{scope.subtitle}</span><button type="button" aria-label="Clear scope" className="cursor-pointer" onClick={() => setScope(null)}><X className="size-3.5" /></button></div>
            : <EntityPicker onPick={setScope} placeholder="Whole estate — or search an application…" />}
        </div>
        {err && <p role="alert" className="text-sm text-critical">{err}</p>}
        <p className="text-xs text-fg-muted">Every control starts as “Not assessed”. Engine suggestions are shown alongside but never set outcomes. Shared controls inherit existing decisions.</p>
      </form>
    </Modal>
  );
}
