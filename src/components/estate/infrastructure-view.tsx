"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "motion/react";
import type { ColumnDef } from "@tanstack/react-table";
import { Server, Share2 } from "lucide-react";
import { useApi } from "@/lib/use-api";
import { cn, titleCase } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { EntityDrawer } from "./entity-drawer";
import { EntityChip, EntityIcon, VerificationBadge, fmtValue, typeLabel } from "./entity-meta";
import { useQueryParam } from "./use-query-param";

interface Item {
  id: string; type: string; key: string; name: string; verificationStatus: string; covered: boolean; degree: number; dependents: number; appDependents: number; shared: boolean;
  conflicting: number; openGaps: number; observations: Record<string, Record<string, unknown>>; findings: { open: number; critical: number; high: number };
}

/** Posture badge derived from shared-contract observations (observed condition, not a policy verdict). */
function posture(obs: Item["observations"]): { label: string; tone: Tone }[] {
  const out: { label: string; tone: Tone }[] = [];
  for (const [contract, o] of Object.entries(obs ?? {})) {
    if (contract === "waf") { const m = String(o.mode ?? "unknown"); out.push({ label: `WAF ${titleCase(m)}`, tone: m === "enforced" ? "ok" : m === "monitoring_only" ? "medium" : m === "unknown" ? "neutral" : "low" }); }
    else if (contract === "certificates") { const b = String(o.bucket ?? "unknown"); out.push({ label: `Cert ${b === "expired" ? "expired" : b === "unknown" ? "unknown" : `${b} days`}`, tone: b === "expired" ? "critical" : b === "0-30" ? "high" : b === "31-60" ? "medium" : b === ">60" ? "ok" : "neutral" }); }
    else if (contract === "edge") { const c = o.covered; out.push({ label: c === true ? "Edge covered" : c === false ? "Edge gap" : "Edge unknown", tone: c === true ? "ok" : c === false ? "high" : "neutral" }); }
    else if (contract === "monitoring") { const l = String(o.lifecycle ?? o.state ?? "unknown"); out.push({ label: `Monitoring ${titleCase(l)}`, tone: l === "resolved" ? "ok" : l === "unknown" ? "neutral" : "medium" }); }
    else out.push({ label: `${titleCase(contract)}: ${fmtValue(Object.values(o)[0])}`, tone: "neutral" });
  }
  return out;
}

