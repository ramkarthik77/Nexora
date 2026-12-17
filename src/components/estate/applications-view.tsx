"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "motion/react";
import type { ColumnDef } from "@tanstack/react-table";
import { AppWindow, GitBranch, Globe, LayoutGrid, Plug, Rows3, Search, Users } from "lucide-react";
import { useApi } from "@/lib/use-api";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import { Input, Select } from "@/components/ui/inputs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { EntityDrawer } from "./entity-drawer";
import { VerificationBadge } from "./entity-meta";
import { useQueryParam } from "./use-query-param";

interface Ref { id: string; name: string; type: string }
interface App {
  id: string; key: string; name: string; verificationStatus: string; baid: string | null; owners: Ref[]; platforms: Ref[]; environments: Ref[];
  websites: number; domains: number; repositories: Ref[]; integrations: number; infrastructure: Ref[];
  findings: Record<"critical" | "high" | "medium" | "low" | "info", number>; openFindings: number; openGaps: number; conflictingRelationships: number;
  coverage: { covered: number; total: number };
}

const pct = (c: { covered: number; total: number }) => (c.total ? Math.round((c.covered / c.total) * 100) : 0);
const riskScore = (a: App) => a.findings.critical * 1000 + a.findings.high * 100 + a.findings.medium * 10 + a.findings.low;

export function ApplicationsView() {
  const { data, error, loading, reload } = useApi<{ applications: App[] }>("/api/entities/applications");
  const [entity, setEntity] = useQueryParam("entity");
  const [term, setTerm] = React.useState("");
  const [sort, setSort] = React.useState("risk");
  const [view, setView] = React.useState<"cards" | "table">("cards");
  const apps = React.useMemo(() => {
    const t = term.trim().toLowerCase();
    const list = (data?.applications ?? []).filter((a) => !t || [a.name, a.key, a.baid ?? "", ...a.owners.map((o) => o.name), ...a.platforms.map((p) => p.name)].some((s) => s.toLowerCase().includes(t)));
    return [...list].sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "coverage" ? pct(a.coverage) - pct(b.coverage) : sort === "websites" ? b.websites - a.websites : riskScore(b) - riskScore(a) || a.name.localeCompare(b.name));
  }, [data, term, sort]);

  const columns = React.useMemo<ColumnDef<App, any>[]>(() => [
    { accessorKey: "name", header: "Application", cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
    { accessorKey: "baid", header: "BAID", cell: ({ row }) => <span className="font-mono text-xs">{row.original.baid ?? "—"}</span> },
    { id: "owners", accessorFn: (a) => a.owners.map((o) => o.name).join(", "), header: "Owners", cell: ({ getValue }) => getValue() || <Badge tone="medium">Missing owner</Badge> },
    { id: "platform", accessorFn: (a) => a.platforms.map((p) => p.name).join(", "), header: "Platform" },
    { id: "envs", accessorFn: (a) => a.environments.length, header: "Envs" },
    { accessorKey: "websites", header: "Websites" },
    { id: "repos", accessorFn: (a) => a.repositories.length, header: "Repos" },
    { id: "risk", accessorFn: riskScore, header: "Open findings", cell: ({ row }) => <SeverityStrip f={row.original.findings} /> },
    { id: "coverage", accessorFn: (a) => pct(a.coverage), header: "Coverage", cell: ({ row }) => <CoverageMeter c={row.original.coverage} /> },
  ], []);

  return (
    <>
      <PageHeader eyebrow="Estate" title="Applications" description="Application-centric view: ownership, platform, environments, websites, repositories, open risk and evidence coverage." />
      {error ? <ErrorState message={error} onRetry={reload} /> : loading && !data ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-48" />)}</div>
      ) : !data?.applications.length ? (
        <EmptyState icon={AppWindow} title="No applications discovered yet" description="Applications appear once evidence such as an application inventory or architecture document has been processed." action={<Button asChild variant="primary" size="sm"><Link href="/overview/build">Build Estate Intelligence</Link></Button>} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
              <Input aria-label="Search applications" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search name, BAID, owner, platform…" className="pl-8" />
            </div>
            {view === "cards" && <Select aria-label="Sort applications" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="risk">Sort: highest risk</option><option value="coverage">Sort: lowest coverage</option><option value="websites">Sort: most websites</option><option value="name">Sort: name</option>
            </Select>}
            <div className="ml-auto inline-flex rounded-md border border-border p-0.5" role="group" aria-label="View">
              <button aria-pressed={view === "cards"} onClick={() => setView("cards")} className={cn("rounded p-1.5 cursor-pointer", view === "cards" ? "bg-bg-subtle text-fg" : "text-fg-muted")} aria-label="Card view"><LayoutGrid className="size-4" /></button>
              <button aria-pressed={view === "table"} onClick={() => setView("table")} className={cn("rounded p-1.5 cursor-pointer", view === "table" ? "bg-bg-subtle text-fg" : "text-fg-muted")} aria-label="Table view"><Rows3 className="size-4" /></button>
            </div>
          </div>
          {view === "table" ? (
            <DataTable testId="applications-table" data={apps} columns={columns} getRowId={(a) => a.id} onRowClick={(a) => setEntity(a.id)} searchPlaceholder="Filter table…" />
          ) : apps.length === 0 ? <EmptyState icon={Search} title="No matching applications" description="Try a different search term." /> : (
            <div data-testid="applications-grid" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {apps.map((a, i) => (
                <motion.button key={a.id} data-testid="application-card" onClick={() => setEntity(a.id)} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, delay: Math.min(i, 15) * 0.025 }}
                  className="group flex flex-col rounded-xl border border-border bg-panel p-4 text-left transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-md cursor-pointer">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold group-hover:text-accent">{a.name}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-fg-subtle">{a.baid ?? "No BAID recorded"}</p>
                    </div>
                    <VerificationBadge status={a.verificationStatus} />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1">
                    {a.platforms.map((p) => <Badge key={p.id} tone="accent">{p.name}</Badge>)}
                    {a.environments.slice(0, 4).map((e) => <Badge key={e.id}>{e.name}</Badge>)}
                    {!a.platforms.length && !a.environments.length && <span className="text-xs text-fg-subtle">Platform not documented</span>}
                  </div>
                  <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                    <Stat icon={Globe} label="Websites" value={a.websites} />
                    <Stat icon={GitBranch} label="Repos" value={a.repositories.length} />
                    <Stat icon={Plug} label="Integr." value={a.integrations} />
                    <Stat icon={Users} label="Owners" value={a.owners.length} warn={!a.owners.length} />
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3">
                    <SeverityStrip f={a.findings} />
                    <CoverageMeter c={a.coverage} />
                  </div>
                  {(a.openGaps > 0 || a.conflictingRelationships > 0) && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {a.openGaps > 0 && <Badge tone="medium">{a.openGaps} evidence gap{a.openGaps > 1 ? "s" : ""}</Badge>}
                      {a.conflictingRelationships > 0 && <Badge tone="high">{a.conflictingRelationships} conflicting link{a.conflictingRelationships > 1 ? "s" : ""}</Badge>}
                    </div>
                  )}
                </motion.button>
              ))}
            </div>
          )}
        </>
      )}
      <EntityDrawer entityId={entity} onClose={() => setEntity(null)} onSelectEntity={setEntity} />
    </>
  );
}

