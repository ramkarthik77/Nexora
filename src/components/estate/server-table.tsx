"use client";
import * as React from "react";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from "@tanstack/react-table";
import { motion } from "motion/react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsUpDown, ChevronsRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Select } from "@/components/ui/inputs";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/states";

export interface SortState { id: string; desc: boolean }

/**
 * TanStack table in manual (server-side) mode: the server filters, sorts and paginates, so the
 * browser never holds more than one page — fast with 5,000+ rows.
 */
export function ServerTable<T>({ rows, columns, total, page, pageSize, onPage, onPageSize, sort, onSort, loading, onRowClick, getRowId, empty, testId, selectedId }: {
  rows: T[]; columns: ColumnDef<T, any>[]; total: number; page: number; pageSize: number; onPage: (p: number) => void; onPageSize: (n: number) => void;
  sort: SortState; onSort: (s: SortState) => void; loading?: boolean; onRowClick?: (row: T) => void; getRowId: (row: T) => string; empty: React.ReactNode; testId?: string; selectedId?: string | null;
}) {
  const table = useReactTable({ data: rows, columns, getRowId, getCoreRowModel: getCoreRowModel(), manualPagination: true, manualSorting: true, pageCount: Math.max(1, Math.ceil(total / pageSize)) });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div data-testid={testId} className="flex flex-col gap-3">
      <div className="relative overflow-x-auto rounded-xl border border-border bg-panel">
        {loading && rows.length > 0 && <div className="absolute inset-x-0 top-0 h-0.5 overflow-hidden"><motion.div className="h-full w-1/3 bg-accent/70" animate={{ x: ["-100%", "300%"] }} transition={{ repeat: Infinity, duration: 1.1, ease: "easeInOut" }} /></div>}
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-bg-subtle/60">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((h) => {
                  const sortable = h.column.columnDef.enableSorting !== false;
                  const active = sort.id === h.column.id;
                  return (
                    <th key={h.id} scope="col" aria-sort={active ? (sort.desc ? "descending" : "ascending") : undefined} className="whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-fg-muted">
                      {sortable ? (
                        <button className="inline-flex items-center gap-1 hover:text-fg cursor-pointer" onClick={() => onSort({ id: h.column.id, desc: active ? !sort.desc : false })}>
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {active ? (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />) : <ChevronsUpDown className="size-3 opacity-40" />}
                        </button>
                      ) : flexRender(h.column.columnDef.header, h.getContext())}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {loading && rows.length === 0 && Array.from({ length: 8 }).map((_, i) => (
              <tr key={i} className="border-b border-border last:border-0">{columns.map((_, j) => <td key={j} className="px-3 py-2.5"><Skeleton className="h-4 w-full max-w-[160px]" /></td>)}</tr>
            ))}
            {table.getRowModel().rows.map((row, i) => (
              <motion.tr key={row.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15, delay: Math.min(i, 12) * 0.012 }}
                onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                onKeyDown={onRowClick ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onRowClick(row.original); } } : undefined}
                tabIndex={onRowClick ? 0 : undefined} data-row-id={row.id} aria-selected={selectedId === row.id || undefined}
                className={cn("border-b border-border last:border-0", onRowClick && "cursor-pointer hover:bg-bg-subtle/70 focus:bg-bg-subtle focus:outline-none", selectedId === row.id && "bg-accent-soft/60")}>
                {row.getVisibleCells().map((cell) => <td key={cell.id} className="px-3 py-2 align-middle">{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}
              </motion.tr>
            ))}
          </tbody>
        </table>
        {!loading && rows.length === 0 && empty}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
        <span aria-live="polite">{total === 0 ? "0 results" : `${((page - 1) * pageSize + 1).toLocaleString()}–${Math.min(page * pageSize, total).toLocaleString()} of ${total.toLocaleString()}`}</span>
        <div className="flex items-center gap-1">
          <Select aria-label="Rows per page" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
            {[25, 50, 100, 200].map((n) => <option key={n} value={n}>{n} / page</option>)}
          </Select>
          <Button size="icon" variant="ghost" aria-label="First page" disabled={page <= 1} onClick={() => onPage(1)}><ChevronsLeft /></Button>
          <Button size="icon" variant="ghost" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft /></Button>
          <span className="tabular-nums">{page} / {pages}</span>
          <Button size="icon" variant="ghost" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight /></Button>
          <Button size="icon" variant="ghost" aria-label="Last page" disabled={page >= pages} onClick={() => onPage(pages)}><ChevronsRight /></Button>
        </div>
      </div>
    </div>
  );
}
