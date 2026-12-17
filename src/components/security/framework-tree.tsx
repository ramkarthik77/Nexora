"use client";
import * as React from "react";
import { ChevronRight, Share2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { OutcomeBadge } from "./common";

export interface TreeControl { id: string; originalId: string; title: string; description: string | null; applicability: any; outcome?: string; suggestedOutcome?: string | null; reflected?: boolean; approvedMappings?: number; proposedMappings?: number }
export interface TreeSection { id: string; originalId: string; title: string; depth: number; children: TreeSection[]; controls: TreeControl[]; controlCount: number }

/** Unlimited-depth framework browser: sections → subsections → controls, keyboard accessible. */
export function FrameworkTree({ roots, unsectioned = [], onSelectControl, selectedControl, filter, rollups }: {
  roots: TreeSection[]; unsectioned?: TreeControl[]; onSelectControl: (id: string) => void; selectedControl?: string | null; filter?: string;
  rollups?: Map<string, { assessed: number; total: number; pctPass: number | null }>;
}) {
  const [open, setOpen] = React.useState<Set<string>>(() => new Set(roots.slice(0, 1).map((r) => r.id)));
  const term = filter?.trim().toLowerCase() ?? "";
  const matches = React.useCallback((c: TreeControl) => !term || `${c.originalId} ${c.title} ${c.description ?? ""}`.toLowerCase().includes(term), [term]);
  const sectionHas = React.useCallback(function has(s: TreeSection): boolean { return s.controls.some(matches) || s.children.some(has) || (!!term && `${s.originalId} ${s.title}`.toLowerCase().includes(term)); }, [matches, term]);
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const renderSection = (s: TreeSection): React.ReactNode => {
    if (term && !sectionHas(s)) return null;
    const isOpen = !!term || open.has(s.id);
    const r = rollups?.get(s.id);
    return (
      <li key={s.id} role="treeitem" aria-expanded={isOpen} aria-level={s.depth + 1} aria-selected={false}>
        <button onClick={() => toggle(s.id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-bg-subtle cursor-pointer" style={{ paddingLeft: 8 + s.depth * 16 }} data-testid="framework-section">
          <ChevronRight className={cn("size-3.5 shrink-0 text-fg-subtle transition-transform", isOpen && "rotate-90")} aria-hidden />
          <span className="shrink-0 font-mono text-xs text-fg-muted">{s.originalId}</span>
          <span className="min-w-0 flex-1 truncate font-medium">{s.title}</span>
          {r && <span className="hidden shrink-0 text-[11px] tabular-nums text-fg-muted sm:inline">{r.assessed}/{r.total} assessed{r.pctPass != null ? ` · ${r.pctPass}% pass` : ""}</span>}
          <span className="shrink-0 rounded bg-bg-subtle px-1.5 text-[11px] tabular-nums text-fg-muted">{s.controlCount}</span>
        </button>
        {isOpen && (
          <ul role="group">
            {s.children.map(renderSection)}
            {s.controls.filter(matches).map((c) => <ControlRow key={c.id} c={c} depth={s.depth + 1} selected={selectedControl === c.id} onSelect={onSelectControl} />)}
          </ul>
        )}
      </li>
    );
  };

  return (
    <ul role="tree" aria-label="Framework sections and controls" className="space-y-0.5" data-testid="framework-tree">
      {roots.map(renderSection)}
      {unsectioned.filter(matches).map((c) => <ControlRow key={c.id} c={c} depth={0} selected={selectedControl === c.id} onSelect={onSelectControl} />)}
    </ul>
  );
}

function ControlRow({ c, depth, selected, onSelect }: { c: TreeControl; depth: number; selected: boolean; onSelect: (id: string) => void }) {
  return (
    <li role="treeitem" aria-level={depth + 1} aria-selected={selected}>
      <button onClick={() => onSelect(c.id)} data-testid="framework-control" data-control-id={c.id}
        className={cn("flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm hover:bg-bg-subtle cursor-pointer", selected && "bg-accent-soft")} style={{ paddingLeft: 30 + depth * 16 }}>
        <span className="shrink-0 font-mono text-xs text-fg-subtle">{c.originalId}</span>
        <span className="min-w-0 flex-1 truncate text-fg">{c.title}</span>
        {c.applicability?.shared && <span title="Shared control: assessed once across scopes" className="shrink-0 text-fg-subtle"><Share2 className="size-3.5" aria-label="Shared control" /></span>}
        {c.outcome && <OutcomeBadge outcome={c.outcome} />}
      </button>
    </li>
  );
}
