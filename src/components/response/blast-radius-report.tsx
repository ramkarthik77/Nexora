"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { AlertTriangle, ArrowRight, BookOpenCheck, CircleDashed, CircleDot, Globe, Hand, LifeBuoy, MapPin, Server, ShieldAlert, Users, AppWindow, Boxes, Lightbulb, Share2 } from "lucide-react";
import type { BlastRadius } from "@/server/response/blast-radius";
import { cn, fmtRelative, titleCase } from "@/lib/utils";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge, SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EntityChip, RelStateBadge, typeLabel } from "@/components/estate/entity-meta";
import { SourceKindBadge, SourceRefCard } from "@/components/security/common";
import { PathGraph } from "./path-graph";

export type { BlastRadius };

function CountTile({ icon: Icon, label, c, p, t }: { icon: any; label: string; c: number; p: number; t: number }) {
  return (
    <div className="rounded-xl border border-border bg-panel p-4" data-testid={`count-${label.toLowerCase()}`}>
      <p className="flex items-center gap-1.5 text-xs font-medium text-fg-muted"><Icon className="size-3.5" aria-hidden />{label}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">{t}</p>
      <p className="mt-1 flex flex-wrap gap-x-2 text-xs">
        <span className="inline-flex items-center gap-1 text-fg"><CircleDot className="size-3 text-high" aria-hidden />{c} confirmed</span>
        <span className="inline-flex items-center gap-1 text-fg-muted"><CircleDashed className="size-3 text-medium" aria-hidden />{p} potential</span>
      </p>
    </div>
  );
}

const entityHref = (id: string) => `/estate/inventory?entity=${id}`;

