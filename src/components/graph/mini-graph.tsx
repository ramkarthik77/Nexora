"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { buildStyle, encodeNode, fcoseLayout, loadCytoscape, readTheme, type Core, type NodeData } from "./graph-theme";

interface Props { nodes: NodeData[]; edges: { id: string; source: string; target: string; type: string; state: string }[]; className?: string }

/** Compact, non-interactive Cytoscape preview of applications ↔ shared infrastructure. Click opens the full graph. */
export function MiniGraph({ nodes, edges, className }: Props) {
  const ref = React.useRef<HTMLDivElement>(null);
  const cyRef = React.useRef<Core | null>(null);
  const router = useRouter();
  React.useEffect(() => {
    let alive = true; let observer: MutationObserver | null = null;
    loadCytoscape().then((cytoscape) => {
      if (!alive || !ref.current) return;
      const t = readTheme();
      const ids = new Set(nodes.map((n) => n.id));
      const cy = cytoscape({
        container: ref.current, style: buildStyle(t, { compact: true }), userZoomingEnabled: false, userPanningEnabled: false, boxSelectionEnabled: false, autoungrabify: true,
        elements: [
          ...nodes.map((n) => { const enc = encodeNode({ ...n, hidden: 0 }, "architecture", t); return { group: "nodes" as const, data: { id: n.id, type: n.type, ...enc, label: n.type === "application" || n.degree >= 6 ? n.name : "", size: enc.size * 0.8 } }; }),
          ...edges.filter((e) => ids.has(e.source) && ids.has(e.target)).map((e) => ({ group: "edges" as const, data: { ...e } })),
        ],
      });
      cyRef.current = cy;
      cy.layout({ ...fcoseLayout({ animate: true, count: nodes.length }), padding: 16, nodeSeparation: 60, idealEdgeLength: () => 60 }).run();
      cy.on("tap", "node", (ev) => router.push(`/estate/graph?focus=${ev.target.id()}`));
      cy.on("tap", (ev) => { if (ev.target === cy) router.push("/estate/graph"); });
      cy.on("mouseover", "node", (ev) => { ev.target.closedNeighborhood().addClass("hl"); if (ref.current) ref.current.style.cursor = "pointer"; });
      cy.on("mouseout", "node", (ev) => { ev.target.closedNeighborhood().removeClass("hl"); });
      observer = new MutationObserver(() => { cy.style(buildStyle(readTheme(), { compact: true }) as any); });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    });
    return () => { alive = false; observer?.disconnect(); cyRef.current?.destroy(); cyRef.current = null; };
  }, [nodes, edges, router]);
  return <div ref={ref} className={className} role="img" aria-label={`Estate graph preview: ${nodes.filter((n) => n.type === "application").length} applications and ${nodes.filter((n) => n.type !== "application").length} shared infrastructure components. Opens the full knowledge graph.`} />;
}
