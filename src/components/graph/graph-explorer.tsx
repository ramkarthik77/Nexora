"use client";
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { Popover } from "radix-ui";
import {
  Expand, Filter, Focus, Info, List, Loader2, Maximize2, Minus, Plus, RotateCcw, Search, Share2, Siren, Tags, X, Zap, FileText,
} from "lucide-react";
import { api, useApi } from "@/lib/use-api";
import { cn, describeLocator } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, SeverityBadge } from "@/components/ui/badge";
import { Input } from "@/components/ui/inputs";
import { ErrorState, Skeleton, EmptyState } from "@/components/ui/states";
import { Drawer } from "@/components/ui/drawer";
import { EntityDrawer } from "@/components/estate/entity-drawer";
import { EntityIcon, REL_STATES, RelStateBadge, VerificationBadge, relLabel, typeLabel } from "@/components/estate/entity-meta";
import { useDebounced, useQueryParam } from "@/components/estate/use-query-param";
import {
  GROUP_LABELS, PERSPECTIVES, buildStyle, encodeNode, fcoseLayout, groupOf, isOwnershipEdge, loadCytoscape, readTheme,
  type Core, type GraphTheme, type NodeData, type NodeGroup, type Perspective,
} from "./graph-theme";

interface EdgeData { id: string; source: string; target: string; type: string; state: string; confidence: number; evidence: number }
interface GraphResp { nodes: NodeData[]; edges: EdgeData[]; truncated: boolean; totals?: { entities: number; relationships: number }; focus: string | null; tookMs: number; limit?: number }
interface BlastResp { root: { id: string; name: string; type: string }; affected: { id: string; type: string; name: string; depth: number; via: string; edgeId: string }[]; edgeIds: string[]; byType: Record<string, number> }

const STATES = ["confirmed", "inferred", "conflicting", "stale", "unknown"] as const;

