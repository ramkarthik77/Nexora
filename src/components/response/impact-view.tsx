"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDownToLine, ArrowUpFromLine, ChevronRight, Loader2, Network, Repeat, Save, X, Zap } from "lucide-react";
import { api, useApi } from "@/lib/use-api";
import { INVESTIGATION_SCENARIOS, type InvestigationScenario } from "@/lib/security-domains";
import { cn, titleCase } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/inputs";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { useShellUser } from "@/components/shell/app-shell";
import { EntityChip, RelStateBadge, VerificationBadge, relLabel } from "@/components/estate/entity-meta";
import { useQueryParam, useQueryUpdater } from "@/components/estate/use-query-param";
import { BlastRadiusReport, type BlastRadius } from "./blast-radius-report";
import { TargetSearch } from "./target-search";

interface TreeNode { id: string; name: string; type: string; relationship: string; state: string; confirmed: boolean; children: TreeNode[]; truncated: number; cycle?: boolean }
interface Impact {
  entity: { id: string; name: string; type: string; typeLabel: string; key: string; verification_status: string };
  depth: number; dependents: { children: TreeNode[]; truncated: number; distinct: number }; dependencies: { children: TreeNode[]; truncated: number; distinct: number };
  context: { id: string; name: string; type: string; relationship: string; state: string; kind: string }[];
}

