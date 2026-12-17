"use client";
import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, ArrowUpRight, CalendarClock, Download, Map, RefreshCw, Search, User, Zap } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/drawer";
import { Input, Label, Select } from "@/components/ui/inputs";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/estate/page-skeleton";
import { useQueryParam } from "@/components/estate/use-query-param";
import { api, useApi } from "@/lib/use-api";
import { cn, fmtDate, fmtRelative, titleCase } from "@/lib/utils";
import { useCanGenerate } from "./report-actions";

type Phase = "immediate" | "q1" | "q2" | "q3" | "q4";
interface Item {
  id: string; phase: Phase; theme: string; title: string; owner: string | null; target_date: string; acceptance_criteria: string;
  source_type: "finding" | "tech_debt" | "gap"; source_id: string; source_ref: string; priority_score: number; rationale: string; domain: string;
  severity: string; sla_due_at: string | null; override_reason: string | null; generated_at: string; source_status: string | null;
  details: { status: string; entities: { id: string; name: string; type: string }[]; businessImpact: string | null; confidence?: number };
}
interface Roadmap { year: number; generatedAt: string | null; phases: { id: Phase; label: string; theme: string; start: string | null; end: string; count: number }[]; items: Item[] }

const SOURCE_LABEL: Record<Item["source_type"], string> = { finding: "Finding", tech_debt: "Technical debt", gap: "Evidence gap" };
const PHASE_ACCENT: Record<Phase, string> = { immediate: "bg-critical", q1: "bg-high", q2: "bg-accent", q3: "bg-low", q4: "bg-ok" };
const SEVERITIES = ["critical", "high", "medium", "low", "info"];

export function sourceHref(i: Pick<Item, "source_type" | "source_id" | "details">) {
  if (i.source_type === "finding") return `/security/findings?finding=${i.source_id}`;
  if (i.source_type === "tech_debt") return `/security/debt?debt=${i.source_id}`;
  const e = i.details.entities[0];
  return e ? `/estate/inventory?entity=${e.id}` : "/estate/evidence?tab=gaps";
}

