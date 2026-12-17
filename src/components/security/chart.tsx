"use client";
import * as React from "react";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import { Skeleton } from "@/components/ui/states";

const ReactECharts = dynamic(() => import("echarts-for-react"), { ssr: false, loading: () => <Skeleton className="h-full w-full" /> });

function hslToHex(raw: string): string {
  const m = raw.trim().match(/([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/);
  if (!m) return "#888888";
  const h = Number(m[1]) / 360, s = Number(m[2]) / 100, l = Number(m[3]) / 100;
  const f = (n: number) => { const k = (n + h * 12) % 12; const a = s * Math.min(l, 1 - l); const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(c * 255).toString(16).padStart(2, "0"); };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const TOKENS = ["panel", "fg", "fg-muted", "fg-subtle", "border", "border-strong", "accent", "critical", "high", "medium", "low", "info", "ok", "bg-subtle"] as const;
export type ChartColors = Record<(typeof TOKENS)[number], string> & { dark: boolean };

/** Theme tokens resolved to hex for ECharts; recomputed when the theme changes. */
export function useChartColors(): ChartColors | null {
  const { resolvedTheme } = useTheme();
  const [c, setC] = React.useState<ChartColors | null>(null);
  React.useEffect(() => {
    const id = requestAnimationFrame(() => {
      const cs = getComputedStyle(document.documentElement);
      const out = Object.fromEntries(TOKENS.map((t) => [t, hslToHex(cs.getPropertyValue(`--${t}`))])) as unknown as ChartColors;
      out.dark = document.documentElement.classList.contains("dark");
      setC(out);
    });
    return () => cancelAnimationFrame(id);
  }, [resolvedTheme]);
  return c;
}

/** ECharts wrapper (client-only dynamic import) with recessive axes and themed tooltip. */
export function Chart({ option, height = 220, label, onEvents }: { option: (c: ChartColors) => any; height?: number; label: string; onEvents?: Record<string, (p: any) => void> }) {
  const c = useChartColors();
  const opt = React.useMemo(() => {
    if (!c) return null;
    const o = option(c);
    return {
      animationDuration: 400, textStyle: { fontFamily: "var(--font-geist-sans), ui-sans-serif, system-ui", color: c["fg-muted"] },
      tooltip: { trigger: "item", backgroundColor: c.panel, borderColor: c.border, textStyle: { color: c.fg, fontSize: 12 }, extraCssText: "box-shadow:0 4px 16px rgba(0,0,0,.12);border-radius:8px;", ...o.tooltip },
      ...o,
    };
  }, [c, option]);
  return (
    <div role="img" aria-label={label} style={{ height }} className="w-full">
      {opt ? <ReactECharts option={opt} notMerge style={{ height, width: "100%" }} opts={{ renderer: "svg" }} onEvents={onEvents} /> : <Skeleton className="h-full w-full" />}
    </div>
  );
}

/** Shared axis styling: recessive grid and labels. */
export const axisStyle = (c: ChartColors) => ({
  axisLine: { lineStyle: { color: c.border } }, axisTick: { show: false },
  axisLabel: { color: c["fg-muted"], fontSize: 11 }, splitLine: { lineStyle: { color: c.border, opacity: 0.6 } },
});
