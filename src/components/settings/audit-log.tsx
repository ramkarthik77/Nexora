"use client";
import * as React from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/drawer";
import { Input, Label, Select } from "@/components/ui/inputs";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/utils";
import { PermissionRequired, useRole } from "./common";

interface Row { id: string; created_at: string; action: string; target_type: string | null; target_id: string | null; details: unknown; actor_email: string | null; actor_name: string | null }
interface AuditPage { total: number; page: number; pageSize: number; rows: Row[]; actions: string[] }

export function AuditLogView() {
  const { isAdmin } = useRole();
  if (!isAdmin) return <><PageHeader eyebrow="Settings" title="Audit log" /><PermissionRequired what="The audit log" /></>;
  return <AuditAdmin />;
}

function AuditAdmin() {
  const [f, setF] = React.useState({ action: "", actor: "", q: "", from: "", to: "" });
  const [applied, setApplied] = React.useState(f);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(50);
  const [selected, setSelected] = React.useState<Row | null>(null);
  const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(applied).filter(([, v]) => v)), page: String(page), pageSize: String(pageSize) }).toString();
  const { data, error, loading, reload } = useApi<AuditPage>(`/api/audit?${qs}`);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const apply = (e?: React.FormEvent) => { e?.preventDefault(); setApplied(f); setPage(1); };
  const actionTone = (a: string) => (/refused|failed|disabled|deleted|deactivated/.test(a) ? "high" : /created|added|activated|generated/.test(a) ? "ok" : "neutral") as "high" | "ok" | "neutral";

  return (
    <div data-testid="settings-audit">
      <PageHeader eyebrow="Settings" title="Audit log" description="Every security-relevant decision and change in this workspace: who, what, when and the before/after details. Entries are append-only." />
      <form onSubmit={apply} className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.4fr_auto_auto_auto] lg:items-end" role="search" aria-label="Filter audit log">
        <div><Label htmlFor="a-action">Action</Label><Select id="a-action" className="w-full" value={f.action} onChange={(e) => { const next = { ...f, action: e.target.value }; setF(next); setApplied(next); setPage(1); }}><option value="">All actions</option>{data?.actions.map((a) => <option key={a} value={a}>{a}</option>)}</Select></div>
        <div><Label htmlFor="a-actor">Actor</Label><Input id="a-actor" value={f.actor} onChange={(e) => setF({ ...f, actor: e.target.value })} placeholder="Name or email" /></div>
        <div><Label htmlFor="a-q">Target or details</Label><div className="relative"><Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" aria-hidden /><Input id="a-q" className="pl-8" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search…" /></div></div>
        <div><Label htmlFor="a-from">From</Label><Input id="a-from" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
        <div><Label htmlFor="a-to">To</Label><Input id="a-to" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
        <Button type="submit" size="md" variant="secondary">Apply</Button>
      </form>
      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Skeleton className="h-96" /> : data.rows.length === 0 ? (
        <EmptyState title="No audit entries" description="Nothing matches these filters." />
      ) : (
        <Card className={loading ? "opacity-70 transition-opacity" : undefined}>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]" data-testid="audit-table">
              <thead className="bg-bg-subtle/60 text-xs text-fg-muted"><tr>{["When", "Actor", "Action", "Target", "Details"].map((h) => <th key={h} scope="col" className="whitespace-nowrap px-4 py-2 text-left font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id} tabIndex={0} onClick={() => setSelected(r)} onKeyDown={(e) => e.key === "Enter" && setSelected(r)} className="cursor-pointer border-t border-border hover:bg-bg-subtle/60 focus:bg-bg-subtle">
                    <td className="whitespace-nowrap px-4 py-2 tabular-nums text-fg-muted">{fmtDate(r.created_at, true)}</td>
                    <td className="px-4 py-2">{r.actor_name ?? <span className="text-fg-subtle">System</span>}</td>
                    <td className="px-4 py-2"><Badge tone={actionTone(r.action)}>{r.action}</Badge></td>
                    <td className="px-4 py-2 text-fg-muted">{r.target_type ?? "—"}{r.target_id && <span className="ml-1 font-mono text-[11px] text-fg-subtle">{r.target_id.slice(0, 18)}</span>}</td>
                    <td className="max-w-md px-4 py-2"><code className="line-clamp-1 font-mono text-[11.5px] text-fg-muted">{r.details ? JSON.stringify(r.details) : ""}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2 text-xs text-fg-muted">
            <span>{(data.page - 1) * data.pageSize + 1}–{Math.min(data.page * data.pageSize, data.total)} of {data.total}</span>
            <div className="flex items-center gap-1">
              <Select aria-label="Entries per page" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>{[25, 50, 100, 200].map((n) => <option key={n} value={n}>{n} / page</option>)}</Select>
              <Button size="icon" variant="ghost" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft /></Button>
              <span className="tabular-nums">Page {data.page} of {pages}</span>
              <Button size="icon" variant="ghost" aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight /></Button>
            </div>
          </div>
        </Card>
      )}
      <Drawer open={!!selected} onOpenChange={(o) => !o && setSelected(null)} title={selected?.action ?? ""} description={selected ? `${fmtDate(selected.created_at, true)} · ${selected.actor_name ?? "System"}${selected.actor_email ? ` (${selected.actor_email})` : ""}` : undefined}>
        {selected && (
          <dl className="space-y-3 text-[13px]">
            <div><dt className="text-xs text-fg-subtle">Target</dt><dd>{selected.target_type ?? "—"} <span className="font-mono text-xs">{selected.target_id}</span></dd></div>
            <div><dt className="text-xs text-fg-subtle">Details</dt><dd><pre className="mt-1 overflow-x-auto rounded-lg border border-border bg-bg-subtle p-3 font-mono text-[12px]">{JSON.stringify(selected.details, null, 2)}</pre></dd></div>
          </dl>
        )}
      </Drawer>
    </div>
  );
}
