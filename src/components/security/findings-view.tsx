"use client";
import * as React from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Copy, ShieldAlert, X } from "lucide-react";
import { useApi } from "@/lib/use-api";
import { FINDING_SOURCE_KINDS, FINDING_STATUSES, SEVERITIES, SEVERITY_RANK, type Severity } from "@/lib/domain";
import { SECURITY_DOMAINS, SOURCE_KIND_LABELS } from "@/lib/security-domains";
import { titleCase } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/data-table";
import { SeverityBadge, StatusBadge, Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { useQueryParam } from "@/components/estate/use-query-param";
import { SlaBadge, SourceKindBadge } from "./common";
import { FindingDrawer } from "./finding-drawer";

interface Row {
  id: string; ref: string; title: string; domain: string; domain_label: string; severity: Severity; confidence: number; source_kind: string; status: string; owner: string | null; cve: string | null;
  sla_due_at: string | null; sla_state: string; duplicate_of: string | null; duplicate_of_ref: string | null; entity_count: number; evidence_count: number; duplicate_count: number; entity_names: string | null; last_seen_at: string;
}

export function FindingsView() {
  const { data, error, loading, reload } = useApi<{ findings: Row[] }>("/api/findings");
  const [findingId, setFindingId] = useQueryParam("finding");
  const [domain, setDomain] = useQueryParam("domain");
  const [hideDuplicates, setHideDuplicates] = React.useState(true);
  const domainMeta = domain ? SECURITY_DOMAINS.find((d) => d.id === domain) : null;
  const rows = React.useMemo(() => (data?.findings ?? []).filter((r) => (!hideDuplicates || !r.duplicate_of) &&
    (!domain || r.domain === domain || (domainMeta && (domainMeta.aliases.includes(r.domain.toLowerCase()) || domainMeta.id === r.domain.toLowerCase())))), [data, hideDuplicates, domain, domainMeta]);

  const columns = React.useMemo<ColumnDef<Row, any>[]>(() => [
    { accessorKey: "ref", header: "ID", cell: ({ row }) => <span className="whitespace-nowrap font-mono text-xs text-fg-muted">{row.original.ref}</span> },
    { accessorKey: "title", header: "Finding", cell: ({ row }) => (
      <div className="min-w-[220px] max-w-[420px]">
        <p className="truncate font-medium">{row.original.title}</p>
        <p className="truncate text-xs text-fg-muted">{row.original.entity_names ?? "No linked entity"}{row.original.cve ? ` · ${row.original.cve}` : ""}</p>
        {row.original.duplicate_of_ref && <p className="text-[11px] text-fg-subtle"><Copy className="mr-1 inline size-3" />Duplicate of {row.original.duplicate_of_ref}</p>}
        {row.original.duplicate_count > 0 && <p className="text-[11px] text-fg-subtle"><Copy className="mr-1 inline size-3" />{row.original.duplicate_count} duplicate(s)</p>}
      </div>) },
    { accessorKey: "severity", header: "Severity", sortingFn: (a, b) => SEVERITY_RANK[a.original.severity] - SEVERITY_RANK[b.original.severity], filterFn: "equals", cell: ({ row }) => <SeverityBadge severity={row.original.severity} /> },
    { accessorKey: "status", header: "Status", filterFn: "equals", cell: ({ row }) => <StatusBadge status={row.original.status} /> },
    { accessorKey: "domain_label", header: "Domain", filterFn: "equals", cell: ({ getValue }) => <span className="whitespace-nowrap text-fg-muted">{getValue()}</span> },
    { accessorKey: "source_kind", header: "Source", filterFn: "equals", cell: ({ row }) => <SourceKindBadge kind={row.original.source_kind} /> },
    { accessorKey: "owner", header: "Owner", cell: ({ row }) => row.original.owner ?? <Badge tone="medium">Unassigned</Badge> },
    { id: "sla", accessorFn: (r) => r.sla_due_at ?? "", header: "SLA", cell: ({ row }) => <SlaBadge state={row.original.sla_state} due={row.original.sla_due_at} /> },
    { accessorKey: "evidence_count", header: "Evidence", cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span> },
  ], []);

  const counts = React.useMemo(() => {
    const active = rows.filter((r) => ["discovered", "reviewed", "confirmed", "remediated"].includes(r.status));
    return { active: active.length, overdue: active.filter((r) => r.sla_state === "overdue").length, crit: active.filter((r) => r.severity === "critical").length };
  }, [rows]);

  return (
    <>
      <PageHeader eyebrow="Security" title="Findings" description="Evidence-backed findings with lifecycle, ownership, SLA and verification history. Document-reported, scanner, verified and AI-suggested findings are labelled distinctly." />
      {error ? <ErrorState message={error} onRetry={reload} /> : loading && !data ? <div className="space-y-2"><Skeleton className="h-9 w-96" /><Skeleton className="h-96" /></div> : !data?.findings.length ? (
        <EmptyState icon={ShieldAlert} title="No findings yet" description="Findings are produced from scan exports, configuration evidence and analyzers when evidence is processed." action={<Button asChild variant="primary" size="sm"><Link href="/overview/build">Build Estate Intelligence</Link></Button>} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            <span><strong className="text-fg tabular-nums">{counts.active}</strong> active</span><span aria-hidden>·</span>
            <span><strong className="text-critical tabular-nums">{counts.crit}</strong> critical</span><span aria-hidden>·</span>
            <span><strong className="text-critical tabular-nums">{counts.overdue}</strong> overdue</span>
            <span className="ml-2 flex flex-wrap gap-1.5" aria-label="Source kinds legend">{FINDING_SOURCE_KINDS.map((k) => <SourceKindBadge key={k} kind={k} />)}</span>
            {domain && <Badge tone="accent" className="ml-auto">Domain: {domainMeta?.label ?? titleCase(domain)}<button aria-label="Clear domain filter" onClick={() => setDomain(null)} className="ml-0.5 cursor-pointer"><X className="size-3" /></button></Badge>}
          </div>
          <DataTable testId="findings-table" data={rows} columns={columns} getRowId={(r) => r.id} onRowClick={(r) => setFindingId(r.id)} searchPlaceholder="Search findings, CVEs, entities…"
            initialSorting={[{ id: "severity", desc: true }]}
            facets={[
              { columnId: "severity", label: "Severities", options: [...SEVERITIES] },
              { columnId: "status", label: "Statuses", options: [...FINDING_STATUSES] },
              { columnId: "domain_label", label: "Domains" },
              { columnId: "source_kind", label: "Sources", options: [...FINDING_SOURCE_KINDS] },
            ]}
            toolbar={<label className="flex items-center gap-1.5 text-xs text-fg-muted"><input type="checkbox" checked={hideDuplicates} onChange={(e) => setHideDuplicates(e.target.checked)} className="accent-[hsl(var(--accent))]" />Hide duplicates</label>}
            emptyDescription={<>No findings match these filters. {Object.values(SOURCE_KIND_LABELS).length} source kinds are tracked.</>} />
        </>
      )}
      <FindingDrawer findingId={findingId} onClose={() => setFindingId(null)} onChanged={reload} findings={data?.findings ?? []} />
    </>
  );
}
