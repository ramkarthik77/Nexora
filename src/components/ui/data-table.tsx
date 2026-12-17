"use client";
import * as React from "react";
import {
  flexRender, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type SortingState, type ColumnFiltersState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Search } from "lucide-react";
import { cn, titleCase } from "@/lib/utils";
import { Input, Select } from "./inputs";
import { Button } from "./button";
import { EmptyState } from "./states";

export interface FacetFilter { columnId: string; label: string; options?: string[] }

/** Searchable, sortable, filterable, paginated table (spec §4 tables). */
export function DataTable<T>({ data, columns, onRowClick, searchPlaceholder = "Search…", facets = [], pageSize = 25, emptyTitle = "No records", emptyDescription = "Nothing matches the current filters.", toolbar, getRowId, testId, initialSorting = [] }: {
  data: T[]; columns: ColumnDef<T, any>[]; onRowClick?: (row: T) => void; searchPlaceholder?: string; facets?: FacetFilter[]; pageSize?: number;
  emptyTitle?: string; emptyDescription?: React.ReactNode; toolbar?: React.ReactNode; getRowId?: (row: T) => string; testId?: string; initialSorting?: SortingState;
}) {
  const [sorting, setSorting] = React.useState<SortingState>(initialSorting);
  const [globalFilter, setGlobalFilter] = React.useState("");
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>([]);
  const table = useReactTable({
    data, columns, getRowId: getRowId as any,
    state: { sorting, globalFilter, columnFilters },
    onSortingChange: setSorting, onGlobalFilterChange: setGlobalFilter, onColumnFiltersChange: setColumnFilters,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getFilteredRowModel: getFilteredRowModel(), getPaginationRowModel: getPaginationRowModel(),
    globalFilterFn: "includesString",
    initialState: { pagination: { pageSize } },
  });

  const facetOptions = React.useMemo(() => Object.fromEntries(facets.map((f) => {
    if (f.options) return [f.columnId, f.options];
    const set = new Set<string>();
    for (const row of data as any[]) { const v = table.getColumn(f.columnId)?.accessorFn?.(row, 0); if (v != null && v !== "") set.add(String(v)); }
    return [f.columnId, [...set].sort()];
  })), [data, facets, table]);

  const filtered = table.getFilteredRowModel().rows.length;
  const { pageIndex, pageSize: ps } = table.getState().pagination;

  return (
    <div data-testid={testId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
          <Input aria-label="Search table" value={globalFilter} onChange={(e) => { setGlobalFilter(e.target.value); table.setPageIndex(0); }} placeholder={searchPlaceholder} className="pl-8" />
        </div>
        {facets.map((f) => (
          <Select key={f.columnId} aria-label={`Filter by ${f.label}`} value={(table.getColumn(f.columnId)?.getFilterValue() as string) ?? ""}
            onChange={(e) => { table.getColumn(f.columnId)?.setFilterValue(e.target.value || undefined); table.setPageIndex(0); }}>
            <option value="">All {f.label.toLowerCase()}</option>
            {(facetOptions[f.columnId] ?? []).map((o: string) => <option key={o} value={o}>{titleCase(o)}</option>)}
          </Select>
        ))}
        <div className="ml-auto flex items-center gap-2">{toolbar}</div>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-panel">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-bg-subtle/60">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((h) => {
                  const sortable = h.column.getCanSort();
                  const dir = h.column.getIsSorted();
                  return (
                    <th key={h.id} scope="col" aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined} className="whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-fg-muted">
                      {h.isPlaceholder ? null : sortable ? (
                        <button className="inline-flex items-center gap-1 hover:text-fg cursor-pointer" onClick={h.column.getToggleSortingHandler()}>
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {dir === "asc" ? <ArrowUp className="size-3" /> : dir === "desc" ? <ArrowDown className="size-3" /> : <ChevronsUpDown className="size-3 opacity-40" />}
                        </button>
                      ) : flexRender(h.column.columnDef.header, h.getContext())}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id} onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                onKeyDown={onRowClick ? (e) => { if (e.key === "Enter") onRowClick(row.original); } : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                className={cn("border-b border-border last:border-0", onRowClick && "cursor-pointer hover:bg-bg-subtle/70 focus:bg-bg-subtle")}>
                {row.getVisibleCells().map((cell) => <td key={cell.id} className="px-3 py-2 align-middle">{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {filtered === 0 && <EmptyState title={emptyTitle} description={emptyDescription} />}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
        <span>{filtered === 0 ? "0 results" : `${pageIndex * ps + 1}–${Math.min((pageIndex + 1) * ps, filtered)} of ${filtered}`}{filtered !== data.length && ` (filtered from ${data.length})`}</span>
        <div className="flex items-center gap-1">
          <Select aria-label="Rows per page" value={ps} onChange={(e) => table.setPageSize(Number(e.target.value))}>
            {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n} / page</option>)}
          </Select>
          <Button size="icon" variant="ghost" aria-label="Previous page" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}><ChevronLeft /></Button>
          <span className="tabular-nums">{pageIndex + 1} / {Math.max(1, table.getPageCount())}</span>
          <Button size="icon" variant="ghost" aria-label="Next page" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}><ChevronRight /></Button>
        </div>
      </div>
    </div>
  );
}