export function ImpactView() {
  const [entityId, setEntityId] = useQueryParam("entity");
  const [depthParam] = useQueryParam("depth");
  const [scenario] = useQueryParam("whatif");
  const update = useQueryUpdater();
  const depth = Number(depthParam ?? 3) || 3;
  const { data, error, loading, reload } = useApi<Impact>(entityId ? `/api/impact/${entityId}?depth=${depth}` : null);

  return (
    <>
      <PageHeader eyebrow="Response" title="Impact analysis" description="Pick any entity to see what depends on it, what it depends on, and run a what-if scenario before an incident happens." />
      <div className="mb-4 max-w-2xl"><TargetSearch onPick={(h) => update({ entity: h.entityId, whatif: null })} /></div>
      {!entityId ? (
        <EmptyState icon={Network} title="Choose an entity" description="Search an application, website, dispatcher, CDN, repository, integration or CVE to explore its dependency trees." />
      ) : error ? <ErrorState message={error} onRetry={reload} /> : loading && !data ? <div className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-80" /></div> : data ? (
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <EntityChip type={data.entity.type} name={data.entity.name} className="text-base font-semibold" />
              <Badge>{data.entity.typeLabel}</Badge><VerificationBadge status={data.entity.verification_status} />
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-fg-muted">Depth
                  <Select aria-label="Tree depth" value={depth} onChange={(e) => update({ depth: e.target.value })}>{[1, 2, 3, 4, 5, 6].map((d) => <option key={d} value={d}>{d}</option>)}</Select>
                </label>
                <Button asChild size="sm" variant="ghost"><Link href={`/estate/inventory?entity=${data.entity.id}`}>Details</Link></Button>
                <Button size="sm" variant="ghost" aria-label="Clear entity" onClick={() => setEntityId(null)}><X /></Button>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="What-if scenario">
              <span className="flex items-center gap-1 text-xs font-medium text-fg-muted"><Zap className="size-3.5" />What if it is…</span>
              {INVESTIGATION_SCENARIOS.map((s) => (
                <Button key={s.id} size="sm" variant={scenario === s.id ? "primary" : "secondary"} aria-pressed={scenario === s.id} onClick={() => update({ whatif: scenario === s.id ? null : s.id })} data-testid={`whatif-${s.id}`}>{s.label}</Button>
              ))}
            </div>
          </Card>
          {scenario ? <WhatIf entityId={data.entity.id} scenario={scenario as InvestigationScenario} /> : (
            <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
              <TreeCard title="Dependents" icon={ArrowUpFromLine} description={`${data.dependents.distinct} ${data.dependents.distinct === 1 ? "entity is" : "entities are"} impacted if ${data.entity.name} fails`} root={data.dependents} onSelect={(id) => update({ entity: id })} testId="dependents-tree" />
              <TreeCard title="Dependencies" icon={ArrowDownToLine} description={`${data.dependencies.distinct} ${data.dependencies.distinct === 1 ? "entity" : "entities"} ${data.entity.name} relies on`} root={data.dependencies} onSelect={(id) => update({ entity: id })} testId="dependencies-tree" />
              {data.context.length > 0 && (
                <Card className="lg:col-span-2">
                  <CardHeader title="Ownership, documentation and monitoring" description="Linked records that do not propagate impact." />
                  <ul className="grid gap-x-6 divide-y divide-border sm:grid-cols-2 sm:divide-y-0 [&>*]:min-w-0">
                    {data.context.map((c) => (
                      <li key={c.id + c.relationship} className="flex items-center gap-2 px-4 py-2 text-sm">
                        <Link href={`/estate/inventory?entity=${c.id}`} className="min-w-0 flex-1 hover:underline"><EntityChip type={c.type} name={c.name} /></Link>
                        <span className="shrink-0 text-xs text-fg-muted">{relLabel(c.relationship)}</span><RelStateBadge state={c.state} />
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          )}
        </div>
      ) : null}
    </>
  );
}

function TreeCard({ title, icon: Icon, description, root, onSelect, testId }: { title: string; icon: any; description: string; root: Impact["dependents"]; onSelect: (id: string) => void; testId: string }) {
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-1.5"><Icon className="size-4 text-fg-muted" />{title}</span>} description={description} />
      <CardBody className="max-h-[520px] overflow-y-auto">
        {root.children.length === 0 ? <p className="py-6 text-center text-sm text-fg-muted">None recorded.</p> : (
          <ul role="tree" aria-label={title} data-testid={testId}>{root.children.map((n) => <Node key={n.id + n.relationship} n={n} depth={0} onSelect={onSelect} />)}</ul>
        )}
        {root.truncated > 0 && <p className="mt-2 text-xs text-fg-muted">+{root.truncated} more not shown.</p>}
      </CardBody>
    </Card>
  );
}

function Node({ n, depth, onSelect }: { n: TreeNode; depth: number; onSelect: (id: string) => void }) {
  const [open, setOpen] = React.useState(depth < 1);
  const has = n.children.length > 0;
  return (
    <li role="treeitem" aria-expanded={has ? open : undefined} aria-selected={false}>
      <div className="group flex items-center gap-1.5 rounded-md py-1 pr-2 hover:bg-bg-subtle" style={{ paddingLeft: depth * 16 }}>
        <button aria-label={open ? "Collapse" : "Expand"} disabled={!has} onClick={() => setOpen(!open)} className={cn("grid size-5 place-items-center rounded cursor-pointer", !has && "invisible")}>
          <ChevronRight className={cn("size-3.5 text-fg-subtle transition-transform", open && "rotate-90")} />
        </button>
        <button onClick={() => onSelect(n.id)} className="min-w-0 flex-1 text-left text-sm cursor-pointer" title={`Analyse ${n.name}`}><EntityChip type={n.type} name={n.name} /></button>
        <span className="hidden shrink-0 text-[11px] text-fg-muted sm:inline">{relLabel(n.relationship)}</span>
        <RelStateBadge state={n.state} />
        {n.cycle && <span title="Cycle: already on this path"><Repeat className="size-3.5 text-fg-subtle" aria-label="Cycle" /></span>}
      </div>
      {has && open && <ul role="group">{n.children.map((c) => <Node key={c.id + c.relationship} n={c} depth={depth + 1} onSelect={onSelect} />)}{n.truncated > 0 && <li className="text-xs text-fg-muted" style={{ paddingLeft: (depth + 1) * 16 + 24 }}>+{n.truncated} more</li>}</ul>}
      {!has && n.truncated > 0 && <p className="text-[11px] text-fg-subtle" style={{ paddingLeft: depth * 16 + 24 }}>{n.truncated} more beyond depth — increase depth or analyse this entity.</p>}
    </li>
  );
}

function WhatIf({ entityId, scenario }: { entityId: string; scenario: InvestigationScenario }) {
  const { data, error, loading, reload } = useApi<BlastRadius>(`/api/impact/${entityId}?scenario=${scenario}`);
  const user = useShellUser();
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-80" /></div>;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-bg-subtle/50 px-3 py-2 text-xs text-fg-muted">
        <span>What-if analysis · {titleCase(scenario)} · not saved</span>
        {user?.role !== "viewer" && (
          <Button size="sm" disabled={busy} data-testid="save-whatif" onClick={async () => {
            setBusy(true); setErr(null);
            try { const r = await api<{ id: string }>("/api/investigations", { method: "POST", json: { entityId, scenario } }); router.push(`/response/investigations?investigation=${r.id}`); }
            catch (x: any) { setErr(x.message); setBusy(false); }
          }}>{busy ? <Loader2 className="animate-spin" /> : <Save />}Save as investigation</Button>
        )}
      </div>
      {err && <p role="alert" className="mb-2 text-sm text-critical">{err}</p>}
      <BlastRadiusReport r={data} />
    </div>
  );
}