export function InfrastructureView() {
  const { data, error, loading, reload } = useApi<{ items: Item[] }>("/api/entities/infrastructure");
  const [entity, setEntity] = useQueryParam("entity");
  const [type, setType] = React.useState("");
  const [sharedOnly, setSharedOnly] = React.useState(false);
  const items = data?.items ?? [];
  const byType = React.useMemo(() => {
    const m = new Map<string, { n: number; shared: number }>();
    for (const i of items) { const v = m.get(i.type) ?? { n: 0, shared: 0 }; v.n++; if (i.shared) v.shared++; m.set(i.type, v); }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [items]);
  const rows = items.filter((i) => (!type || i.type === type) && (!sharedOnly || i.shared));

  const columns = React.useMemo<ColumnDef<Item, any>[]>(() => [
    { accessorKey: "name", header: "Component", cell: ({ row }) => <div className="flex items-center gap-2"><EntityChip type={row.original.type} name={row.original.name} className="font-medium" />{row.original.shared && <Badge tone="accent">Shared</Badge>}</div> },
    { id: "type", accessorFn: (i) => typeLabel(i.type), header: "Type" },
    { accessorKey: "appDependents", header: "Apps", cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span> },
    { accessorKey: "dependents", header: "Direct dependents", cell: ({ row }) => <DependentsBar n={row.original.dependents} max={Math.max(1, ...items.map((i) => i.dependents))} /> },
    { id: "posture", accessorFn: (i) => posture(i.observations).map((p) => p.label).join(" "), header: "Posture", enableSorting: false, cell: ({ row }) => {
      const p = posture(row.original.observations);
      return p.length ? <div className="flex flex-wrap gap-1">{p.map((b) => <Badge key={b.label} tone={b.tone}>{b.label}</Badge>)}</div> : <span className="text-xs text-fg-subtle">Not observed</span>;
    } },
    { id: "issues", accessorFn: (i) => i.findings.critical * 100 + i.findings.high * 10 + i.conflicting + i.openGaps, header: "Issues", cell: ({ row }) => {
      const i = row.original; const f = i.findings;
      if (!f.open && !i.conflicting && !i.openGaps) return <span className="text-xs text-fg-subtle">None</span>;
      return <div className="flex flex-wrap gap-1">
        {f.critical > 0 && <Badge tone="critical">{f.critical} critical</Badge>}{f.high > 0 && <Badge tone="high">{f.high} high</Badge>}
        {f.open - f.critical - f.high > 0 && <Badge>{f.open - f.critical - f.high} other</Badge>}
        {i.conflicting > 0 && <Badge tone="high">{i.conflicting} conflicting</Badge>}{i.openGaps > 0 && <Badge tone="medium">{i.openGaps} gap{i.openGaps > 1 ? "s" : ""}</Badge>}
      </div>;
    } },
    { id: "verification", accessorFn: (i) => i.verificationStatus, header: "Verification", cell: ({ getValue }) => <VerificationBadge status={getValue()} /> },
  ], [items]);

  return (
    <>
      <PageHeader eyebrow="Estate" title="Infrastructure" description="Dispatchers, CDN, WAF, DNS, hosting, platforms, environments and AEM tiers — with dependents and observed posture. Shared components are highlighted."
        actions={<Button asChild size="sm"><Link href="/estate/graph"><Share2 />View in graph</Link></Button>} />
      {error ? <ErrorState message={error} onRetry={reload} /> : loading && !data ? (
        <div className="space-y-3"><div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div><Skeleton className="h-80" /></div>
      ) : !items.length ? (
        <EmptyState icon={Server} title="No infrastructure discovered yet" description="Infrastructure appears once dispatcher, CDN, WAF, DNS or environment evidence has been processed." action={<Button asChild variant="primary" size="sm"><Link href="/overview/build">Build Estate Intelligence</Link></Button>} />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9">
            {byType.map(([t, v], i) => (
              <motion.button key={t} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }} onClick={() => setType(type === t ? "" : t)} aria-pressed={type === t}
                className={cn("rounded-xl border bg-panel p-3 text-left transition-colors cursor-pointer", type === t ? "border-accent ring-2 ring-accent/15" : "border-border hover:border-border-strong")}>
                <p className="flex items-center gap-1.5 text-xs text-fg-muted"><EntityIcon type={t} className="size-3.5" />{typeLabel(t)}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{v.n}</p>
                <p className="text-[11px] text-fg-subtle">{v.shared ? `${v.shared} shared` : "none shared"}</p>
              </motion.button>
            ))}
          </div>
          <DataTable testId="infrastructure-table" data={rows} columns={columns} getRowId={(i) => i.id} onRowClick={(i) => setEntity(i.id)} searchPlaceholder="Search infrastructure…"
            initialSorting={[{ id: "dependents", desc: true }]}
            toolbar={<label className="flex items-center gap-2 text-xs text-fg-muted"><input type="checkbox" checked={sharedOnly} onChange={(e) => setSharedOnly(e.target.checked)} className="accent-[hsl(var(--accent))]" />Shared only</label>} />
        </>
      )}
      <EntityDrawer entityId={entity} onClose={() => setEntity(null)} onSelectEntity={setEntity} />
    </>
  );
}

function DependentsBar({ n, max }: { n: number; max: number }) {
  return (
    <span className="inline-flex items-center gap-2 tabular-nums">
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-border" aria-hidden><span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round((n / max) * 100)}%` }} /></span>{n}
    </span>
  );
}
