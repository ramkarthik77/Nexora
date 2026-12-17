"use client";
// Renders a typed ReportModel (the same structure every export format consumes) as interactive UI.
import * as React from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { FileText, Info } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { cn, fmtDate } from "@/lib/utils";

export type CellValue = string | number | null;
export interface ReportColumn { key: string; label: string; type?: "text" | "number" | "date" | "severity" | "status" | "percent" }
export interface ReportTable { id: string; title: string; columns: ReportColumn[]; rows: Record<string, CellValue>[]; note?: string; truncatedFrom?: number }
export interface ReportMetric { label: string; value: number | string; hint?: string; tone?: "critical" | "high" | "medium" | "ok" | "neutral" }
export interface ReportSection { id: string; title: string; description?: string; metrics?: ReportMetric[]; bars?: { title: string; items: { label: string; value: number; tone?: string }[] }; tables?: ReportTable[]; bullets?: string[] }
export interface ReportCitation { documentId: string; fileName: string; locatorLabel?: string; snippet: string; entityId?: string; findingId?: string; controlId?: string }
export interface ReportModel {
  kind: string; title: string; subtitle: string; workspace: string; generatedAt: string; generatedBy: string | null; params: Record<string, unknown>;
  metrics: ReportMetric[]; sections: ReportSection[]; citations: ReportCitation[]; mainTableId: string | null; notes: string[]; findings?: unknown[];
}

const TONE_TEXT: Record<string, string> = { critical: "text-critical", high: "text-high", medium: "text-medium", ok: "text-ok", neutral: "text-fg" };
const TONE_BAR: Record<string, string> = { critical: "bg-critical", high: "bg-high", medium: "bg-medium", low: "bg-low", info: "bg-info", ok: "bg-ok", neutral: "bg-fg-subtle", accent: "bg-accent" };

const COLS: Record<number, string> = { 1: "md:grid-cols-1", 2: "md:grid-cols-2", 3: "md:grid-cols-3", 5: "md:grid-cols-3 xl:grid-cols-5", 6: "md:grid-cols-3", 9: "md:grid-cols-3" };

export function MetricGrid({ metrics, className }: { metrics: ReportMetric[]; className?: string }) {
  if (!metrics.length) return null;
  return (
    <div className={cn("grid grid-cols-2 gap-3", COLS[metrics.length] ?? "md:grid-cols-4", className)} data-testid="report-metrics">
      {metrics.map((m) => (
        <div key={m.label} className="rounded-xl border border-border bg-panel p-4">
          <p className="text-xs font-medium text-fg-muted">{m.label}</p>
          <p className={cn("mt-1.5 text-2xl font-semibold tabular-nums tracking-tight", TONE_TEXT[m.tone ?? "neutral"])}>{m.value}</p>
          {m.hint && <p className="mt-1 text-xs text-fg-subtle">{m.hint}</p>}
        </div>
      ))}
    </div>
  );
}