export function RoadmapView() {
  const { data, error, loading, reload, setData } = useApi<Roadmap>("/api/roadmap");
  const canGenerate = useCanGenerate();
  const [itemId, setItemId] = useQueryParam("item");
  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [f, setF] = React.useState({ q: "", source: "", severity: "", theme: "", overrides: false });

  const regenerate = async () => {
    setBusy(true); setActionError(null); setNotice(null);
    try {
      const r = await api<{ items: number; removed: number; roadmap: Roadmap }>("/api/roadmap", { method: "POST" });
      setData(r.roadmap);
      setNotice(`Roadmap regenerated: ${r.items} item${r.items === 1 ? "" : "s"}${r.removed ? `, ${r.removed} no longer qualifying removed` : ""}.`);
    } catch (e) { setActionError((e as Error).message); }
    finally { setBusy(false); }
  };

  const items = React.useMemo(() => (data?.items ?? []).filter((i) =>
    (!f.q || `${i.title} ${i.owner ?? ""} ${i.source_ref} ${i.domain}`.toLowerCase().includes(f.q.toLowerCase())) &&
    (!f.source || i.source_type === f.source) && (!f.severity || i.severity === f.severity) && (!f.theme || i.theme === f.theme) && (!f.overrides || i.override_reason)), [data, f]);
  const selected = data?.items.find((i) => i.id === itemId) ?? null;
  const themes = [...new Set((data?.items ?? []).map((i) => i.theme))];
  const filtered = items.length !== (data?.items.length ?? 0);

  const header = (
    <PageHeader eyebrow="Reports" title={`Remediation roadmap ${data?.year ?? ""}`.trim()}
      description="Generated from confirmed findings, proposed risks, technical debt and evidence gaps, weighted by business criticality. Critical risks and remediation SLAs always override quarterly planning."
      actions={<>
        <ExportMenu />
        {canGenerate && <Button variant="primary" size="sm" onClick={regenerate} disabled={busy} data-testid="roadmap-regenerate"><RefreshCw className={cn(busy && "animate-spin")} />{busy ? "Regenerating…" : "Regenerate"}</Button>}
      </>} />
  );

  if (error) return <>{header}<ErrorState message={error} onRetry={reload} /></>;
  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;

  return (
    <div data-testid="roadmap-view">
      {header}
      {actionError && <p role="alert" className="mb-3 rounded-lg border border-critical/30 bg-critical/10 px-3 py-2 text-[13px] text-critical">{actionError}</p>}
      {notice && <p role="status" className="mb-3 rounded-lg border border-ok/30 bg-ok/10 px-3 py-2 text-[13px] text-ok">{notice}</p>}
      {data.items.length === 0 ? (
        <EmptyState icon={Map} title={data.generatedAt ? "Nothing to plan" : "Roadmap not generated yet"}
          description={data.generatedAt ? "There are no open findings, technical debt or evidence gaps to schedule." : canGenerate ? "Generate the roadmap from current findings, technical debt and evidence gaps. It can be regenerated at any time; items keep their identity by source." : "An analyst needs to generate the roadmap from current findings, technical debt and evidence gaps."}
          action={canGenerate ? <Button variant="primary" size="sm" onClick={regenerate} disabled={busy}><RefreshCw />Generate roadmap</Button> : undefined} />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-2" role="search" aria-label="Filter roadmap items">
            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" aria-hidden />
              <Input aria-label="Search roadmap" placeholder="Search title, owner, ref…" className="pl-8" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
            </div>
            <Select aria-label="Filter by source" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
              <option value="">All sources</option>{Object.entries(SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
            <Select aria-label="Filter by severity" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>
              <option value="">All severities</option>{SEVERITIES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
            </Select>
            <Select aria-label="Filter by theme" value={f.theme} onChange={(e) => setF({ ...f, theme: e.target.value })}>
              <option value="">All themes</option>{themes.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
            <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-border px-2.5 text-xs text-fg-muted has-[:checked]:border-accent/50 has-[:checked]:text-fg">
              <input type="checkbox" className="accent-[hsl(var(--accent))]" checked={f.overrides} onChange={(e) => setF({ ...f, overrides: e.target.checked })} />Overrides only
            </label>
            {filtered && <Button size="sm" variant="ghost" onClick={() => setF({ q: "", source: "", severity: "", theme: "", overrides: false })}>Clear filters</Button>}
            <span className="ml-auto text-xs text-fg-subtle">{items.length} of {data.items.length} items{data.generatedAt ? ` · generated ${fmtRelative(data.generatedAt)}` : ""}</span>
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5" data-testid="roadmap-lanes">
            {data.phases.map((p, pi) => {
              const lane = items.filter((i) => i.phase === p.id);
              return (
                <motion.section key={p.id} aria-labelledby={`lane-${p.id}`} data-testid={`lane-${p.id}`}
                  initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: pi * 0.05, duration: 0.3 }}
                  className="flex min-w-0 flex-col rounded-xl border border-border bg-bg-subtle/40">
                  <header className="border-b border-border px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className={cn("size-2 rounded-full", PHASE_ACCENT[p.id])} aria-hidden />
                      <h2 id={`lane-${p.id}`} className="text-sm font-semibold">{p.label}</h2>
                      <span className="ml-auto rounded-md bg-panel px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-fg-muted">{lane.length}</span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-fg-muted">{p.theme}</p>
                    <p className="text-[11px] text-fg-subtle">{p.start ? `${fmtDate(p.start)} – ${fmtDate(p.end)}` : `Now – ${fmtDate(p.end)}`}</p>
                  </header>
                  <ul className="flex flex-col gap-2 p-2 xl:max-h-[70vh] xl:overflow-y-auto scrollbar-thin">
                    <AnimatePresence initial={false}>
                      {lane.map((i) => (
                        <motion.li key={i.id} layout initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: 0.18 }}>
                          <button type="button" onClick={() => setItemId(i.id)} data-testid="roadmap-item"
                            className="w-full cursor-pointer rounded-lg border border-border bg-panel p-2.5 text-left shadow-[0_1px_2px_hsl(var(--shadow)/0.04)] transition-colors hover:border-accent/40 focus-visible:border-accent">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <SeverityBadge severity={i.severity} />
                              <span className="font-mono text-[11px] text-fg-subtle">{i.source_ref}</span>
                              <span className="ml-auto text-[11px] font-semibold tabular-nums text-fg-muted" title="Priority score">{i.priority_score}</span>
                            </div>
                            <p className="mt-1.5 line-clamp-2 text-[13px] font-medium leading-snug">{i.title.replace(`${i.source_ref}: `, "")}</p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-fg-muted">
                              <span className="inline-flex items-center gap-1"><CalendarClock className="size-3" aria-hidden />{fmtDate(i.target_date)}</span>
                              <span className="inline-flex min-w-0 items-center gap-1"><User className="size-3" aria-hidden /><span className="truncate">{i.owner ?? "Unassigned"}</span></span>
                              {i.override_reason && <span title={i.override_reason} className="inline-flex items-center gap-0.5 font-medium text-critical"><Zap className="size-3" aria-hidden />Override</span>}
                            </div>
                          </button>
                        </motion.li>
                      ))}
                    </AnimatePresence>
                    {lane.length === 0 && <li className="px-2 py-6 text-center text-xs text-fg-subtle">{filtered ? "No items match the filters." : "No items in this phase."}</li>}
                  </ul>
                </motion.section>
              );
            })}
          </div>
        </>
      )}
      <ItemDrawer item={selected} onClose={() => setItemId(null)} />
    </div>
  );
}

