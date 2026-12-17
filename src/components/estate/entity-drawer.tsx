"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { ArrowLeft, ArrowRight, Crosshair, FileText, History, Share2, Sparkles, Siren } from "lucide-react";
import { useApi } from "@/lib/use-api";
import { cn, describeLocator, fmtDate, fmtRelative, titleCase } from "@/lib/utils";
import { Drawer } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { Badge, SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { ErrorState, Skeleton, EmptyState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ClaimCard, type Claim } from "./claim-card";
import { ConfidenceMeter, EntityIcon, RelStateBadge, VerificationBadge, fmtValue, relLabel, typeLabel } from "./entity-meta";

interface Detail {
  entity: { id: string; type: string; key: string; name: string; category: string; attributes: Record<string, unknown>; verificationStatus: string; firstSeenAt: string; lastSeenAt: string; updatedAt: string; covered: boolean };
  provenance: Claim[];
  relationships: { id: string; type: string; state: string; confidence: number; direction: "in" | "out"; other: { id: string; type: string; name: string; verificationStatus: string }; evidence: { claimId: string; documentId: string; documentName: string; locator: unknown }[]; evidenceCount: number; lastSeenAt: string }[];
  conflicts: { id: string; attribute: string; values: unknown; status: string; claims: Claim[]; createdAt: string; resolution: any }[];
  findings: { id: string; ref: string; title: string; severity: string; status: string; domain: string; sourceKind: string; slaDueAt: string | null }[];
  gaps: { id: string; gapType: string; description: string; severity: string; status: string; createdAt: string }[];
  history: { id: string; change: string; before: any; after: any; userName: string | null; createdAt: string; runId: string | null }[];
  observations: { contract: string; observed: Record<string, unknown>; observedAt: string }[];
}

export function askStratum(question: string, context?: Record<string, unknown>) {
  window.dispatchEvent(new CustomEvent("nexora:ask", { detail: { question, context } }));
}

/** Contextual entity drawer: attributes, verification, provenance, relationships, issues and lifecycle history. */
export function EntityDrawer({ entityId, onClose, onSelectEntity }: { entityId: string | null; onClose: () => void; onSelectEntity: (id: string) => void }) {
  const { data, error, loading, reload } = useApi<Detail>(entityId ? `/api/entities/${entityId}` : null);
  const [tab, setTab] = React.useState("overview");
  React.useEffect(() => setTab("overview"), [entityId]);
  const d = data && data.entity.id === entityId ? data : null;
  const e = d?.entity;
  const openIssues = d ? d.conflicts.filter((c) => c.status === "open").length + d.findings.filter((f) => ["discovered", "reviewed", "confirmed", "remediated"].includes(f.status)).length + d.gaps.filter((g) => g.status === "open").length : 0;

  return (
    <Drawer open={!!entityId} onOpenChange={(o) => !o && onClose()} width="max-w-2xl"
      title={e ? <span className="flex items-center gap-2"><EntityIcon type={e.type} className="text-accent" />{e.name}</span> : loading ? "Loading entity…" : "Entity"}
      description={e ? `${typeLabel(e.type)} · ${e.category} · key ${e.key}` : undefined}
      footer={e && (
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm" variant="primary" data-testid="entity-open-graph"><Link href={`/estate/graph?focus=${e.id}`}><Share2 />Open in graph</Link></Button>
          <Button asChild size="sm" data-testid="entity-investigate"><Link href={`/response/investigations?target=${e.id}`}><Siren />Investigate impact</Link></Button>
          <Button size="sm" variant="ghost" onClick={() => askStratum(`What do we know about ${e.name}, and what are its risks?`, { entityId: e.id, entityName: e.name, entityType: e.type })}><Sparkles className="text-accent" />Ask STRATUM</Button>
        </div>
      )}>
      <div data-testid="entity-drawer">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!d && !error && <DrawerSkeleton />}
        {d && e && (
          <motion.div key={e.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <VerificationBadge status={e.verificationStatus} />
              <Badge tone={e.covered ? "ok" : "medium"}>{e.covered ? "Evidence covered" : "Evidence incomplete"}</Badge>
              <span className="text-xs text-fg-subtle">First seen {fmtDate(e.firstSeenAt)} · last seen {fmtRelative(e.lastSeenAt)}</span>
            </div>
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="mb-4 flex w-full overflow-x-auto">
                <TabsTrigger value="overview">Overview</TabsTrigger>
                <TabsTrigger value="evidence" data-testid="tab-provenance">Provenance <Count n={d.provenance.length} /></TabsTrigger>
                <TabsTrigger value="relationships" data-testid="tab-relationships">Relationships <Count n={d.relationships.length} /></TabsTrigger>
                <TabsTrigger value="issues">Issues <Count n={openIssues} tone={openIssues ? "high" : undefined} /></TabsTrigger>
                <TabsTrigger value="history">History <Count n={d.history.length} /></TabsTrigger>
              </TabsList>
              <TabsContent value="overview"><OverviewTab d={d} onTab={setTab} /></TabsContent>
              <TabsContent value="evidence">
                {d.provenance.length ? <div className="space-y-2">{d.provenance.map((c) => <ClaimCard key={c.id} claim={c} />)}</div>
                  : <EmptyState icon={FileText} title="No source claims" description="This entity has no linked source claims. Rebuild intelligence after adding evidence that mentions it." />}
              </TabsContent>
              <TabsContent value="relationships"><RelationshipsTab d={d} onSelectEntity={onSelectEntity} /></TabsContent>
              <TabsContent value="issues"><IssuesTab d={d} /></TabsContent>
              <TabsContent value="history"><HistoryTab d={d} /></TabsContent>
            </Tabs>
          </motion.div>
        )}
      </div>
    </Drawer>
  );
}

function Count({ n, tone }: { n: number; tone?: "high" }) {
  return <span className={cn("ml-1 rounded px-1 text-[10px] tabular-nums", tone === "high" ? "bg-high/15 text-high" : "bg-bg-subtle text-fg-subtle")}>{n}</span>;
}

function DrawerSkeleton() {
  return <div className="space-y-3" aria-busy><Skeleton className="h-5 w-40" /><Skeleton className="h-8 w-full" /><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>;
}

function OverviewTab({ d, onTab }: { d: Detail; onTab: (t: string) => void }) {
  const attrs = Object.entries(d.entity.attributes ?? {}).filter(([, v]) => v !== null && v !== "");
  const relStates = d.relationships.reduce<Record<string, number>>((m, r) => ((m[r.state] = (m[r.state] ?? 0) + 1), m), {});
  const docs = new Set(d.provenance.map((c) => c.documentId)).size;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Mini label="Source documents" value={docs} onClick={() => onTab("evidence")} />
        <Mini label="Relationships" value={d.relationships.length} onClick={() => onTab("relationships")} />
        <Mini label="Open findings" value={d.findings.filter((f) => !["closed", "validated", "false_positive", "accepted_risk"].includes(f.status)).length} onClick={() => onTab("issues")} tone="critical" />
        <Mini label="Open conflicts" value={d.conflicts.filter((c) => c.status === "open").length} onClick={() => onTab("issues")} tone="high" />
      </div>
      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Attributes</h3>
        {attrs.length ? (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 rounded-lg border border-border p-3 text-sm sm:grid-cols-[minmax(120px,auto)_1fr]">
            {attrs.map(([k, v]) => (
              <React.Fragment key={k}>
                <dt className="text-fg-muted">{titleCase(k)}</dt>
                <dd className="break-words font-medium">{fmtValue(v)}</dd>
              </React.Fragment>
            ))}
          </dl>
        ) : <p className="text-sm text-fg-muted">No attributes were extracted for this entity beyond its identity.</p>}
      </section>
      {d.observations.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Observed posture</h3>
          <div className="space-y-1.5">
            {d.observations.map((o) => (
              <div key={o.contract} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                <span className="font-medium">{titleCase(o.contract)}</span>
                {Object.entries(o.observed).slice(0, 6).map(([k, v]) => <Badge key={k} tone={postureTone(k, v)}>{titleCase(k)}: {fmtValue(v)}</Badge>)}
                <span className="ml-auto text-xs text-fg-subtle">{fmtRelative(o.observedAt)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {d.relationships.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Relationship confidence</h3>
          <div className="flex flex-wrap gap-2">{Object.entries(relStates).map(([s, n]) => <span key={s} className="inline-flex items-center gap-1.5 text-sm"><RelStateBadge state={s} /><span className="tabular-nums text-fg-muted">{n}</span></span>)}</div>
        </section>
      )}
    </div>
  );
}

function postureTone(k: string, v: unknown) {
  const s = String(v);
  if (["expired", "violation", "monitoring_only", "false"].includes(s)) return s === "monitoring_only" ? "medium" as const : "critical" as const;
  if (["0-30"].includes(s)) return "high" as const;
  if (["enforced", "resolved", "true", ">60"].includes(s)) return "ok" as const;
  if (s === "unknown") return "neutral" as const;
  return "neutral" as const;
}

function Mini({ label, value, onClick, tone }: { label: string; value: number; onClick: () => void; tone?: "critical" | "high" }) {
  return (
    <button onClick={onClick} className="rounded-lg border border-border p-2.5 text-left transition-colors hover:border-border-strong hover:bg-bg-subtle cursor-pointer">
      <p className="text-[11px] text-fg-muted">{label}</p>
      <p className={cn("text-lg font-semibold tabular-nums", value > 0 && tone === "critical" && "text-critical", value > 0 && tone === "high" && "text-high")}>{value}</p>
    </button>
  );
}

function RelationshipsTab({ d, onSelectEntity }: { d: Detail; onSelectEntity: (id: string) => void }) {
  const [state, setState] = React.useState<string>("");
  if (!d.relationships.length) return <EmptyState title="No relationships" description="No relationships to other estate entities were found in the evidence." />;
  const rels = state ? d.relationships.filter((r) => r.state === state) : d.relationships;
  const groups = new Map<string, Detail["relationships"]>();
  for (const r of rels) { const k = `${r.direction}:${r.type}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const states = [...new Set(d.relationships.map((r) => r.state))];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by relationship state">
        <button onClick={() => setState("")} className={cn("rounded-md border px-2 py-0.5 text-xs cursor-pointer", !state ? "border-accent bg-accent-soft text-accent" : "border-border text-fg-muted hover:text-fg")}>All {d.relationships.length}</button>
        {states.map((s) => <button key={s} onClick={() => setState(state === s ? "" : s)} aria-pressed={state === s} className={cn("rounded-md cursor-pointer", state === s && "ring-2 ring-accent/40")}><RelStateBadge state={s} /></button>)}
      </div>
      {[...groups.entries()].map(([k, list]) => {
        const [dir, type] = k.split(":");
        return (
          <section key={k}>
            <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-fg-muted">
              {dir === "out" ? <ArrowRight className="size-3.5" /> : <ArrowLeft className="size-3.5" />}
              {dir === "out" ? relLabel(type) : `${relLabel(type)} (incoming)`} <span className="font-normal text-fg-subtle">{list.length}</span>
            </h3>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {list.map((r) => (
                <li key={r.id} data-testid="relationship-row" className={cn("flex flex-wrap items-center gap-2 px-3 py-2 text-sm", r.state === "stale" && "opacity-70")}>
                  <button onClick={() => onSelectEntity(r.other.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-accent cursor-pointer">
                    <EntityIcon type={r.other.type} className="text-fg-muted" />
                    <span className="truncate font-medium">{r.other.name}</span>
                    <span className="shrink-0 text-xs text-fg-subtle">{typeLabel(r.other.type)}</span>
                  </button>
                  <RelStateBadge state={r.state} />
                  <ConfidenceMeter value={r.confidence} />
                  {r.evidence[0] ? (
                    <Link href={`/estate/evidence?document=${r.evidence[0].documentId}`} className="basis-full truncate pl-6 text-xs text-fg-muted hover:text-accent" title={`${r.evidence[0].documentName} — ${describeLocator(r.evidence[0].locator)}`}>
                      <FileText className="mr-1 inline size-3" />{r.evidence[0].documentName} · {describeLocator(r.evidence[0].locator)}{r.evidenceCount > 1 && ` (+${r.evidenceCount - 1} more)`}
                    </Link>
                  ) : <span className="basis-full pl-6 text-xs text-fg-subtle">No direct source evidence (derived by correlation)</span>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function IssuesTab({ d }: { d: Detail }) {
  if (!d.conflicts.length && !d.findings.length && !d.gaps.length) return <EmptyState icon={Crosshair} title="No issues" description="No conflicts, findings or evidence gaps are linked to this entity." />;
  return (
    <div className="space-y-5">
      {d.conflicts.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Conflicts</h3>
          <div className="space-y-3">
            {d.conflicts.map((c) => (
              <div key={c.id} data-testid="entity-conflict" className="rounded-lg border border-high/30 bg-high/5 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">Conflicting {titleCase(c.attribute)}</p>
                  <div className="flex items-center gap-2"><StatusBadge status={c.status} />
                    {c.status === "open" && <Button asChild size="sm" variant="secondary"><Link href={`/overview/build?step=review&conflict=${c.id}`}>Resolve</Link></Button>}</div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">{c.claims.map((cl) => <ClaimCard key={cl.id} claim={cl} highlight={c.resolution?.claimId === cl.id} />)}</div>
              </div>
            ))}
          </div>
        </section>
      )}
      {d.findings.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Findings</h3>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {d.findings.map((f) => (
              <li key={f.id}><Link href={`/security/findings?finding=${f.id}`} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm hover:bg-bg-subtle">
                <SeverityBadge severity={f.severity} /><span className="font-mono text-xs text-fg-subtle">{f.ref}</span><span className="min-w-0 flex-1 truncate font-medium">{f.title}</span><StatusBadge status={f.status} />
              </Link></li>
            ))}
          </ul>
        </section>
      )}
      {d.gaps.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Evidence gaps</h3>
          <ul className="space-y-1.5">
            {d.gaps.map((g) => (
              <li key={g.id} className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                <SeverityBadge severity={g.severity} />
                <div className="min-w-0 flex-1"><p className="font-medium">{titleCase(g.gapType)}</p><p className="text-xs text-fg-muted">{g.description}</p></div>
                <StatusBadge status={g.status} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function HistoryTab({ d }: { d: Detail }) {
  if (!d.history.length) return <EmptyState icon={History} title="No lifecycle history" description="Changes to this entity are recorded here on every build and review decision." />;
  return (
    <ol className="relative ml-2 border-l border-border">
      {d.history.map((h) => (
        <li key={h.id} className="mb-4 ml-4">
          <span className={cn("absolute -left-[5px] mt-1.5 size-2.5 rounded-full border-2 border-panel", h.change === "created" ? "bg-accent" : h.change === "verified" ? "bg-ok" : h.change === "conflict" ? "bg-high" : h.change === "stale" ? "bg-fg-subtle" : "bg-low")} />
          <div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-medium">{titleCase(h.change)}</span><span className="text-xs text-fg-subtle">{fmtDate(h.createdAt, true)}{h.userName ? ` · ${h.userName}` : h.runId ? " · pipeline" : ""}</span></div>
          <HistoryDiff before={h.before} after={h.after} />
        </li>
      ))}
    </ol>
  );
}

function HistoryDiff({ before, after }: { before: any; after: any }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k])).slice(0, 8);
  if (!keys.length) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-xs text-fg-muted">
      {keys.map((k) => (
        <li key={k} className="break-words"><span className="text-fg-subtle">{titleCase(k)}:</span> {before?.[k] !== undefined && <><span className="line-through decoration-critical/60">{fmtValue(before[k])}</span> → </>}<span className="text-fg">{fmtValue(after?.[k])}</span></li>
      ))}
    </ul>
  );
}