/** Horizontal bars: label + value in text tokens, thin coloured bar carries magnitude (never colour alone). */
export function BarList({ title, items }: { title: string; items: { label: string; value: number; tone?: string; hint?: string }[] }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  const total = items.reduce((s, i) => s + i.value, 0);
  return (
    <figure className="space-y-2" aria-label={title}>
      <figcaption className="flex items-baseline justify-between text-xs font-medium text-fg-muted"><span>{title}</span><span className="tabular-nums text-fg-subtle">{total} total</span></figcaption>
      <ul className="space-y-1.5">
        {items.map((i) => (
          <li key={i.label} className="grid grid-cols-[minmax(7rem,10rem)_1fr_3rem] items-center gap-3 text-[13px]" title={`${i.label}${i.hint ? ` (${i.hint})` : ""}: ${i.value}`}>
            <span className="min-w-0 truncate text-fg-muted">{i.label}{i.hint && <span className="block truncate text-[11px] text-fg-subtle">{i.hint}</span>}</span>
            <span className="h-2 overflow-hidden rounded-full bg-bg-subtle">
              <span className={cn("block h-full rounded-full transition-[width] duration-500", TONE_BAR[i.tone ?? "neutral"] ?? "bg-accent")} style={{ width: `${(i.value / max) * 100}%`, minWidth: i.value ? 4 : 0 }} />
            </span>
            <span className="text-right font-medium tabular-nums">{i.value}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function renderCell(col: ReportColumn, v: CellValue) {
  if (v === null || v === undefined || v === "") return <span className="text-fg-subtle">—</span>;
  switch (col.type) {
    case "severity": return <SeverityBadge severity={String(v)} />;
    case "status": return <StatusBadge status={String(v)} />;
    case "date": return <span className="whitespace-nowrap tabular-nums">{fmtDate(String(v))}</span>;
    case "percent": return <span className="tabular-nums">{v}%</span>;
    case "number": return <span className="tabular-nums">{v}</span>;
    default: return <span className={cn(String(v).length > 80 && "line-clamp-2 min-w-64")}>{String(v)}</span>;
  }
}

export function ReportTableView({ table, pageSize = 10 }: { table: ReportTable; pageSize?: number }) {
  const columns = React.useMemo<ColumnDef<Record<string, CellValue>, any>[]>(() => table.columns.map((c) => ({
    id: c.key, accessorFn: (r) => r[c.key] ?? "", header: c.label, cell: (ctx) => renderCell(c, ctx.row.original[c.key]),
    sortingFn: c.type === "number" || c.type === "percent" ? "basic" : "alphanumeric",
  })), [table.columns]);
  const facets = table.columns.filter((c) => c.type === "severity" || c.type === "status").slice(0, 2).map((c) => ({ columnId: c.key, label: c.label }));
  return (
    <div className="space-y-2" data-testid={`report-table-${table.id}`}>
      <h4 className="text-[13px] font-semibold">{table.title} <span className="font-normal text-fg-subtle">· {table.rows.length}{table.truncatedFrom ? ` of ${table.truncatedFrom}` : ""} rows</span></h4>
      {table.note && <p className="text-xs text-fg-muted">{table.note}</p>}
      <DataTable data={table.rows} columns={columns} pageSize={pageSize} facets={facets} searchPlaceholder={`Search ${table.title.toLowerCase()}…`} emptyTitle="No rows" emptyDescription="The database has no records for this table yet." />
    </div>
  );
}

export function ReportSectionView({ section }: { section: ReportSection }) {
  return (
    <Card data-testid={`report-section-${section.id}`}>
      <CardHeader title={section.title} description={section.description} />
      <CardBody className="space-y-5">
        {section.metrics && <MetricGrid metrics={section.metrics} />}
        {section.bars && <BarList title={section.bars.title} items={section.bars.items} />}
        {section.bullets && section.bullets.length > 0 && <ul className="list-disc space-y-1 pl-5 text-[13px] text-fg-muted">{section.bullets.map((b) => <li key={b}>{b}</li>)}</ul>}
        {section.tables?.map((t) => <ReportTableView key={t.id} table={t} />)}
      </CardBody>
    </Card>
  );
}

export function CitationList({ citations, max = 12 }: { citations: ReportCitation[]; max?: number }) {
  const [all, setAll] = React.useState(false);
  if (!citations.length) return <p className="text-[13px] text-fg-muted">No source documents are cited by this report yet.</p>;
  const shown = all ? citations : citations.slice(0, max);
  return (
    <div>
      <ol className="space-y-2" data-testid="report-citations">
        {shown.map((c, i) => (
          <li key={`${c.documentId}-${i}`} className="rounded-lg border border-border bg-bg-subtle/40 px-3 py-2 text-[12.5px]">
            <Link href={`/estate/evidence?document=${c.documentId}`} className="inline-flex items-center gap-1.5 font-medium text-accent hover:underline">
              <FileText className="size-3.5" aria-hidden />{c.fileName}
            </Link>
            {c.locatorLabel && <span className="ml-1.5 text-fg-subtle">· {c.locatorLabel}</span>}
            <p className="mt-1 line-clamp-2 text-fg-muted">“{c.snippet}”</p>
            <div className="mt-1 flex gap-3 text-[11.5px]">
              {c.entityId && <Link className="text-fg-muted underline-offset-2 hover:text-fg hover:underline" href={`/estate/inventory?entity=${c.entityId}`}>Open entity</Link>}
              {c.findingId && <Link className="text-fg-muted underline-offset-2 hover:text-fg hover:underline" href={`/security/findings?finding=${c.findingId}`}>Open finding</Link>}
              {c.controlId && <Link className="text-fg-muted underline-offset-2 hover:text-fg hover:underline" href={`/security/assessments?control=${c.controlId}`}>Open control</Link>}
            </div>
          </li>
        ))}
      </ol>
      {citations.length > max && <button type="button" onClick={() => setAll((a) => !a)} className="mt-2 cursor-pointer text-xs font-medium text-accent hover:underline">{all ? "Show fewer" : `Show all ${citations.length} citations`}</button>}
    </div>
  );
}

export function ReportNotes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <div className="flex gap-2 rounded-lg border border-border bg-bg-subtle/50 px-3 py-2.5 text-xs text-fg-muted">
      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <ul className="space-y-0.5">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
    </div>
  );
}

/** Full report body (metrics, sections, citations, notes). */
export function ReportBody({ model, skipSections = [] }: { model: ReportModel; skipSections?: string[] }) {
  return (
    <div className="space-y-5" data-testid="report-body">
      <MetricGrid metrics={model.metrics} />
      {model.sections.filter((s) => !skipSections.includes(s.id)).map((s) => <ReportSectionView key={s.id} section={s} />)}
      <Card>
        <CardHeader title="Source evidence" description="Documents and locations that support the figures above." />
        <CardBody><CitationList citations={model.citations} /></CardBody>
      </Card>
      <ReportNotes notes={model.notes} />
    </div>
  );
}
