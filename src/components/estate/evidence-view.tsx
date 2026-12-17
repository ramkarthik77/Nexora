"use client";
import * as React from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { FileSearch, FileWarning, Search, X } from "lucide-react";
import { useApi } from "@/lib/use-api";
import { fmtRelative, titleCase } from "@/lib/utils";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { Input, Select } from "@/components/ui/inputs";
import { Badge, SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ServerTable, type SortState } from "./server-table";
import { DocumentDrawer } from "./document-drawer";
import { EntityDrawer } from "./entity-drawer";
import { EntityChip } from "./entity-meta";
import { useDebounced, useQueryParam, useQueryUpdater } from "./use-query-param";

interface DocRow {
  id: string; relPath: string; fileName: string; format: string; status: string; processingStatus: string; processingMessage: string | null; classification: string | null;
  lastSeenAt: string; duplicateOf: { id: string; relPath: string } | null; versions: number; currentVersion: number | null; claims: number;
}
interface DocList { rows: DocRow[]; total: number; facets: Record<"status" | "format", { value: string; count: number }[]>; summary: { total: number; parsed: number; limited: number; duplicates: number; missing: number; versions: number; claims: number } }
interface Gap { id: string; gapType: string; description: string; severity: string; status: string; createdAt: string; entity: { id: string; name: string; type: string; category: string } | null }
interface GapList { gaps: Gap[]; summary: { gapType: string; severity: string; status: string; count: number }[] }

const SORT_IDS: Record<string, string> = { path: "path", format: "format", status: "status", lastSeen: "last_seen", versions: "versions", claims: "claims" };

