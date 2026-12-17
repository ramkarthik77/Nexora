"use client";
import * as React from "react";
import { motion } from "motion/react";
import { Activity, BookCheck, Boxes, ClipboardList, Eye, FileSearch, GitBranch, History, Layers, Map, ShieldAlert, Siren, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Label, Select } from "@/components/ui/inputs";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { api, useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/utils";
import { GenerateButtons } from "./report-actions";
import { ReportBody, type ReportModel } from "./report-view";

export interface CatalogEntry { kind: string; title: string; purpose: string; sarif: boolean; params: readonly string[] }
export interface ReportOptions {
  applications: { id: string; name: string }[];
  infrastructure: { id: string; name: string; type: string; links: number }[];
  frameworks: { id: string; name: string; version_no: number; status: string; sections: { id: string; original_id: string; title: string; parent_id: string | null }[] }[];
}

export const KIND_ICON: Record<string, LucideIcon> = {
  executive_summary: Activity, estate_inventory: Boxes, application_security: ShieldAlert, platform_security: Layers, assessment: BookCheck,
  evidence_coverage: FileSearch, engineering_health: ClipboardList, dependency: GitBranch, incident_impact: Siren, remediation_roadmap: Map, audit: History,
};

export function toQuery(kind: string, params: Record<string, unknown>) {
  const sp = new URLSearchParams({ kind });
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") sp.set(k, String(v));
  return sp.toString();
}

/** Parameter pickers for a report kind; returns the cleaned params object. */
export function ParamPickers({ entry, options, value, onChange, compact }: { entry: CatalogEntry; options: ReportOptions | null; value: Record<string, any>; onChange: (v: Record<string, any>) => void; compact?: boolean }) {
  const id = (p: string) => `${entry.kind}-${p}`;
  const fw = options?.frameworks.find((f) => f.id === value.frameworkVersionId);
  return (
    <div className={compact ? "grid gap-2" : "grid gap-2 sm:grid-cols-2"}>
      {entry.params.includes("entityId") && (
        <div className={compact ? undefined : "sm:col-span-2"}>
          <Label htmlFor={id("entity")}>{entry.kind === "incident_impact" ? "Failed component" : "Application"}</Label>
          <Select id={id("entity")} className="w-full" value={value.entityId ?? ""} onChange={(e) => onChange({ ...value, entityId: e.target.value || undefined })}>
            <option value="">{entry.kind === "incident_impact" ? "Most shared infrastructure (automatic)" : "All applications"}</option>
            {(entry.kind === "incident_impact" ? options?.infrastructure ?? [] : options?.applications ?? []).map((o: any) => <option key={o.id} value={o.id}>{o.name}{o.type ? ` (${o.type.replace(/_/g, " ")})` : ""}</option>)}
          </Select>
        </div>
      )}
      {entry.params.includes("frameworkVersionId") && (
        <>
          <div>
            <Label htmlFor={id("fw")}>Framework</Label>
            <Select id={id("fw")} className="w-full" value={value.frameworkVersionId ?? ""} onChange={(e) => onChange({ ...value, frameworkVersionId: e.target.value || undefined, sectionId: undefined })}>
              <option value="">All active frameworks</option>
              {options?.frameworks.map((f) => <option key={f.id} value={f.id}>{f.name} v{f.version_no}{f.status !== "active" ? ` (${f.status})` : ""}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor={id("section")}>Section</Label>
            <Select id={id("section")} className="w-full" disabled={!fw} value={value.sectionId ?? ""} onChange={(e) => onChange({ ...value, sectionId: e.target.value || undefined })}>
              <option value="">{fw ? "All sections" : "Choose a framework first"}</option>
              {fw?.sections.map((s) => <option key={s.id} value={s.id}>{s.parent_id ? "  " : ""}{s.original_id} {s.title}</option>)}
            </Select>
          </div>
        </>
      )}
      {entry.params.includes("days") && (
        <div>
          <Label htmlFor={id("days")}>Period</Label>
          <Select id={id("days")} className="w-full" value={value.days ?? 90} onChange={(e) => onChange({ ...value, days: Number(e.target.value) })}>
            {[7, 30, 90, 180, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}
          </Select>
        </div>
      )}
    </div>
  );
}

export function PreviewDrawer({ entry, params, open, onOpenChange }: { entry: CatalogEntry; params: Record<string, unknown>; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { data, error, loading, reload } = useApi<ReportModel>(open ? `/api/reports/preview?${toQuery(entry.kind, params)}` : null);
  return (
    <Drawer open={open} onOpenChange={onOpenChange} width="max-w-4xl" title={data?.title ?? entry.title} description={data ? `${data.subtitle} · computed ${fmtDate(data.generatedAt, true)}` : entry.purpose}
      footer={<GenerateButtons kind={entry.kind} params={params} />}>
      {error ? <ErrorState message={error} onRetry={reload} /> : loading || !data ? (
        <div className="space-y-3"><div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20" />)}</div><Skeleton className="h-64" /></div>
      ) : <ReportBody model={data} />}
    </Drawer>
  );
}

function CatalogCard({ entry, options, onGenerated, index }: { entry: CatalogEntry; options: ReportOptions | null; onGenerated: () => void; index: number }) {
  const [params, setParams] = React.useState<Record<string, any>>(entry.params.includes("days") ? { days: 90 } : {});
  const [preview, setPreview] = React.useState(false);
  const Icon = KIND_ICON[entry.kind] ?? FileSearch;
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(index * 0.03, 0.3), duration: 0.25 }}>
      <Card className="flex h-full flex-col p-4" data-testid={`report-card-${entry.kind}`}>
        <div className="flex items-start gap-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent"><Icon className="size-4" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold">{entry.title}</h3>
            <p className="text-xs text-fg-muted">{entry.purpose}{entry.sarif ? " · SARIF available" : ""}</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setPreview(true)} aria-label={`Preview ${entry.title}`} data-testid={`preview-${entry.kind}`}><Eye />Preview</Button>
        </div>
        {entry.params.length > 0 && <div className="mt-3"><ParamPickers compact entry={entry} options={options} value={params} onChange={setParams} /></div>}
        <div className="mt-auto pt-3"><GenerateButtons kind={entry.kind} params={params} onGenerated={onGenerated} /></div>
      </Card>
      <PreviewDrawer entry={entry} params={params} open={preview} onOpenChange={setPreview} />
    </motion.div>
  );
}

export function ReportCatalog({ catalog, onGenerated, only }: { catalog: CatalogEntry[]; onGenerated: () => void; only?: string[] }) {
  const [options, setOptions] = React.useState<ReportOptions | null>(null);
  React.useEffect(() => { api<ReportOptions>("/api/reports/options").then(setOptions).catch(() => setOptions({ applications: [], infrastructure: [], frameworks: [] })); }, []);
  const list = only ? catalog.filter((c) => only.includes(c.kind)) : catalog;
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="report-catalog">
      {list.map((c, i) => <CatalogCard key={c.kind} entry={c} options={options} onGenerated={onGenerated} index={i} />)}
    </div>
  );
}