export function GraphExplorer() {
  const sp = useSearchParams();
  const initialFocus = sp.get("focus");
  const [entityDrawer, setEntityDrawer] = useQueryParam("entity");
  const containerRef = React.useRef<HTMLDivElement>(null);
  const cyRef = React.useRef<Core | null>(null);
  const nodesRef = React.useRef(new Map<string, NodeData>());
  const edgesRef = React.useRef(new Map<string, EdgeData>());
  const themeRef = React.useRef<GraphTheme | null>(null);
  const [version, setVersion] = React.useState(0);
  const [status, setStatus] = React.useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [meta, setMeta] = React.useState<{ truncated: boolean; totals?: GraphResp["totals"]; tookMs?: number; limit?: number }>({ truncated: false });
  const [perspective, setPerspective] = React.useState<Perspective>((sp.get("perspective") as Perspective) || "architecture");
  const [selected, setSelected] = React.useState<string | null>(null);
  const [blast, setBlast] = React.useState<BlastResp | null>(null);
  const [hiddenTypes, setHiddenTypes] = React.useState<Set<string>>(new Set());
  const [hiddenStates, setHiddenStates] = React.useState<Set<string>>(new Set());
  const [hiddenRels, setHiddenRels] = React.useState<Set<string>>(new Set());
  const [edgeLabels, setEdgeLabels] = React.useState(false);
  const [legendOpen, setLegendOpen] = React.useState(true);
  const [listOpen, setListOpen] = React.useState(false);

  const perspectiveRef = React.useRef(perspective); perspectiveRef.current = perspective;
  const blastRef = React.useRef(blast); blastRef.current = blast;

  /** Write the perspective encoding into node data (Cytoscape transitions animate the change). */
  const encode = React.useCallback(() => {
    const cy = cyRef.current; const t = themeRef.current; if (!cy || !t) return;
    const b = blastRef.current;
    const blastInfo = perspectiveRef.current === "blast" && b ? { root: b.root.id, depth: new Map(b.affected.map((a) => [a.id, a.depth])) } : null;
    const pathEdges = new Set(blastInfo ? b!.edgeIds : []);
    cy.batch(() => {
      cy.nodes().forEach((n) => { const d = nodesRef.current.get(n.id()); if (d) n.data(encodeNode(d, perspectiveRef.current, t, blastInfo)); });
      cy.edges().forEach((e) => {
        e.toggleClass("path", pathEdges.has(e.id()));
        e.toggleClass("dim", (perspectiveRef.current === "dependencies" && isOwnershipEdge(e.data("type"))) || (perspectiveRef.current === "ownership" && !isOwnershipEdge(e.data("type")) && !["business_owner", "team", "owner", "person"].includes(e.source().data("type")) && !["business_owner", "team", "owner", "person"].includes(e.target().data("type"))) || (!!blastInfo && !pathEdges.has(e.id())));
      });
    });
  }, []);

  const applyFilters = React.useCallback(() => {
    const cy = cyRef.current; if (!cy) return;
    cy.batch(() => {
      cy.nodes().forEach((n) => { n.toggleClass("filtered", hiddenTypes.has(n.data("type"))); });
      cy.edges().forEach((e) => { e.toggleClass("filtered", hiddenStates.has(e.data("state")) || hiddenRels.has(e.data("type"))); });
    });
  }, [hiddenTypes, hiddenStates, hiddenRels]);

  /** Merge a server response into the graph. New nodes start next to their anchor so expansion animates outward. */
  const merge = React.useCallback((resp: Pick<GraphResp, "nodes" | "edges">, opts: { anchor?: string; replace?: boolean } = {}) => {
    const cy = cyRef.current; const t = themeRef.current; if (!cy || !t) return 0;
    if (opts.replace) { cy.elements().remove(); nodesRef.current.clear(); edgesRef.current.clear(); }
    const anchor = opts.anchor ? cy.getElementById(opts.anchor) : null;
    const ap = anchor && anchor.nonempty() ? anchor.position() : null;
    let added = 0;
    cy.batch(() => {
      for (const n of resp.nodes) {
        nodesRef.current.set(n.id, n);
        const existing = cy.getElementById(n.id);
        const enc = encodeNode(n, perspectiveRef.current, t, null);
        if (existing.nonempty()) { existing.data({ ...enc, hidden: n.hidden }); continue; }
        added++;
        cy.add({ group: "nodes", data: { id: n.id, type: n.type, name: n.name, ...enc }, position: ap ? { x: ap.x + (Math.random() - 0.5) * 60, y: ap.y + (Math.random() - 0.5) * 60 } : undefined });
      }
      for (const e of resp.edges) {
        if (edgesRef.current.has(e.id) || cy.getElementById(e.source).empty() || cy.getElementById(e.target).empty()) continue;
        edgesRef.current.set(e.id, e);
        cy.add({ group: "edges", data: { ...e, typeLabel: relLabel(e.type) } });
      }
    });
    setVersion((v) => v + 1);
    return added;
  }, []);

  const runLayout = React.useCallback((first: boolean) => {
    const cy = cyRef.current; if (!cy || cy.nodes().length === 0) return;
    cy.layout(fcoseLayout({ randomize: first, animate: !first || cy.nodes().length < 600, count: cy.nodes().length, fit: true })).run();
  }, []);

  const load = React.useCallback(async (url: string, opts: { anchor?: string; replace?: boolean } = {}) => {
    setBusy(true); setError(null);
    try {
      const resp = await api<GraphResp>(url);
      const added = merge(resp, opts);
      setMeta({ truncated: resp.truncated, totals: resp.totals ?? meta.totals, tookMs: resp.tookMs, limit: resp.limit });
      if (opts.replace || added > 0) runLayout(!!opts.replace);
      encode();
      setStatus("ready");
      return resp;
    } catch (e: any) {
      setError(e.message); if (opts.replace) setStatus("error");
      return null;
    } finally { setBusy(false); }
  }, [merge, runLayout, encode, meta.totals]);

  // Init Cytoscape once.
  React.useEffect(() => {
    let alive = true; let observer: MutationObserver | null = null;
    loadCytoscape().then((cytoscape) => {
      if (!alive || !containerRef.current) return;
      themeRef.current = readTheme();
      const cy = cytoscape({ container: containerRef.current, style: buildStyle(themeRef.current), minZoom: 0.08, maxZoom: 3.5, wheelSensitivity: 0.25, boxSelectionEnabled: false, selectionType: "single" });
      cyRef.current = cy;
      cy.on("tap", "node", (ev) => setSelected(ev.target.id()));
      cy.on("tap", (ev) => { if (ev.target === cy) setSelected(null); });
      cy.on("dbltap", "node", (ev) => { const id = ev.target.id(); setSelected(id); load(`/api/graph?focus=${id}&depth=1`, { anchor: id }); });
      observer = new MutationObserver(() => {
        themeRef.current = readTheme();
        cy.style(buildStyle(themeRef.current) as any);
        encode();
      });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      load(initialFocus ? `/api/graph?focus=${initialFocus}&depth=2&limit=400` : "/api/graph?limit=400", { replace: true }).then(() => {
        if (initialFocus && cyRef.current?.getElementById(initialFocus).nonempty()) setSelected(initialFocus);
      });
    }).catch((e) => { setError(`The graph engine failed to load: ${e.message}`); setStatus("error"); });
    return () => { alive = false; observer?.disconnect(); cyRef.current?.destroy(); cyRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => { applyFilters(); }, [applyFilters, version]);
  React.useEffect(() => { if (selected) setLegendOpen(false); }, [selected]);
  React.useEffect(() => { encode(); }, [perspective, blast, encode, version]);
  React.useEffect(() => { const cy = cyRef.current; if (cy) cy.edges().toggleClass("labels", edgeLabels); }, [edgeLabels, version]);

  // Selection highlight: neighbourhood emphasised, the rest recedes.
  React.useEffect(() => {
    const cy = cyRef.current; if (!cy) return;
    cy.batch(() => {
      cy.elements().removeClass("hl");
      cy.nodes().unselect();
      if (selected) {
        const n = cy.getElementById(selected);
        if (n.nonempty()) { n.select(); n.closedNeighborhood().addClass("hl"); }
      }
    });
  }, [selected, version]);

  // Blast radius: fetch downstream dependents for the selected node and pull missing nodes into view.
  React.useEffect(() => {
    if (perspective !== "blast" || !selected) { setBlast(null); return; }
    let alive = true;
    (async () => {
      setBusy(true);
      try {
        const b = await api<BlastResp>(`/api/graph/blast?id=${selected}`);
        if (!alive) return;
        const missing = [selected, ...b.affected.map((a) => a.id)].filter((id) => !nodesRef.current.has(id)).slice(0, 400);
        if (missing.length) {
          const resp = await api<GraphResp>(`/api/graph?ids=${[...missing, ...b.affected.slice(0, 400).map((a) => a.id), selected].slice(0, 800).join(",")}`);
          const added = merge(resp, { anchor: selected });
          if (added) runLayout(false);
        }
        setBlast(b);
        setTimeout(() => {
          const cy = cyRef.current; if (!cy || !alive) return;
          const ids = new Set([selected, ...b.affected.map((a) => a.id)]);
          const eles = cy.nodes().filter((n) => ids.has(n.id()));
          if (eles.nonempty()) cy.animate({ fit: { eles, padding: 60 } } as any, { duration: 500, easing: "ease-in-out-cubic" });
        }, 750);
      } catch (e: any) { setError(e.message); } finally { setBusy(false); }
    })();
    return () => { alive = false; };
  }, [perspective, selected, merge, runLayout]);

  const focusNode = React.useCallback((id: string) => {
    const cy = cyRef.current; if (!cy) return;
    const n = cy.getElementById(id);
    if (n.empty()) return;
    setSelected(id);
    cy.animate({ center: { eles: n }, zoom: Math.max(cy.zoom(), 1.15) } as any, { duration: 450, easing: "ease-in-out-cubic" });
  }, []);

  const goTo = React.useCallback(async (id: string) => {
    if (!nodesRef.current.has(id)) await load(`/api/graph?focus=${id}&depth=1`, {});
    setTimeout(() => focusNode(id), 80);
  }, [load, focusNode]);

  const reset = () => { setSelected(null); setBlast(null); load("/api/graph?limit=400", { replace: true }); };
  const refocus = (id: string) => { setSelected(id); load(`/api/graph?focus=${id}&depth=2&limit=400`, { replace: true }).then(() => setTimeout(() => focusNode(id), 650)); };
  const zoom = (f: number) => { const cy = cyRef.current; if (cy) cy.animate({ zoom: { level: cy.zoom() * f, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } } } as any, { duration: 200 }); };
  const fit = () => cyRef.current?.animate({ fit: { eles: cyRef.current.elements(":visible"), padding: 40 } } as any, { duration: 400 });

  const nodes = React.useMemo(() => [...nodesRef.current.values()], [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const edges = React.useMemo(() => [...edgesRef.current.values()], [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const typeCounts = React.useMemo(() => count(nodes.map((n) => n.type)), [nodes]);
  const relCounts = React.useMemo(() => count(edges.map((e) => e.type)), [edges]);
  const stateCounts = React.useMemo(() => count(edges.map((e) => e.state)), [edges]);
  const filterCount = hiddenTypes.size + hiddenStates.size + hiddenRels.size;
  const selectedNode = selected ? nodesRef.current.get(selected) ?? null : null;

  return (
    <div className="-mx-3 -my-5 flex h-[calc(100dvh-3.5rem)] flex-col sm:-mx-6 sm:-my-6">
      {/* Toolbar */}
      <div className="relative z-20 flex flex-wrap items-center gap-2 border-b border-border bg-panel/80 px-3 py-2 backdrop-blur sm:px-4">
        <div className="mr-1 min-w-0 sr-only 2xl:not-sr-only">
          <h1 className="text-sm font-semibold leading-tight">Estate knowledge graph</h1>
          <p className="text-[11px] text-fg-subtle">{nodes.length.toLocaleString()} of {meta.totals?.entities.toLocaleString() ?? "…"} entities · {edges.length.toLocaleString()} relationships{meta.tookMs != null && ` · ${meta.tookMs} ms`}</p>
        </div>
        <GraphSearch onPick={goTo} />
        <div role="radiogroup" aria-label="Perspective" className="flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-border bg-bg-subtle p-0.5 scrollbar-thin">
          {PERSPECTIVES.map((p) => (
            <button key={p.id} role="radio" aria-checked={perspective === p.id} title={p.description} data-testid={`perspective-${p.id}`} onClick={() => setPerspective(p.id)}
              className={cn("relative whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer", perspective === p.id ? "text-fg" : "text-fg-muted hover:text-fg")}>
              {perspective === p.id && <motion.span layoutId="persp" className="absolute inset-0 rounded-md bg-panel shadow-sm" transition={{ type: "spring", bounce: 0.15, duration: 0.35 }} />}
              <span className="relative">{p.label}</span>
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Popover.Root>
            <Popover.Trigger asChild><Button size="sm" data-testid="graph-filters"><Filter />Filters{filterCount > 0 && <Badge tone="accent">{filterCount}</Badge>}</Button></Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" sideOffset={6} className="z-40 max-h-[70vh] w-[min(92vw,380px)] overflow-y-auto rounded-xl border border-border bg-panel p-3 shadow-xl scrollbar-thin">
                <FilterSection title="Relationship state" items={STATES.filter((s) => stateCounts[s]).map((s) => ({ value: s, count: stateCounts[s], label: <RelStateBadge state={s} /> }))} hidden={hiddenStates} setHidden={setHiddenStates} testId="filter-state" />
                <FilterSection title="Entity type" items={Object.entries(typeCounts).sort((a, b) => b[1] - a[1]).map(([t, n]) => ({ value: t, count: n, label: <span className="inline-flex items-center gap-1.5"><EntityIcon type={t} className="size-3.5 text-fg-muted" />{typeLabel(t)}</span> }))} hidden={hiddenTypes} setHidden={setHiddenTypes} testId="filter-type" />
                <FilterSection title="Relationship type" items={Object.entries(relCounts).sort((a, b) => b[1] - a[1]).map(([t, n]) => ({ value: t, count: n, label: relLabel(t) }))} hidden={hiddenRels} setHidden={setHiddenRels} testId="filter-rel" />
                {filterCount > 0 && <Button size="sm" variant="ghost" className="mt-1 w-full" onClick={() => { setHiddenTypes(new Set()); setHiddenStates(new Set()); setHiddenRels(new Set()); }}>Show everything</Button>}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <Button size="icon" variant="ghost" aria-label={edgeLabels ? "Hide relationship labels" : "Show relationship labels"} aria-pressed={edgeLabels} onClick={() => setEdgeLabels(!edgeLabels)} title="Relationship labels"><Tags /></Button>
          <Button size="icon" variant="ghost" aria-label="List visible entities" onClick={() => setListOpen(true)} title="List view"><List /></Button>
          <Button size="icon" variant="ghost" aria-label="Reset to estate overview" onClick={reset} title="Reset to overview"><RotateCcw /></Button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden bg-bg">
        <div className="pointer-events-none absolute inset-0 opacity-[0.5] [background-image:radial-gradient(hsl(var(--border))_1px,transparent_1px)] [background-size:22px_22px]" aria-hidden />
        <div className="absolute inset-0"><div ref={containerRef} data-testid="graph-canvas" className="h-full w-full" role="img" aria-label={`Knowledge graph with ${nodes.length} entities and ${edges.length} relationships. Use search or the list view to navigate by keyboard.`} /></div>

        {status === "loading" && (
          <div className="absolute inset-0 grid place-items-center">
            <div className="flex flex-col items-center gap-3 text-sm text-fg-muted"><Loader2 className="size-6 animate-spin text-accent" />Projecting relationships…</div>
          </div>
        )}
        {status === "error" && <div className="absolute inset-x-4 top-4 mx-auto max-w-lg"><ErrorState message={error ?? "Graph failed to load."} onRetry={reset} /></div>}
        {status === "ready" && nodes.length === 0 && (
          <div className="absolute inset-0 grid place-items-center p-6">
            <div className="max-w-md rounded-xl border border-border bg-panel shadow-sm"><EmptyState icon={Share2} title="No relationships to explore yet" description="The graph is a projection of validated relationships. Build intelligence from your evidence folder to populate it." action={<Button asChild variant="primary" size="sm"><Link href="/overview/build">Build Estate Intelligence</Link></Button>} /></div>
          </div>
        )}

        {/* Status chips */}
        <div className="pointer-events-none absolute left-3 top-3 flex max-w-[calc(100%-1.5rem)] flex-col gap-2">
          {status === "ready" && nodes.length > 0 && (
            <div className="w-fit rounded-lg border border-border bg-panel/90 px-2.5 py-1 text-[11px] text-fg-muted shadow-sm backdrop-blur 2xl:hidden" data-testid="graph-counts">
              {nodes.length.toLocaleString()} of {meta.totals?.entities.toLocaleString() ?? "…"} entities · {edges.length.toLocaleString()} relationships{meta.tookMs != null && ` · ${meta.tookMs} ms`}
            </div>
          )}
          <AnimatePresence>
            {meta.truncated && (
              <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="pointer-events-auto flex items-center gap-2 rounded-lg border border-border bg-panel/95 px-3 py-1.5 text-xs shadow-sm">
                <Info className="size-3.5 text-accent" />Showing the {nodes.length} most connected entities. Search, or double-click a node to expand its neighbours.
              </motion.div>
            )}
            {error && status === "ready" && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="pointer-events-auto flex items-center gap-2 rounded-lg border border-critical/30 bg-panel px-3 py-1.5 text-xs text-critical shadow-sm" role="alert">
                {error}<button className="underline" onClick={() => setError(null)}>Dismiss</button>
              </motion.div>
            )}
            {busy && status === "ready" && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex w-fit items-center gap-2 rounded-lg border border-border bg-panel/95 px-3 py-1.5 text-xs text-fg-muted shadow-sm"><Loader2 className="size-3.5 animate-spin" />Loading…</motion.div>
            )}
            {perspective === "blast" && !selected && status === "ready" && (
              <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="pointer-events-auto flex w-fit items-center gap-2 rounded-lg border border-critical/30 bg-panel/95 px-3 py-1.5 text-xs shadow-sm"><Zap className="size-3.5 text-critical" />Select an entity to see its incident blast radius.</motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Zoom controls */}
        <div className="absolute bottom-3 left-3 flex flex-col overflow-hidden rounded-lg border border-border bg-panel shadow-sm">
          <button aria-label="Zoom in" onClick={() => zoom(1.3)} className="p-2 hover:bg-bg-subtle cursor-pointer"><Plus className="size-4" /></button>
          <button aria-label="Zoom out" onClick={() => zoom(1 / 1.3)} className="border-t border-border p-2 hover:bg-bg-subtle cursor-pointer"><Minus className="size-4" /></button>
          <button aria-label="Fit to screen" data-testid="graph-fit" onClick={fit} className="border-t border-border p-2 hover:bg-bg-subtle cursor-pointer"><Maximize2 className="size-4" /></button>
        </div>

        <Legend shifted={!!selectedNode} open={legendOpen} onToggle={() => setLegendOpen(!legendOpen)} perspective={perspective} groups={[...new Set(nodes.map((n) => groupOf(n.type)))]} />

        <AnimatePresence>
          {selectedNode && (
            <NodePanel key={selectedNode.id} node={selectedNode} perspective={perspective} blast={blast?.root.id === selectedNode.id ? blast : null}
              onClose={() => setSelected(null)} onExpand={() => load(`/api/graph?focus=${selectedNode.id}&depth=1`, { anchor: selectedNode.id })}
              onRefocus={() => refocus(selectedNode.id)} onBlast={() => setPerspective("blast")} onDetails={() => setEntityDrawer(selectedNode.id)} onPick={goTo} />
          )}
        </AnimatePresence>
      </div>

      <Drawer open={listOpen} onOpenChange={setListOpen} title="Entities in view" description={`${nodes.length} loaded entities — select one to focus it in the graph.`}>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {[...nodes].sort((a, b) => a.name.localeCompare(b.name)).map((n) => (
            <li key={n.id}><button onClick={() => { setListOpen(false); setTimeout(() => focusNode(n.id), 150); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-bg-subtle cursor-pointer">
              <EntityIcon type={n.type} className="text-fg-muted" /><span className="min-w-0 flex-1 truncate">{n.name}</span><span className="text-xs text-fg-subtle">{typeLabel(n.type)}</span>
              {n.findings.maxSeverity && <SeverityBadge severity={n.findings.maxSeverity} />}
            </button></li>
          ))}
        </ul>
      </Drawer>
      <EntityDrawer entityId={entityDrawer} onClose={() => setEntityDrawer(null)} onSelectEntity={setEntityDrawer} />
    </div>
  );
}

function count(xs: string[]) { const m: Record<string, number> = {}; for (const x of xs) m[x] = (m[x] ?? 0) + 1; return m; }

function FilterSection({ title, items, hidden, setHidden, testId }: { title: string; items: { value: string; count: number; label: React.ReactNode }[]; hidden: Set<string>; setHidden: (s: Set<string>) => void; testId: string }) {
  if (!items.length) return null;
  return (
    <fieldset className="mb-3">
      <legend className="mb-1.5 flex w-full items-center justify-between text-xs font-semibold text-fg-muted">{title}
        <span className="flex gap-2 font-normal">
          <button className="text-accent hover:underline cursor-pointer" onClick={() => setHidden(new Set())}>All</button>
          <button className="text-accent hover:underline cursor-pointer" onClick={() => setHidden(new Set(items.map((i) => i.value)))}>None</button>
        </span>
      </legend>
      <div className="space-y-0.5">
        {items.map((i) => (
          <label key={i.value} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-bg-subtle">
            <input type="checkbox" data-testid={`${testId}-${i.value}`} checked={!hidden.has(i.value)} className="accent-[hsl(var(--accent))]"
              onChange={(e) => { const n = new Set(hidden); if (e.target.checked) n.delete(i.value); else n.add(i.value); setHidden(n); }} />
            <span className="min-w-0 flex-1 truncate">{i.label}</span><span className="text-xs tabular-nums text-fg-subtle">{i.count}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function GraphSearch({ onPick }: { onPick: (id: string) => void }) {
  const [term, setTerm] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const q = useDebounced(term.trim(), 180);
  const { data, loading } = useApi<{ rows: { id: string; name: string; type: string }[] }>(q ? `/api/entities?q=${encodeURIComponent(q)}&pageSize=8` : null);
  const rows = q ? data?.rows ?? [] : [];
  const pick = (id: string) => { onPick(id); setOpen(false); setTerm(""); };
  return (
    <div className="relative w-full sm:w-64">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
      <Input role="combobox" aria-expanded={open && rows.length > 0} aria-controls="graph-search-results" aria-label="Search entities to focus" data-testid="graph-search" value={term} placeholder="Search to focus…" className="pl-8"
        onChange={(e) => { setTerm(e.target.value); setOpen(true); setActive(0); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          else if (e.key === "Enter" && rows[active]) { e.preventDefault(); pick(rows[active].id); }
          else if (e.key === "Escape") setOpen(false);
        }} />
      {open && q && (
        <ul id="graph-search-results" role="listbox" className="absolute left-0 right-0 top-9 z-30 overflow-hidden rounded-lg border border-border bg-panel py-1 shadow-xl">
          {loading && !rows.length && <li className="px-3 py-2 text-xs text-fg-muted">Searching…</li>}
          {!loading && !rows.length && <li className="px-3 py-2 text-xs text-fg-muted">No entities match “{q}”.</li>}
          {rows.map((r, i) => (
            <li key={r.id} role="option" aria-selected={i === active}>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r.id)} data-testid="graph-search-result"
                className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm cursor-pointer", i === active ? "bg-accent-soft text-accent" : "hover:bg-bg-subtle")}>
                <EntityIcon type={r.type} className="size-3.5" /><span className="min-w-0 flex-1 truncate">{r.name}</span><span className="text-[11px] text-fg-subtle">{typeLabel(r.type)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Legend({ open, onToggle, perspective, groups, shifted }: { shifted: boolean; open: boolean; onToggle: () => void; perspective: Perspective; groups: NodeGroup[] }) {
  const [theme, setTheme] = React.useState<ReturnType<typeof readTheme> | null>(null);
  React.useEffect(() => {
    setTheme(readTheme());
    const o = new MutationObserver(() => setTheme(readTheme()));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => o.disconnect();
  }, []);
  const p = PERSPECTIVES.find((x) => x.id === perspective)!;
  return (
    <div data-testid="graph-legend" className={cn("absolute bottom-3 hidden w-60 overflow-hidden rounded-xl border border-border bg-panel/95 text-xs shadow-sm backdrop-blur transition-[right] duration-200 sm:block", shifted ? "right-3 sm:right-[21.5rem]" : "right-3")}>
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-center justify-between px-3 py-2 font-semibold cursor-pointer">Legend <span className="font-normal text-fg-subtle">{open ? "Hide" : "Show"}</span></button>
      {open && theme && (
        <div className="space-y-3 border-t border-border px-3 py-2.5">
          <p className="text-fg-muted">{p.description}</p>
          <div>
            <p className="mb-1 font-medium text-fg-muted">Relationships</p>
            <ul className="space-y-1">
              {STATES.map((s) => (
                <li key={s} className="flex items-center gap-2" title={REL_STATES[s].hint}>
                  <svg width="34" height="8" aria-hidden><line x1="2" y1="4" x2="32" y2="4" strokeLinecap="round"
                    stroke={s === "confirmed" ? theme.ok : s === "inferred" ? theme.accent : s === "conflicting" ? theme.high : theme.fgSubtle}
                    strokeOpacity={s === "stale" ? 0.35 : 1} strokeWidth={s === "conflicting" ? 2.6 : 1.6} strokeDasharray={s === "inferred" ? "5 3" : s === "unknown" ? "1.5 3" : undefined} /></svg>
                  {REL_STATES[s].label}
                </li>
              ))}
            </ul>
          </div>
          {perspective === "architecture" && (
            <div>
              <p className="mb-1 font-medium text-fg-muted">Entity domains</p>
              <ul className="space-y-1">{groups.map((g) => <li key={g} className="flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{ background: theme.groups[g] }} />{GROUP_LABELS[g]}</li>)}</ul>
              <p className="mt-1.5 text-fg-subtle">Shape shows type: ▢ application · ◇ infrastructure · ⬡ platform · ○ website · ⬭ repository.</p>
            </div>
          )}
          {perspective === "security" && <Swatches items={[["Critical", theme.critical], ["High", theme.high], ["Medium", theme.medium], ["Low", theme.low], ["No open findings", theme.border]]} note="Size grows with the number of open findings." />}
          {perspective === "evidence" && <Swatches items={[["Covered", theme.ok], ["Open gaps / incomplete", theme.medium], ["No source evidence", theme.critical], ["Stale", theme.border]]} />}
          {perspective === "ownership" && <Swatches items={[["Owner", theme.accent], ["Has an owner", theme.ok], ["No owner (dashed)", theme.high]]} />}
          {perspective === "dependencies" && <Swatches items={[["Shared (3+ links)", theme.accent], ["Leaf", theme.border]]} note="Size grows with the number of dependents." />}
          {perspective === "blast" && <Swatches items={[["Failed entity", theme.critical], ["Direct dependents", theme.high], ["Indirect dependents", theme.medium], ["Unaffected", theme.border]]} />}
          <p className="text-fg-subtle">“+N more” = neighbours not loaded yet. Double-click to expand.</p>
        </div>
      )}
    </div>
  );
}

function Swatches({ items, note }: { items: [string, string][]; note?: string }) {
  return (
    <div>
      <ul className="space-y-1">{items.map(([l, c]) => <li key={l} className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: c }} />{l}</li>)}</ul>
      {note && <p className="mt-1 text-fg-subtle">{note}</p>}
    </div>
  );
}

interface EntityDetail { provenance: { id: string; documentId: string; documentName: string; locator: unknown; predicate: string }[]; relationships: { state: string }[]; findings: { id: string; ref: string; title: string; severity: string; status: string }[]; gaps: { id: string; gapType: string; status: string }[] }

function NodePanel({ node, perspective, blast, onClose, onExpand, onRefocus, onBlast, onDetails, onPick }: {
  node: NodeData; perspective: Perspective; blast: BlastResp | null; onClose: () => void; onExpand: () => void; onRefocus: () => void; onBlast: () => void; onDetails: () => void; onPick: (id: string) => void;
}) {
  const { data, loading } = useApi<EntityDetail>(`/api/entities/${node.id}`);
  const docs = data ? [...new Map(data.provenance.map((c) => [c.documentId, c])).values()].slice(0, 4) : [];
  return (
    <motion.aside data-testid="graph-node-panel" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      className="absolute inset-x-2 bottom-2 z-20 max-h-[60%] overflow-y-auto rounded-xl border border-border bg-panel shadow-xl scrollbar-thin sm:inset-x-auto sm:bottom-auto sm:right-3 sm:top-3 sm:max-h-[calc(100%-1.5rem)] sm:w-80">
      <div className="flex items-start gap-2 border-b border-border p-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-bg-subtle"><EntityIcon type={node.type} className="text-accent" /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold" title={node.name}>{node.name}</p>
          <p className="text-xs text-fg-muted">{typeLabel(node.type)} · {node.category}</p>
        </div>
        <button aria-label="Close details" onClick={onClose} className="rounded-md p-1 text-fg-muted hover:bg-bg-subtle hover:text-fg cursor-pointer"><X className="size-4" /></button>
      </div>
      <div className="space-y-3 p-3 text-sm">
        <div className="flex flex-wrap gap-1.5">
          <VerificationBadge status={node.verificationStatus} />
          <Badge tone={node.covered ? "ok" : "medium"}>{node.covered ? "Evidence covered" : "Evidence incomplete"}</Badge>
          {node.findings.maxSeverity && <SeverityBadge severity={node.findings.maxSeverity} />}
          {node.conflicts > 0 && <Badge tone="high">{node.conflicts} conflict{node.conflicts > 1 ? "s" : ""}</Badge>}
          {!node.hasOwner && ["application", "website", "repository", "dispatcher", "cdn", "waf", "certificate"].includes(node.type) && <Badge tone="high">No owner</Badge>}
        </div>
        <dl className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-bg-subtle p-1.5"><dt className="text-[10px] text-fg-muted">Links</dt><dd className="font-semibold tabular-nums">{node.degree}</dd></div>
          <div className="rounded-lg bg-bg-subtle p-1.5"><dt className="text-[10px] text-fg-muted">Findings</dt><dd className="font-semibold tabular-nums">{node.findings.open}</dd></div>
          <div className="rounded-lg bg-bg-subtle p-1.5"><dt className="text-[10px] text-fg-muted">Claims</dt><dd className="font-semibold tabular-nums">{node.evidence}</dd></div>
        </dl>
        <div className="grid grid-cols-2 gap-1.5">
          <Button size="sm" variant="primary" onClick={onExpand} disabled={node.hidden === 0} data-testid="graph-expand"><Expand />{node.hidden ? `Expand ${node.hidden}` : "All loaded"}</Button>
          <Button size="sm" onClick={onRefocus}><Focus />Focus here</Button>
          <Button size="sm" onClick={onBlast} variant={perspective === "blast" ? "secondary" : "secondary"} data-testid="graph-blast"><Zap className="text-critical" />Blast radius</Button>
          <Button size="sm" onClick={onDetails} data-testid="graph-details"><Info />Full details</Button>
        </div>

        {perspective === "blast" && blast && (
          <section className="rounded-lg border border-critical/25 bg-critical/5 p-2.5" data-testid="blast-summary">
            <p className="font-medium">If {node.name} fails</p>
            <p className="text-xs text-fg-muted">{blast.affected.length} downstream dependent{blast.affected.length === 1 ? "" : "s"} across {Object.keys(blast.byType).length} types (potential impact).</p>
            <div className="mt-1.5 flex flex-wrap gap-1">{Object.entries(blast.byType).sort((a, b) => b[1] - a[1]).map(([t, n]) => <Badge key={t} tone="high">{n} {typeLabel(t)}{n > 1 ? "s" : ""}</Badge>)}</div>
            <ul className="mt-2 max-h-36 space-y-0.5 overflow-y-auto text-xs scrollbar-thin">
              {blast.affected.sort((a, b) => a.depth - b.depth).slice(0, 60).map((a) => (
                <li key={a.id}><button onClick={() => onPick(a.id)} className="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-bg-subtle cursor-pointer"><EntityIcon type={a.type} className="size-3 text-fg-muted" /><span className="min-w-0 flex-1 truncate">{a.name}</span><span className="text-fg-subtle">hop {a.depth}</span></button></li>
              ))}
            </ul>
            <Button asChild size="sm" variant="secondary" className="mt-2 w-full"><Link href={`/response/investigations?target=${node.id}`}><Siren />Open investigation</Link></Button>
          </section>
        )}

        <section>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Source evidence</h3>
          {loading && !data ? <Skeleton className="h-16" /> : docs.length ? (
            <ul className="space-y-1">
              {docs.map((c) => (
                <li key={c.id}><Link href={`/estate/evidence?document=${c.documentId}`} className="flex items-start gap-1.5 rounded-md px-1 py-1 text-xs hover:bg-bg-subtle">
                  <FileText className="mt-0.5 size-3.5 shrink-0 text-accent" /><span className="min-w-0"><span className="block truncate font-medium">{c.documentName}</span><span className="text-fg-subtle">{describeLocator(c.locator)}</span></span>
                </Link></li>
              ))}
              {data && data.provenance.length > docs.length && <li className="px-1 text-[11px] text-fg-subtle">{data.provenance.length} claims in total — see full details.</li>}
            </ul>
          ) : <p className="text-xs text-fg-muted">No direct source claims (entity inferred through relationships).</p>}
        </section>
        {data && data.findings.length > 0 && (
          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Findings</h3>
            <ul className="space-y-1">{data.findings.slice(0, 4).map((f) => <li key={f.id}><Link href={`/security/findings?finding=${f.id}`} className="flex items-center gap-1.5 rounded-md px-1 py-1 text-xs hover:bg-bg-subtle"><SeverityBadge severity={f.severity} /><span className="truncate">{f.title}</span></Link></li>)}</ul>
          </section>
        )}
        {data && data.relationships.length > 0 && (
          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Relationship confidence</h3>
            <div className="flex flex-wrap gap-1.5">{Object.entries(count(data.relationships.map((r) => r.state))).map(([s, n]) => <span key={s} className="inline-flex items-center gap-1 text-xs"><RelStateBadge state={s} />{n}</span>)}</div>
          </section>
        )}
      </div>
    </motion.aside>
  );
}