export function EvidenceView() {
  const [docId, setDocId] = useQueryParam("document");
  const [entity, setEntity] = useQueryParam("entity");
  const [tab, setTab] = useQueryParam("tab");
  const updateQuery = useQueryUpdater();
  const [term, setTerm] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [format, setFormat] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(50);
  const [sort, setSort] = React.useState<SortState>({ id: "path", desc: false });
  const q = useDebounced(term, 220);
  React.useEffect(() => setPage(1), [q, status, format, pageSize]);
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), sort: SORT_IDS[sort.id] ?? "path", dir: sort.desc ? "desc" : "asc" });
  if (q) params.set("q", q); if (status) params.set("status", status); if (format) params.set("format", format);
  const docs = useApi<DocList>(`/api/documents?${params}`);
  const gaps = useApi<GapList>("/api/gaps");

  const s = docs.data?.summary;
  const openGaps = gaps.data?.gaps.filter((g) => g.status === "open").length ?? 0;

  const columns = React.useMemo<ColumnDef<DocRow, any>[]>(() => [
    { id: "path", header: "Document", cell: ({ row }) => <div className="min-w-[220px] max-w-[420px]"><p className="truncate font-medium">{row.original.fileName}</p><p className="truncate text-[11px] text-fg-subtle">{row.original.relPath}</p></div> },
    { id: "format", header: "Format", cell: ({ row }) => <span className="font-mono text-xs uppercase text-fg-muted">{row.original.format}</span> },
    { id: "status", header: "Processing", cell: ({ row }) => (
      <div className="max-w-[260px]">
        <StatusBadge status={row.original.status === "missing" ? "missing" : row.original.processingStatus} label={row.original.status === "missing" ? "Removed from folder" : undefined} />
        {row.original.duplicateOf ? <p className="mt-0.5 truncate text-[11px] text-fg-subtle" title={row.original.duplicateOf.relPath}>Duplicate of {row.original.duplicateOf.relPath}</p>
          : row.original.processingMessage && <p className="mt-0.5 truncate text-[11px] text-fg-subtle" title={row.original.processingMessage}>{row.original.processingMessage}</p>}
      </div>
    ) },
    { id: "classification", header: "Classification", enableSorting: false, cell: ({ row }) => row.original.classification ? <Badge>{titleCase(row.original.classification)}</Badge> : <span className="text-xs text-fg-subtle">—</span> },
    { id: "versions", header: "Versions", cell: ({ row }) => <span className="tabular-nums text-fg-muted">{row.original.versions}</span> },
    { id: "claims", header: "Claims", cell: ({ row }) => <span className="tabular-nums text-fg-muted">{row.original.claims}</span> },
    { id: "lastSeen", header: "Last seen", cell: ({ row }) => <span className="whitespace-nowrap text-xs text-fg-muted">{fmtRelative(row.original.lastSeenAt)}</span> },
  ], []);

  const gapColumns = React.useMemo<ColumnDef<Gap, any>[]>(() => [
    { id: "severity", accessorFn: (g) => ({ critical: 5, high: 4, medium: 3, low: 2, info: 1 } as Record<string, number>)[g.severity] ?? 0, header: "Severity", cell: ({ row }) => <SeverityBadge severity={row.original.severity} /> },
    { id: "gapType", accessorFn: (g) => titleCase(g.gapType), header: "Gap" },
    { accessorKey: "description", header: "Description", cell: ({ getValue }) => <span className="line-clamp-2 max-w-[420px] text-fg-muted">{getValue()}</span> },
    { id: "entity", accessorFn: (g) => g.entity?.name ?? "", header: "Entity", cell: ({ row }) => row.original.entity ? <EntityChip type={row.original.entity.type} name={row.original.entity.name} /> : <span className="text-fg-subtle">Estate-wide</span> },
    { id: "status", accessorFn: (g) => g.status, header: "Status", cell: ({ getValue }) => <StatusBadge status={getValue()} /> },
    { id: "detected", accessorFn: (g) => g.createdAt, header: "Detected", cell: ({ getValue }) => <span className="text-xs text-fg-muted">{fmtRelative(getValue())}</span> },
  ], []);

  return (
    <>
      <PageHeader eyebrow="Estate" title="Evidence" description="Every document STRATUM discovered, how it was processed, its versions and the claims it produced — plus the evidence still missing." />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {!s ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[88px]" />) : <>
          <StatTile label="Documents" value={s.total} hint={`${s.versions} versions retained`} />
          <StatTile label="Parsed" value={s.parsed} tone="ok" hint={s.total ? `${Math.round((s.parsed / s.total) * 100)}% of documents` : undefined} />
          <StatTile label="Processing limits" value={s.limited} tone={s.limited ? "medium" : undefined} hint="Unsupported, encrypted, unreadable, empty or failed" />
          <StatTile label="Duplicates" value={s.duplicates} hint="Not processed twice" />
          <StatTile label="Source claims" value={s.claims.toLocaleString()} hint="With document locators" />
          <StatTile label="Open evidence gaps" value={openGaps} tone={openGaps ? "critical" : "ok"} hint="Missing or outdated evidence" />
        </>}
      </div>
      <Tabs value={tab === "gaps" ? "gaps" : "documents"} onValueChange={(v) => setTab(v === "documents" ? null : v)}>
        <TabsList className="mb-3">
          <TabsTrigger value="documents" data-testid="tab-documents">Documents {s && <span className="ml-1 text-fg-subtle">{s.total}</span>}</TabsTrigger>
          <TabsTrigger value="gaps" data-testid="tab-gaps">Evidence gaps {gaps.data && <span className="ml-1 text-fg-subtle">{openGaps}</span>}</TabsTrigger>
        </TabsList>
        <TabsContent value="documents">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
              <Input aria-label="Search documents" data-testid="documents-search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search path or classification…" className="pl-8" />
            </div>
            <Select aria-label="Filter by processing status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              {(docs.data?.facets.status ?? []).map((f) => <option key={f.value} value={f.value}>{titleCase(f.value)} ({f.count})</option>)}
            </Select>
            <Select aria-label="Filter by format" value={format} onChange={(e) => setFormat(e.target.value)}>
              <option value="">All formats</option>
              {(docs.data?.facets.format ?? []).map((f) => <option key={f.value} value={f.value}>{f.value.toUpperCase()} ({f.count})</option>)}
            </Select>
            {(term || status || format) && <Button size="sm" variant="ghost" onClick={() => { setTerm(""); setStatus(""); setFormat(""); }}><X />Clear</Button>}
          </div>
          {docs.error ? <ErrorState message={docs.error} onRetry={docs.reload} /> : (
            <ServerTable testId="documents-table" rows={docs.data?.rows ?? []} columns={columns} total={docs.data?.total ?? 0} page={page} pageSize={pageSize} onPage={setPage} onPageSize={setPageSize}
              sort={sort} onSort={setSort} loading={docs.loading} getRowId={(r) => r.id} onRowClick={(r) => setDocId(r.id)} selectedId={docId}
              empty={(term || status || format)
                ? <EmptyState icon={Search} title="No matching documents" description="Nothing matches the current filters." />
                : <EmptyState icon={FileSearch} title="No documents processed yet" description="Choose an authorized evidence folder and build intelligence; every file found is listed here, including ones that could not be processed." action={<Button asChild variant="primary" size="sm"><Link href="/overview/build">Build Estate Intelligence</Link></Button>} />} />
          )}
        </TabsContent>
        <TabsContent value="gaps">
          {gaps.error ? <ErrorState message={gaps.error} onRetry={gaps.reload} /> : !gaps.data ? <Skeleton className="h-64" /> : (
            <>
              <GapSummary summary={gaps.data.summary} />
              <DataTable testId="gaps-table" data={gaps.data.gaps} columns={gapColumns} getRowId={(g) => g.id} onRowClick={(g) => g.entity && setEntity(g.entity.id)}
                facets={[{ columnId: "gapType", label: "Gap types" }, { columnId: "status", label: "Statuses" }]} initialSorting={[{ id: "severity", desc: true }]}
                emptyTitle="No evidence gaps" emptyDescription="No missing or outdated evidence has been detected." searchPlaceholder="Search gaps…" />
            </>
          )}
        </TabsContent>
      </Tabs>
      <DocumentDrawer documentId={docId} onClose={() => setDocId(null)} onSelectEntity={(id) => updateQuery({ document: null, entity: id })} />
      <EntityDrawer entityId={entity} onClose={() => setEntity(null)} onSelectEntity={setEntity} />
    </>
  );
}

function GapSummary({ summary }: { summary: GapList["summary"] }) {
  const open = summary.filter((s) => s.status === "open");
  const byType = new Map<string, number>();
  for (const s of open) byType.set(s.gapType, (byType.get(s.gapType) ?? 0) + s.count);
  if (!byType.size) return null;
  const max = Math.max(...byType.values());
  return (
    <div className="mb-3 rounded-xl border border-border bg-panel p-4">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-fg-muted"><FileWarning className="size-3.5" />Open gaps by type</p>
      <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {[...byType.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => (
          <li key={t} className="flex items-center gap-2 text-sm">
            <span className="w-40 truncate text-fg-muted" title={titleCase(t)}>{titleCase(t)}</span>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-border" aria-hidden><span className="block h-full rounded-full bg-medium" style={{ width: `${(n / max) * 100}%` }} /></span>
            <span className="w-6 text-right tabular-nums">{n}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
