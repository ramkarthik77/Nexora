"use client";
import * as React from "react";
import { Download, ExternalLink, Loader2 } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { useShellUser } from "@/components/shell/app-shell";
import { api } from "@/lib/use-api";
import { fmtDate, fmtRelative, titleCase } from "@/lib/utils";

export const FORMAT_LABELS: Record<string, string> = { html: "HTML", pdf: "PDF", xlsx: "Excel", csv: "CSV", json: "JSON", sarif: "SARIF" };
export const SARIF_KINDS = new Set(["executive_summary", "application_security", "platform_security", "dependency"]);
export const formatsFor = (kind: string) => ["html", "pdf", "xlsx", "csv", "json", ...(SARIF_KINDS.has(kind) ? ["sarif"] : [])];

export function useCanGenerate() {
  const user = useShellUser();
  return user?.role === "admin" || user?.role === "analyst";
}

function triggerDownload(url: string) {
  const a = document.createElement("a");
  a.href = url; a.rel = "noopener"; a.download = "";
  document.body.appendChild(a); a.click(); a.remove();
}

/** Generate a report snapshot from the current database state, then download it in the chosen format. */
export function GenerateButtons({ kind, params = {}, onGenerated, size = "sm", label }: {
  kind: string; params?: Record<string, unknown>; onGenerated?: (snapshot: { id: string; title: string }) => void; size?: "sm" | "md"; label?: string;
}) {
  const canGenerate = useCanGenerate();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const run = async (format: string) => {
    setBusy(format); setError(null);
    try {
      const res = await api<{ id: string; title: string; exportUrl: string }>("/api/reports", { method: "POST", json: { kind, params, format } });
      triggerDownload(res.exportUrl);
      onGenerated?.(res);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  };
  if (!canGenerate) return <p className="text-xs text-fg-subtle">Generating reports requires the analyst role. You can download existing snapshots below.</p>;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label ?? "Generate and download"}>
        {formatsFor(kind).map((f) => (
          <Button key={f} size={size} variant={f === "pdf" ? "primary" : "secondary"} disabled={!!busy} onClick={() => run(f)} data-testid={`generate-${kind}-${f}`}
            aria-label={`Generate ${titleCase(kind)} as ${FORMAT_LABELS[f]}`}>
            {busy === f ? <Loader2 className="animate-spin" /> : f === "pdf" ? <Download /> : null}{FORMAT_LABELS[f]}
          </Button>
        ))}
      </div>
      {error && <p role="alert" className="mt-1.5 text-xs text-critical">{error}</p>}
    </div>
  );
}

export interface Snapshot { id: string; kind: string; title: string; params: Record<string, unknown>; created_at: string; created_by: string | null; findings: number }

export function SnapshotTable({ snapshots, testId = "report-snapshots" }: { snapshots: Snapshot[]; testId?: string }) {
  const columns = React.useMemo<ColumnDef<Snapshot, any>[]>(() => [
    { id: "title", accessorKey: "title", header: "Report", cell: ({ row }) => <span className="font-medium">{row.original.title}</span> },
    { id: "kind", accessorFn: (r) => r.kind, header: "Kind", cell: ({ row }) => <Badge>{titleCase(row.original.kind)}</Badge> },
    { id: "created_at", accessorKey: "created_at", header: "Generated", cell: ({ row }) => <span className="whitespace-nowrap" title={fmtDate(row.original.created_at, true)}>{fmtRelative(row.original.created_at)}</span> },
    { id: "created_by", accessorFn: (r) => r.created_by ?? "", header: "By", cell: ({ row }) => row.original.created_by ?? <span className="text-fg-subtle">System</span> },
    { id: "export", header: "Download", enableSorting: false, cell: ({ row }) => (
      <div className="flex flex-wrap gap-1">
        <a href={`/api/reports/${row.original.id}/export?format=html&inline=1`} target="_blank" rel="noopener" className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[11px] font-medium text-fg-muted hover:border-accent/40 hover:text-fg" aria-label={`Open ${row.original.title} in a new tab`}>
          <ExternalLink className="size-3" aria-hidden />Open
        </a>
        {formatsFor(row.original.kind).map((f) => (
          <a key={f} href={`/api/reports/${row.original.id}/export?format=${f}`} download className="rounded-md border border-border px-1.5 py-0.5 text-[11px] font-medium text-fg-muted hover:border-accent/40 hover:text-fg" aria-label={`Download ${row.original.title} as ${FORMAT_LABELS[f]}`}>
            {FORMAT_LABELS[f]}
          </a>
        ))}
      </div>
    ) },
  ], []);
  return <DataTable testId={testId} data={snapshots} columns={columns} facets={[{ columnId: "kind", label: "Kind" }]} pageSize={10} getRowId={(r) => r.id}
    emptyTitle="No report snapshots yet" emptyDescription="Generate a report above. Each generation is stored as an immutable snapshot you can re-download in any format." />;
}
