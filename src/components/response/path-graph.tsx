"use client";
import * as React from "react";
import { useTheme } from "next-themes";
import { Maximize2 } from "lucide-react";
import { loadCytoscape, readTheme, groupOf, shapeOf, type Core } from "@/components/graph/graph-theme";
import { Skeleton } from "@/components/ui/states";
import { Button } from "@/components/ui/button";

export interface PathGraphData {
  nodes: { id: string; name: string; type: string; role: "target" | "confirmed" | "potential" | "exposed" }[];
  edges: { id: string; source: string; target: string; type: string; state: string }[];
}

/** Compact blast-radius path view: target at the root, confirmed impact solid, potential impact dashed. */
export function PathGraph({ data, onSelect, height = 380 }: { data: PathGraphData; onSelect?: (id: string) => void; height?: number }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const cyRef = React.useRef<Core | null>(null);
  const { resolvedTheme } = useTheme();
  const [ready, setReady] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);

  React.useEffect(() => {
    let alive = true;
    let cy: Core | null = null;
    loadCytoscape().then((cytoscape) => {
      if (!alive || !ref.current) return;
      const t = readTheme();
      const roleColor = { target: t.critical, confirmed: t.high, potential: t.medium, exposed: t.accent };
      // Dense fans: leaf website/domain labels and edge labels would collide; they stay available on hover and in the path list.
      const dense = data.nodes.length > 14;
      const quiet = (n: PathGraphData["nodes"][number]) => dense && n.role !== "target" && (n.type === "website" || n.type === "domain");
      cy = cytoscape({
        container: ref.current,
        elements: [
          ...data.nodes.map((n) => ({ data: { id: n.id, full: n.name, label: quiet(n) ? "" : n.name.length > 26 ? n.name.slice(0, 25) + "…" : n.name, role: n.role, color: n.role === "potential" ? t.panel : roleColor[n.role], border: roleColor[n.role], shape: shapeOf(n.type), group: groupOf(n.type) } })),
          ...data.edges.map((e) => ({ data: { id: e.id, source: e.source, target: e.target, state: e.state, label: dense ? "" : e.type.replace(/_/g, " ") } })),
        ],
        style: [
          { selector: "node", style: { "background-color": "data(color)", "border-color": "data(border)", "border-width": 2, shape: "data(shape)" as any, width: 22, height: 22, label: "data(label)", color: t.fg, "font-size": 10, "text-valign": "bottom", "text-margin-y": 4, "text-outline-color": t.bg, "text-outline-width": 2, "text-wrap": "ellipsis", "text-max-width": "120px" } },
          { selector: "node[role = 'target']", style: { width: 34, height: 34, "border-width": 4, "font-weight": 600 as any } },
          { selector: "node[role = 'potential']", style: { "border-style": "dashed" } },
          { selector: "edge", style: { width: 1.6, "curve-style": "bezier", "line-color": t.fgMuted, "target-arrow-color": t.fgMuted, "target-arrow-shape": "triangle", "arrow-scale": 0.7, label: "data(label)", "font-size": 8, color: t.fgSubtle, "text-rotation": "autorotate", "text-outline-color": t.bg, "text-outline-width": 2, "min-zoomed-font-size": 8 } },
          { selector: "edge[state = 'confirmed']", style: { "line-color": t.ok, "target-arrow-color": t.ok } },
          { selector: "edge[state = 'inferred']", style: { "line-style": "dashed", "line-color": t.accent, "target-arrow-color": t.accent } },
          { selector: "edge[state = 'stale']", style: { opacity: 0.5 } },
          { selector: "edge[state = 'unknown']", style: { "line-style": "dotted" } },
          { selector: "edge[state = 'conflicting']", style: { "line-color": t.high, "target-arrow-color": t.high, width: 2.4 } },
          { selector: "node.hover", style: { label: "data(full)", "z-index": 10 } },
          { selector: "node:selected", style: { "overlay-color": t.accent, "overlay-opacity": 0.18, "overlay-padding": 6 } },
        ],
        layout: { name: "breadthfirst", directed: false, roots: data.nodes.filter((n) => n.role === "target").map((n) => `#${CSS.escape(n.id)}`).join(","), spacingFactor: 1.1, padding: 24, animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches, animationDuration: 400 } as any,
        wheelSensitivity: 0.25, minZoom: 0.2, maxZoom: 2.5,
      });
      cy.on("tap", "node", (e) => onSelect?.(e.target.id()));
      cy.on("mouseover", "node", (e) => e.target.addClass("hover"));
      cy.on("mouseout", "node", (e) => e.target.removeClass("hover"));
      cyRef.current = cy;
      setReady(true);
    }).catch((e) => setFailed(e?.message ?? "Graph failed to load"));
    return () => { alive = false; cy?.destroy(); cyRef.current = null; };
  }, [data, resolvedTheme, onSelect]);

  if (failed) return <p className="text-sm text-critical">{failed}</p>;
  return (
    <div className="relative rounded-lg border border-border bg-bg-subtle/40" style={{ height }}>
      {!ready && <Skeleton className="absolute inset-0" />}
      <div ref={ref} className="h-full w-full" role="img" aria-label={`Dependency paths: ${data.nodes.length} entities, ${data.edges.length} relationships`} data-testid="blast-graph" />
      <Button size="icon" variant="ghost" className="absolute right-2 top-2 bg-panel/80" aria-label="Fit graph" onClick={() => cyRef.current?.fit(undefined, 24)}><Maximize2 /></Button>
      <ul className="absolute bottom-2 left-2 flex flex-wrap gap-x-3 gap-y-1 rounded-md bg-panel/90 px-2 py-1 text-[10px] text-fg-muted">
        <li className="flex items-center gap-1"><span className="size-2.5 rounded-full border-2 border-critical bg-critical" aria-hidden />Target</li>
        <li className="flex items-center gap-1"><span className="size-2.5 rounded-full border-2 border-high bg-high" aria-hidden />Confirmed impact</li>
        <li className="flex items-center gap-1"><span className="size-2.5 rounded-full border-2 border-dashed border-medium" aria-hidden />Potential impact</li>
        <li className="flex items-center gap-1"><svg width="14" height="4" aria-hidden><line x1="0" y1="2" x2="14" y2="2" stroke="hsl(var(--ok))" strokeWidth="2" /></svg>Confirmed link</li>
        <li className="flex items-center gap-1"><svg width="14" height="4" aria-hidden><line x1="0" y1="2" x2="14" y2="2" stroke="hsl(var(--accent))" strokeWidth="2" strokeDasharray="3 2" /></svg>Inferred link</li>
      </ul>
    </div>
  );
}
