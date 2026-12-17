"use client";
import * as React from "react";
import * as echarts from "echarts/core";
import { BarChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { SVGRenderer } from "echarts/renderers";

echarts.use([BarChart, GridComponent, TooltipComponent, SVGRenderer]);

/** Minimal tree-shaken ECharts wrapper: SVG renderer, resize-aware, rebuilds its option on theme change. */
export function EChart({ build, className, onClick, ariaLabel }: { build: () => echarts.EChartsCoreOption; className?: string; onClick?: (p: { name: string; dataIndex: number }) => void; ariaLabel: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const buildRef = React.useRef(build); buildRef.current = build;
  const clickRef = React.useRef(onClick); clickRef.current = onClick;
  React.useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: "svg" });
    chart.setOption(buildRef.current());
    chart.on("click", (p: any) => clickRef.current?.({ name: p.name, dataIndex: p.dataIndex }));
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    const mo = new MutationObserver(() => chart.setOption(buildRef.current(), true));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => { ro.disconnect(); mo.disconnect(); chart.dispose(); };
  }, []);
  React.useEffect(() => {
    if (!ref.current) return;
    echarts.getInstanceByDom(ref.current)?.setOption(build(), true);
  });
  return <div ref={ref} className={className} role="img" aria-label={ariaLabel} />;
}

/** Resolve a theme token (e.g. "critical") to a concrete colour string for chart libraries. */
export function token(name: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  return v ? `hsl(${v.replace(/ /g, ", ").replace(/,\s*,/g, ",")})` : "#888";
}
