"use client";
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Boxes, Search, X } from "lucide-react";
import { useApi } from "@/lib/use-api";
import { fmtRelative, titleCase } from "@/lib/utils";
import { Input, Select } from "@/components/ui/inputs";
import { Button } from "@/components/ui/button";
import { Badge, SeverityBadge } from "@/components/ui/badge";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
import { ServerTable, type SortState } from "./server-table";
import { EntityChip, VerificationBadge, typeLabel } from "./entity-meta";
import { EntityDrawer } from "./entity-drawer";
import { useDebounced, useQueryParam } from "./use-query-param";

interface Row {
  id: string; type: string; key: string; name: string; category: string; verificationStatus: string; lastSeenAt: string;
  openFindings: number; maxSeverity: string | null; openGaps: number; openConflicts: number; evidenceCount: number; relationshipCount: number;
}
interface ListResponse { rows: Row[]; total: number; page: number; pageSize: number; facets: Record<"type" | "category" | "verification", { value: string; count: number }[]>; tookMs: number }

const SORT_IDS: Record<string, string> = { name: "name", type: "type", category: "category", verification: "verification", lastSeen: "last_seen" };

export function InventoryView() {
  const sp = useSearchParams();
  const [entity, setEntity] = useQueryParam("entity");
  const [term, setTerm] = React.useState(sp.get("q") ?? "");
  const [type, setType] = React.useState(sp.get("type") ?? "");
  const [category, setCategory] = React.useState(sp.get("category") ?? "");
  const [verification, setVerification] = React.useState(sp.get("verification") ?? "");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(50);
  const [sort, setSort] = React.useState<SortState>({ id: "name", desc: false });
  const q = useDebounced(term, 220);
  React.useEffect(() => setPage(1), [q, type, category, verification, pageSize]);

  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), sort: SORT_IDS[sort.id] ?? "name", dir: sort.desc ? "desc" : "asc" });
  if (q) params.set("q", q); if (type) params.set("type", type); if (category) params.set("category", category); if (verification) params.set("verification", verification);
  const { data, error, loading, reload } = useApi<ListResponse>(`/api/entities?${params}`);
  const filtersActive = !!(q || type || category || verification);

  const columns = React.useMemo<ColumnDef<Row, any>[]>(() => [
    { id: "name", header: "Name", cell: ({ row }) => <div className="min-w-[180px] max-w-[340px]"><EntityChip type={row.original.type} name={row.original.name} className="font-medium" />{row.original.key !== row.original.name.toLowerCase() && <p className="ml-7.5 truncate text-[11px] text-fg-subtle">{row.original.key}</p>}</div> },
    { id: "type", header: "Type", cell: ({ row }) => <span className="whitespace-nowrap text-fg-muted">{typeLabel(row.original.type)}</span> },
    { id: "category", header: "Category", cell: ({ row }) => <span className="whitespace-nowrap text-fg-muted">{row.original.category}</span> },
    { id: "verification", header: "Verification", cell: ({ row }) => <VerificationBadge status={row.original.verificationStatus} /> },
    { id: "risk", header: "Open issues", enableSorting: false, cell: ({ row }) => {
      const r = row.original;
      if (!r.openFindings && !r.openGaps && !r.openConflicts) return <span className="text-xs text-fg-subtle">None</span>;
      return <div className="flex flex-wrap gap-1">
        {r.openFindings > 0 && r.maxSeverity && <span title={`${r.openFindings} open finding(s)`} className="inline-flex items-center gap-1"><SeverityBadge severity={r.maxSeverity} /><span className="text-xs tabular-nums text-fg-muted">{r.openFindings}</span></span>}
        {r.openConflicts > 0 && <Badge tone="high">{r.openConflicts} conflict{r.openConflicts > 1 ? "s" : ""}</Badge>}
        {r.openGaps > 0 && <Badge tone="medium">{r.openGaps} gap{r.openGaps > 1 ? "s" : ""}</Badge>}
      </div>;
    } },
    { id: "evidence", header: "Evidence", enableSorting: false, cell: ({ row }) => <span className="tabular-nums text-fg-muted" title="Source claims">{row.original.evidenceCount}</span> },
    { id: "rels", header: "Links", enableSorting: false, cell: ({ row }) => <span className="tabular-nums text-fg-muted" title="Relationships">{row.original.relationshipCount}</span> },
    { id: "lastSeen", header: "Last seen", cell: ({ row }) => <span className="whitespace-nowrap text-xs text-fg-muted">{fmtRelative(row.original.lastSeenAt)}</span> },
  ], []);

  const facet = (name: "type" | "category" | "verification", label: string, value: string, set: (v: string) => void, fmt: (v: string) => string) => (
    <Select aria-label={`Filter by ${label}`} value={value} onChange={(e) => set(e.target.value)} data-testid={`inventory-facet-${name}`}>
      <option value="">All {label}</option>
      {(data?.facets[name] ?? []).map((f) => <option key={f.value} value={f.value}>{fmt(f.value)} ({f.count.toLocaleString()})</option>)}
      {value && !(data?.facets[name] ?? []).some((f) => f.value === value) && <option value={value}>{fmt(value)}</option>}
    </Select>
  );

  return (
    <>
      <PageHeader eyebrow="Estate" title="Inventory" description="Every entity STRATUM discovered across your evidence, with verification status and provenance. Select a row for details." />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
          <Input aria-label="Search inventory" data-testid="inventory-search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search name, key or attributes…" className="pl-8" />
        </div>
        {facet("category", "categories", category, setCategory, (v) => v)}
        {facet("type", "types", type, setType, typeLabel)}
        {facet("verification", "statuses", verification, setVerification, titleCase)}
        {filtersActive && <Button size="sm" variant="ghost" onClick={() => { setTerm(""); setType(""); setCategory(""); setVerification(""); }}><X />Clear</Button>}
        {data && <span className="ml-auto text-xs text-fg-subtle tabular-nums" title="Server query time">{data.total.toLocaleString()} entities · {data.tookMs} ms</span>}
      </div>
      {error ? <ErrorState message={error} onRetry={reload} /> : (
        <ServerTable testId="inventory-table" rows={data?.rows ?? []} columns={columns} total={data?.total ?? 0} page={page} pageSize={pageSize}
          onPage={setPage} onPageSize={setPageSize} sort={sort} onSort={setSort} loading={loading} getRowId={(r) => r.id} onRowClick={(r) => setEntity(r.id)} selectedId={entity}
          empty={filtersActive
            ? <EmptyState icon={Search} title="No matching entities" description="Nothing matches the current search and filters. Clear filters to see the full inventory." action={<Button size="sm" onClick={() => { setTerm(""); setType(""); setCategory(""); setVerification(""); }}>Clear filters</Button>} />
            : <EmptyState icon={Boxes} title="The inventory is empty" description="Build estate intelligence from an authorized evidence folder to discover applications, websites and infrastructure." action={<Button asChild variant="primary" size="sm"><Link href="/overview/build">Build Estate Intelligence</Link></Button>} />} />
      )}
      <EntityDrawer entityId={entity} onClose={() => setEntity(null)} onSelectEntity={setEntity} />
    </>
  );
}
