"use client";
// Shared Cytoscape loader, theme-aware stylesheet and perspective encodings for the knowledge graph.
import type { Core, StylesheetJson } from "cytoscape";
import type cytoscapeFn from "cytoscape";

let loader: Promise<typeof cytoscapeFn> | null = null;
/** Client-only dynamic import; registers the fCoSE layout exactly once. */
export function loadCytoscape() {
  if (!loader) {
    loader = Promise.all([import("cytoscape"), import("cytoscape-fcose")]).then(([c, f]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cytoscape = ((c as any).default ?? c) as typeof cytoscapeFn;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      try { cytoscape.use((f as any).default ?? f); } catch { /* already registered (HMR) */ }
      return cytoscape;
    });
  }
  return loader;
}

export interface GraphTheme {
  dark: boolean; font: string; bg: string; panel: string; fg: string; fgMuted: string; fgSubtle: string; border: string; accent: string;
  critical: string; high: string; medium: string; low: string; ok: string; info: string;
  groups: Record<NodeGroup, string>;
}

function hslToHex(raw: string): string {
  const m = raw.trim().match(/([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/);
  if (!m) return "#888888";
  const h = Number(m[1]) / 360, s = Number(m[2]) / 100, l = Number(m[3]) / 100;
  const f = (n: number) => { const k = (n + h * 12) % 12; const a = s * Math.min(l, 1 - l); const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(c * 255).toString(16).padStart(2, "0"); };
  return `#${f(0)}${f(8)}${f(4)}`;
}

export type NodeGroup = "business" | "websites" | "platform" | "infrastructure" | "code" | "integrations" | "operations";
/** Validated categorical slots (dataviz reference palette), stepped per theme; red/orange are left to severity. */
const GROUP_COLORS: Record<NodeGroup, [string, string]> = {
  business: ["#257de0", "#338ced"], websites: ["#00b894", "#00a888"], platform: ["#6a4ce2", "#9887ef"], infrastructure: ["#f2a600", "#d28e05"],
  code: ["#ee7fac", "#e24d8b"], integrations: ["#008a17", "#0aac23"], operations: ["#7c8594", "#8a93a3"],
};
export const GROUP_LABELS: Record<NodeGroup, string> = {
  business: "Business", websites: "Websites", platform: "Platforms & environments", infrastructure: "Infrastructure", code: "Repositories & components", integrations: "Integrations", operations: "Security, identity & operations",
};

export function readTheme(): GraphTheme {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string) => hslToHex(cs.getPropertyValue(`--${n}`));
  const dark = document.documentElement.classList.contains("dark");
  const groups = Object.fromEntries(Object.entries(GROUP_COLORS).map(([k, [l, d]]) => [k, dark ? d : l])) as Record<NodeGroup, string>;
  return {
    dark, font: getComputedStyle(document.body).fontFamily || "system-ui, sans-serif", bg: v("bg"), panel: v("panel"), fg: v("fg"), fgMuted: v("fg-muted"), fgSubtle: v("fg-subtle"), border: v("border-strong"), accent: v("accent"),
    critical: v("critical"), high: v("high"), medium: v("medium"), low: v("low"), ok: v("ok"), info: v("info"), groups,
  };
}

export function groupOf(type: string): NodeGroup {
  if (["application", "baid", "business_owner", "team", "owner", "person"].includes(type)) return "business";
  if (["website", "domain", "brand", "region"].includes(type)) return "websites";
  if (["platform", "environment", "aem_tier"].includes(type)) return "platform";
  if (["hosting", "dispatcher", "cdn", "waf", "dns_zone", "load_balancer"].includes(type)) return "infrastructure";
  if (["repository", "component", "library"].includes(type)) return "code";
  if (["integration", "api", "external_service"].includes(type)) return "integrations";
  return "operations";
}

export function shapeOf(type: string): string {
  const g = groupOf(type);
  if (type === "application") return "round-rectangle";
  if (["business_owner", "team", "owner", "person"].includes(type)) return "ellipse";
  if (g === "websites") return "ellipse";
  if (g === "infrastructure") return "diamond";
  if (g === "platform") return "hexagon";
  if (g === "code") return "barrel";
  if (g === "integrations") return "round-tag";
  if (["certificate", "vulnerability"].includes(type)) return "octagon";
  return "round-triangle";
}

export const OWNER_TYPES = ["business_owner", "team", "owner", "person"];
export const isOwnershipEdge = (t: string) => /owner|owned|responsib|accountab|managed_by|maintain|member_of/.test(t);

export type Perspective = "architecture" | "security" | "dependencies" | "ownership" | "evidence" | "blast";
export const PERSPECTIVES: { id: Perspective; label: string; description: string }[] = [
  { id: "architecture", label: "Architecture", description: "Entities coloured by domain, sized by connectivity." },
  { id: "security", label: "Security exposure", description: "Sized and coloured by open findings; quiet entities recede." },
  { id: "dependencies", label: "Dependencies", description: "Shared components stand out; ownership links are hidden." },
  { id: "ownership", label: "Ownership", description: "Owners and ownership links; unowned entities are flagged." },
  { id: "evidence", label: "Evidence coverage", description: "Green covered · amber open gaps · red no source evidence." },
  { id: "blast", label: "Incident blast radius", description: "Select an entity to highlight everything downstream that depends on it." },
];

export interface NodeData {
  id: string; type: string; name: string; category: string; verificationStatus: string; degree: number; hidden: number; covered: boolean;
  evidence: number; gaps: number; conflicts: number; hasOwner: boolean;
  findings: { open: number; critical: number; high: number; medium: number; low: number; maxSeverity: string | null };
}

/** Per-perspective visual encoding written into node data (style maps data(color), data(size), …). */
export function encodeNode(n: NodeData, p: Perspective, t: GraphTheme, blast?: { root: string; depth: Map<string, number> } | null) {
  const base = t.groups[groupOf(n.type)];
  const degreeSize = 18 + Math.min(34, Math.sqrt(n.degree) * 6);
  const label = n.hidden > 0 ? `${trunc(n.name)}\n+${n.hidden} more` : trunc(n.name);
  let color = base, size = degreeSize, opacity = 1, borderColor = t.panel, borderWidth = 2, borderStyle = "solid";
  switch (p) {
    case "security": {
      const sev = n.findings.maxSeverity;
      color = sev === "critical" ? t.critical : sev === "high" ? t.high : sev === "medium" ? t.medium : sev === "low" ? t.low : t.border;
      size = n.findings.open ? 22 + Math.min(40, Math.sqrt(n.findings.open) * 12) : 16;
      opacity = n.findings.open ? 1 : 0.45;
      break;
    }
    case "dependencies":
      color = n.degree >= 3 ? base : t.border; opacity = n.degree >= 3 ? 1 : 0.6; size = 16 + Math.min(44, n.degree * 2.2);
      break;
    case "ownership": {
      const owner = OWNER_TYPES.includes(n.type);
      color = owner ? t.accent : n.hasOwner ? t.ok : t.high;
      if (!owner && !n.hasOwner) { borderColor = t.high; borderWidth = 3; borderStyle = "dashed"; color = t.panel; }
      size = owner ? 30 : 20;
      break;
    }
    case "evidence":
      color = n.verificationStatus === "stale" ? t.border : n.evidence === 0 ? t.critical : n.gaps > 0 || !n.covered ? t.medium : t.ok;
      size = 22;
      break;
    case "blast": {
      if (!blast) { color = base; opacity = 0.85; break; }
      if (n.id === blast.root) { color = t.critical; size = 46; borderColor = t.critical; borderWidth = 4; }
      else if (blast.depth.has(n.id)) { const d = blast.depth.get(n.id)!; color = d <= 1 ? t.high : t.medium; size = Math.max(18, 34 - d * 4); }
      else { color = t.border; opacity = 0.25; size = 14; }
      break;
    }
  }
  if (n.conflicts > 0 && p === "architecture") { borderColor = t.high; borderWidth = 3; }
  return { label, color, size, opacity, borderColor, borderWidth, borderStyle, shape: shapeOf(n.type) };
}

const trunc = (s: string) => (s.length > 28 ? s.slice(0, 27) + "…" : s);

export function buildStyle(t: GraphTheme, opts: { compact?: boolean } = {}): StylesheetJson {
  return [
    { selector: "node", style: {
      "background-color": "data(color)", width: "data(size)", height: "data(size)", shape: "data(shape)" as any, opacity: "data(opacity)" as any,
      "border-color": "data(borderColor)", "border-width": "data(borderWidth)" as any, "border-style": "data(borderStyle)" as any,
      label: "data(label)", color: t.fg, "font-size": opts.compact ? 9 : 10, "font-family": t.font,
      "text-valign": "bottom", "text-margin-y": 4, "text-wrap": "wrap", "text-max-width": "140px",
      "text-outline-color": t.bg, "text-outline-width": 2, "min-zoomed-font-size": opts.compact ? 0 : 7,
      "transition-property": "background-color, width, height, opacity, border-color", "transition-duration": 260 as any,
    } },
    { selector: "node[type = 'application']", style: { "font-weight": 600 as any, "font-size": 11 } },
    { selector: "node:selected", style: { "overlay-color": t.accent, "overlay-opacity": 0.18, "overlay-padding": 6, "border-color": t.accent, "border-width": 3 } },
    { selector: "node.hl", style: { "overlay-color": t.accent, "overlay-opacity": 0.14, "overlay-padding": 5, opacity: 1 } },
    { selector: "node.dim", style: { opacity: 0.12 } },
    { selector: "edge", style: {
      width: 1.5, "curve-style": "bezier", "line-color": t.ok, "target-arrow-color": t.ok, "target-arrow-shape": "triangle", "arrow-scale": 0.7,
      opacity: 0.85, "transition-property": "opacity, line-color, width", "transition-duration": 260 as any,
      label: "", "font-size": 8, color: t.fgMuted, "text-rotation": "autorotate", "text-outline-color": t.bg, "text-outline-width": 2, "min-zoomed-font-size": 9,
    } },
    { selector: "edge[state = 'inferred']", style: { "line-style": "dashed", "line-dash-pattern": [6, 4] as any, "line-color": t.accent, "target-arrow-color": t.accent, opacity: 0.75 } },
    { selector: "edge[state = 'conflicting']", style: { "line-color": t.high, "target-arrow-color": t.high, width: 2.6 } },
    { selector: "edge[state = 'stale']", style: { "line-color": t.fgSubtle, "target-arrow-color": t.fgSubtle, opacity: 0.28 } },
    { selector: "edge[state = 'unknown']", style: { "line-style": "dotted", "line-color": t.fgSubtle, "target-arrow-color": t.fgSubtle, opacity: 0.7, width: 1.6 } },
    { selector: "edge.labels", style: { label: "data(typeLabel)" } },
    { selector: "edge:selected", style: { width: 3, label: "data(typeLabel)", "overlay-color": t.accent, "overlay-opacity": 0.12 } },
    { selector: "edge.hl", style: { width: 2.8, opacity: 1, "z-index": 10 } },
    { selector: "edge.path", style: { width: 3, "line-color": t.critical, "target-arrow-color": t.critical, opacity: 1, "z-index": 20 } },
    { selector: "edge.dim", style: { opacity: 0.06 } },
    { selector: ".filtered", style: { display: "none" } },
  ];
}

export function fcoseLayout(opts: { animate?: boolean; randomize?: boolean; fit?: boolean; count?: number } = {}) {
  const big = (opts.count ?? 0) > 600;
  return {
    name: "fcose", quality: big ? "draft" : "default", randomize: opts.randomize ?? true, animate: opts.animate ?? !big, animationDuration: 550, animationEasing: "ease-out-cubic",
    fit: opts.fit ?? true, padding: 40, nodeDimensionsIncludeLabels: true, nodeSeparation: 90, idealEdgeLength: () => 90, nodeRepulsion: () => 7500,
    edgeElasticity: () => 0.4, gravity: 0.35, gravityRange: 3.2, numIter: big ? 1200 : 2500, tile: true, packComponents: true,
  } as any;
}

export type { Core };