function ExportMenu() {
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Export roadmap">
      <span className="mr-1 hidden text-xs text-fg-subtle sm:inline">Export</span>
      {[["pdf", "PDF"], ["xlsx", "Excel"], ["html", "HTML"], ["csv", "CSV"], ["json", "JSON"]].map(([f, l]) => (
        <Button key={f} asChild size="sm" variant="secondary"><a href={`/api/roadmap/export?format=${f}`} download data-testid={`roadmap-export-${f}`} aria-label={`Export roadmap as ${l}`}>{f === "pdf" && <Download />}{l}</a></Button>
      ))}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt className="text-[11px] font-medium uppercase tracking-wide text-fg-subtle">{label}</dt><dd className="mt-0.5 text-[13px]">{children}</dd></div>;
}

function ItemDrawer({ item, onClose }: { item: Item | null; onClose: () => void }) {
  return (
    <Drawer open={!!item} onOpenChange={(o) => !o && onClose()} title={item?.title ?? "Roadmap item"} description={item ? `${item.theme} · ${SOURCE_LABEL[item.source_type]} ${item.source_ref}` : undefined}
      footer={item && <Button asChild variant="primary" size="sm"><Link href={sourceHref(item)} data-testid="roadmap-source-link">Open source {SOURCE_LABEL[item.source_type].toLowerCase()}<ArrowUpRight /></Link></Button>}>
      {item && (
        <div className="space-y-5" data-testid="roadmap-item-drawer">
          <div className="flex flex-wrap gap-1.5"><SeverityBadge severity={item.severity} />{item.source_status && <StatusBadge status={item.source_status} />}<Badge>{titleCase(item.domain)}</Badge></div>
          {item.override_reason && (
            <div className="flex gap-2 rounded-lg border border-critical/30 bg-critical/10 px-3 py-2 text-[13px] text-critical"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /><span><span className="font-semibold">Planning override.</span> {item.override_reason}</span></div>
          )}
          <dl className="grid grid-cols-2 gap-4">
            <Field label="Target date">{fmtDate(item.target_date)}</Field>
            <Field label="Owner">{item.owner ?? <span className="text-fg-subtle">Unassigned</span>}</Field>
            <Field label="Priority score"><span className="font-semibold tabular-nums">{item.priority_score}</span></Field>
            <Field label="Remediation SLA">{item.sla_due_at ? fmtDate(item.sla_due_at) : <span className="text-fg-subtle">None</span>}</Field>
            {item.details.businessImpact && <Field label="Business impact">{titleCase(item.details.businessImpact)}</Field>}
            {item.details.confidence != null && <Field label="Confidence">{Math.round(item.details.confidence * 100)}%</Field>}
          </dl>
          <section><h3 className="mb-1 text-xs font-semibold text-fg-muted">Priority rationale</h3><p className="text-[13px] leading-relaxed">{item.rationale}</p></section>
          <section><h3 className="mb-1 text-xs font-semibold text-fg-muted">Acceptance criteria</h3><p className="rounded-lg border border-border bg-bg-subtle/50 px-3 py-2 text-[13px] leading-relaxed">{item.acceptance_criteria}</p></section>
          {item.details.entities.length > 0 && (
            <section><h3 className="mb-1 text-xs font-semibold text-fg-muted">Affected entities</h3>
              <ul className="flex flex-wrap gap-1.5">{item.details.entities.map((e) => <li key={e.id}><Link href={`/estate/inventory?entity=${e.id}`} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:border-accent/40 hover:text-accent">{e.name}<span className="text-fg-subtle">{titleCase(e.type)}</span></Link></li>)}</ul>
            </section>
          )}
          <p className="text-[11.5px] text-fg-subtle">Source {SOURCE_LABEL[item.source_type].toLowerCase()} {item.source_ref} · generated {fmtDate(item.generated_at, true)}. Regenerating keeps this item’s identity by source.</p>
        </div>
      )}
    </Drawer>
  );
}