export function BlastRadiusReport({ r }: { r: BlastRadius }) {
  const [impactFilter, setImpactFilter] = React.useState<"all" | "confirmed" | "potential">("all");
  const affected = r.affected.filter((a) => impactFilter === "all" || a.impact === impactFilter);
  const router = useRouter();
  const onSelect = React.useCallback((id: string) => { if (id !== r.target.id) router.push(entityHref(id)); }, [r.target.id, router]);
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="space-y-4" data-testid="blast-radius">
      <div className="rounded-xl border border-critical/25 bg-gradient-to-br from-critical/[0.06] to-transparent p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
          <Badge tone="critical"><AlertTriangle className="size-3" />{titleCase(r.scenario)}</Badge>
          <Link href={entityHref(r.target.id)} className="hover:underline"><EntityChip type={r.target.type} name={`${r.target.typeLabel}: ${r.target.name}`} /></Link>
          <span>· computed {fmtRelative(r.computedAt)}</span>
        </div>
        <h2 className="mt-2 text-lg font-semibold tracking-tight sm:text-xl" data-testid="blast-headline">{r.headline}</h2>
        <p className="mt-1 text-xs text-fg-muted">{r.targetDependents} direct dependent(s) · {r.counts.total.entities} impacted entities in total ({r.counts.confirmed.entities} confirmed through confirmed relationships, {r.counts.potential.entities} potential through inferred, stale, conflicting or unknown links).</p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <CountTile icon={Globe} label={r.websiteType === "website" ? "Websites" : "Domains"} c={r.counts.confirmed.websites} p={r.counts.potential.websites} t={r.counts.total.websites} />
        <CountTile icon={AppWindow} label="Applications" c={r.counts.confirmed.applications} p={r.counts.potential.applications} t={r.counts.total.applications} />
        <CountTile icon={MapPin} label="Regions" c={r.counts.confirmed.regions} p={r.counts.potential.regions} t={r.counts.total.regions} />
        <CountTile icon={Server} label="Environments" c={r.counts.confirmed.environments} p={r.counts.potential.environments} t={r.counts.total.environments} />
      </div>
      {(r.regions.length > 0 || r.environments.length > 0) && (
        <p className="flex flex-wrap gap-1.5 text-xs">
          {r.regions.map((x) => <Badge key={"r" + x.name} tone={x.impact === "confirmed" ? "high" : "neutral"} className={x.impact === "potential" ? "border-dashed" : ""}><MapPin className="size-3" />{x.name}</Badge>)}
          {r.environments.map((x) => <Badge key={"e" + x.name} tone={x.impact === "confirmed" ? "high" : "neutral"} className={x.impact === "potential" ? "border-dashed" : ""}><Server className="size-3" />{x.name}</Badge>)}
        </p>
      )}

      <div className="grid gap-4 xl:grid-cols-5 [&>*]:min-w-0">
        <Card className="xl:col-span-3">
          <CardHeader title="Affected dependency paths" description="From the target to every impacted website and application. Click a node to open it." />
          <CardBody>
            {r.graph.nodes.length <= 1 ? <p className="py-10 text-center text-sm text-fg-muted">Nothing depends on {r.target.name} in the recorded relationships.</p> : <PathGraph data={r.graph} onSelect={onSelect} />}
          </CardBody>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title={`Paths (${r.paths.length})`} description="Shortest path per impacted website/application." />
          <ul className="max-h-[400px] divide-y divide-border overflow-y-auto" data-testid="blast-paths">
            {r.paths.length === 0 && <li className="px-4 py-6 text-center text-sm text-fg-muted">No websites or applications are impacted.</li>}
            {r.paths.map((p) => (
              <li key={p.to} className="px-4 py-2.5">
                <div className="flex items-center justify-between gap-2"><Link className="truncate text-sm font-medium hover:underline" href={entityHref(p.to)}>{p.toName}</Link><ImpactBadge impact={p.impact} /></div>
                <p className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-fg-muted">
                  {p.nodes.map((n, i) => (
                    <React.Fragment key={n.id + i}>
                      {i > 0 && <span className="inline-flex items-center gap-0.5"><ArrowRight className="size-3" aria-hidden /><span className={cn(p.edges[i - 1]?.state !== "confirmed" && "italic text-medium")}>{p.edges[i - 1]?.type.replace(/_/g, " ")}</span><ArrowRight className="size-3" aria-hidden /></span>}
                      <span className="rounded bg-bg-subtle px-1">{n.name}</span>
                    </React.Fragment>
                  ))}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card data-testid="containment">
        <CardHeader title="Proposed containment and recovery options" description={r.notice} />
        <CardBody>
          <ol className="grid gap-3 md:grid-cols-2 [&>*]:min-w-0">
            {r.containment.map((c, i) => (
              <li key={i} className="rounded-lg border border-border p-3">
                <p className="flex items-center gap-2 text-sm font-medium"><Lightbulb className="size-4 text-accent" aria-hidden />{c.title}</p>
                <p className="mt-1 text-sm text-fg-muted">{c.detail}</p>
                <p className="mt-1.5 text-[11px] text-fg-subtle">Basis: {c.basis}</p>
                <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-fg-muted"><Hand className="size-3" aria-hidden />Recommendation · requires human approval</p>
              </li>
            ))}
          </ol>
        </CardBody>
      </Card>

      <Tabs defaultValue="entities">
        <TabsList className="flex-wrap">
          <TabsTrigger value="entities">Impacted ({r.affected.length})</TabsTrigger>
          <TabsTrigger value="findings">Findings ({r.findings.length})</TabsTrigger>
          <TabsTrigger value="owners">Owners ({r.owners.technical.length + r.owners.business.length})</TabsTrigger>
          <TabsTrigger value="recovery">Recovery ({r.recovery.length})</TabsTrigger>
          <TabsTrigger value="gaps" data-testid="tab-gaps">Evidence gaps ({r.evidenceGaps.length})</TabsTrigger>
          <TabsTrigger value="shared">Shared dependencies ({r.sharedDependencies.length})</TabsTrigger>
        </TabsList>
        <div className="mt-3">
          <TabsContent value="entities">
            <div className="mb-2 inline-flex rounded-md border border-border p-0.5 text-xs" role="group" aria-label="Impact filter">
              {(["all", "confirmed", "potential"] as const).map((v) => <button key={v} aria-pressed={impactFilter === v} onClick={() => setImpactFilter(v)} className={cn("rounded px-2 py-0.5 cursor-pointer", impactFilter === v ? "bg-bg-subtle text-fg" : "text-fg-muted")}>{titleCase(v)}</button>)}
            </div>
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="border-b border-border bg-bg-subtle/60 text-left text-xs text-fg-muted"><tr><th className="px-3 py-2 font-medium">Entity</th><th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 font-medium">Impact</th><th className="px-3 py-2 font-medium">Hops</th><th className="px-3 py-2 font-medium">Why potential</th></tr></thead>
                <tbody>
                  {affected.slice(0, 200).map((a) => (
                    <tr key={a.id} className="border-b border-border last:border-0">
                      <td className="px-3 py-2"><Link className="hover:underline" href={entityHref(a.id)}><EntityChip type={a.type} name={a.name} /></Link></td>
                      <td className="px-3 py-2 text-fg-muted">{typeLabel(a.type)}</td>
                      <td className="px-3 py-2"><ImpactBadge impact={a.impact} /></td>
                      <td className="px-3 py-2 tabular-nums">{a.depth}</td>
                      <td className="px-3 py-2 text-xs text-fg-muted">{a.reason ?? "—"}</td>
                    </tr>
                  ))}
                  {affected.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-fg-muted">No impacted entities.</td></tr>}
                </tbody>
              </table>
            </Card>
          </TabsContent>
          <TabsContent value="findings">
            <List empty="No open findings on the target or impacted entities." items={r.findings.map((f) => (
              <Link key={f.id} href={`/security/findings?finding=${f.id}`} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm hover:bg-bg-subtle">
                <SeverityBadge severity={f.severity} /><span className="font-mono text-xs text-fg-muted">{f.ref}</span><span className="min-w-0 flex-1 truncate">{f.title}</span><span className="text-xs text-fg-muted">{f.entity}</span><SourceKindBadge kind={f.source_kind} /><StatusBadge status={f.status} />
              </Link>))} />
          </TabsContent>
          <TabsContent value="owners">
            <div className="grid gap-3 md:grid-cols-2 [&>*]:min-w-0">
              {(["technical", "business"] as const).map((k) => (
                <Card key={k}>
                  <CardHeader title={`${titleCase(k)} owners`} />
                  <ul className="divide-y divide-border">
                    {r.owners[k].length === 0 && <li className="px-4 py-4 text-sm text-fg-muted">None recorded — an evidence gap.</li>}
                    {r.owners[k].map((o, i) => <li key={i} className="flex items-center justify-between gap-2 px-4 py-2 text-sm"><span className="flex items-center gap-2"><Users className="size-3.5 text-fg-muted" />{o.entityId ? <Link className="hover:underline" href={entityHref(o.entityId)}>{o.name}</Link> : o.name}</span><span className="truncate text-xs text-fg-muted">for {o.for}</span></li>)}
                  </ul>
                </Card>
              ))}
            </div>
          </TabsContent>
          <TabsContent value="recovery">
            {r.recovery.length === 0 ? <p className="rounded-lg border border-dashed border-border p-4 text-sm text-fg-muted">No runbooks, recovery plans or backups are linked to the target or impacted applications.</p> : (
              <div className="grid gap-3 md:grid-cols-2 [&>*]:min-w-0">
                {r.recovery.map((x) => (
                  <Card key={x.id} className="p-4">
                    <p className="flex items-center gap-2 text-sm font-medium"><LifeBuoy className="size-4 text-ok" /><Link className="hover:underline" href={entityHref(x.id)}>{x.name}</Link><Badge>{typeLabel(x.type)}</Badge></p>
                    <p className="mt-1 text-xs text-fg-muted">Covers {x.for}</p>
                    {x.evidence.map((e) => <SourceRefCard key={e.claimId} r={e} className="mt-2" />)}
                    {x.evidence.length === 0 && <p className="mt-2 text-xs text-high">No source evidence recorded for this procedure.</p>}
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>
          <TabsContent value="gaps">
            <List empty="No evidence gaps detected for this incident." items={r.evidenceGaps.map((g, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                <ShieldAlert className="size-4 text-high" aria-hidden /><SeverityBadge severity={g.severity} /><span className="min-w-0 flex-1">{g.description}</span>
                {g.entityId && <Link className="text-xs text-accent hover:underline" href={entityHref(g.entityId)}>Open {g.entityName}</Link>}
              </div>))} />
          </TabsContent>
          <TabsContent value="shared">
            <List empty="No other component is shared by several impacted websites or applications." items={r.sharedDependencies.map((s) => (
              <Link key={s.id} href={entityHref(s.id)} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-bg-subtle">
                <EntityChip type={s.type} name={s.name} className="flex-1" /><span className="text-xs text-fg-muted">{s.dependents} impacted dependents</span><RelStateBadge state={s.state} />
              </Link>))} />
            {r.exposedDependencies.length > 0 && (
              <Card className="mt-3">
                <CardHeader title="Exposed by compromise" description="Direct dependencies reachable from the compromised component (potential)." />
                <ul className="divide-y divide-border">{r.exposedDependencies.map((d) => <li key={d.id} className="flex items-center gap-2 px-4 py-2 text-sm"><Share2 className="size-3.5 text-fg-muted" /><Link className="flex-1 hover:underline" href={entityHref(d.id)}>{d.name}</Link><span className="text-xs text-fg-muted">{d.relationship.replace(/_/g, " ")}</span><RelStateBadge state={d.state} /></li>)}</ul>
              </Card>
            )}
          </TabsContent>
        </div>
      </Tabs>
      <p className="flex items-center gap-1.5 text-xs text-fg-muted"><BookOpenCheck className="size-3.5" />Computed from {r.counts.total.entities + 1} estate records and their relationships; nothing here is invented. <Boxes className="ml-1 size-3.5" /><Link className="text-accent hover:underline" href={`/estate/graph?focus=${r.target.id}`}>Open in knowledge graph</Link></p>
    </motion.div>
  );
}

export function ImpactBadge({ impact }: { impact: "confirmed" | "potential" }) {
  return impact === "confirmed"
    ? <Badge tone="high"><CircleDot className="size-3" aria-hidden />Confirmed</Badge>
    : <Badge tone="neutral" className="border-dashed"><CircleDashed className="size-3" aria-hidden />Potential</Badge>;
}

function List({ items, empty }: { items: React.ReactNode[]; empty: string }) {
  return <Card><div className="divide-y divide-border">{items.length ? items : <p className="px-4 py-6 text-center text-sm text-fg-muted">{empty}</p>}</div></Card>;
}