function Stat({ icon: I, label, value, warn }: { icon: React.ComponentType<{ className?: string }>; label: string; value: number; warn?: boolean }) {
  return (
    <div className="rounded-lg bg-bg-subtle px-1 py-1.5">
      <p className={cn("text-sm font-semibold tabular-nums", warn && "text-medium")}>{value}</p>
      <p className="flex items-center justify-center gap-1 text-[10px] text-fg-muted"><I className="size-3" />{label}</p>
    </div>
  );
}

export function SeverityStrip({ f }: { f: Record<string, number> }) {
  const items = (["critical", "high", "medium", "low"] as const).filter((s) => f[s] > 0);
  if (!items.length) return <span className="text-xs text-ok">No open findings</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1" aria-label={items.map((s) => `${f[s]} ${s}`).join(", ")}>
      {items.map((s) => (
        <span key={s} className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
          s === "critical" ? "border-critical/25 bg-critical/10 text-critical" : s === "high" ? "border-high/25 bg-high/10 text-high" : s === "medium" ? "border-medium/25 bg-medium/10 text-medium" : "border-low/25 bg-low/10 text-low")}>
          {f[s]} {s}
        </span>
      ))}
    </span>
  );
}

export function CoverageMeter({ c }: { c: { covered: number; total: number } }) {
  const p = pct(c);
  return (
    <span className="inline-flex items-center gap-1.5 text-xs tabular-nums text-fg-muted" title={`${c.covered} of ${c.total} related entities have complete evidence`}>
      <span className="h-1.5 w-14 overflow-hidden rounded-full bg-border" aria-hidden><span className={cn("block h-full rounded-full", p >= 80 ? "bg-ok" : p >= 50 ? "bg-medium" : "bg-high")} style={{ width: `${p}%` }} /></span>
      {p}%
    </span>
  );
}
