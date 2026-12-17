"use client";
import * as React from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, FolderOpen, Loader2, RefreshCw, Siren, X } from "lucide-react";
import { api, useApi } from "@/lib/use-api";
import { INVESTIGATION_SCENARIOS, type InvestigationScenario } from "@/lib/security-domains";
import { cn, fmtDate, fmtRelative, titleCase } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/inputs";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { useShellUser } from "@/components/shell/app-shell";
import { EntityChip, typeLabel } from "@/components/estate/entity-meta";
import { useQueryParam, useQueryUpdater } from "@/components/estate/use-query-param";
import { BlastRadiusReport, type BlastRadius } from "./blast-radius-report";
import { TargetSearch } from "./target-search";

interface InvRow { id: string; title: string; scenario: string; status: string; created_at: string; updated_at: string; target_entity_id: string | null; target_name: string | null; target_type: string | null; headline: string | null; totals: any; confirmed: any; created_by_name: string | null }

export function InvestigationsView() {
  const list = useApi<{ investigations: InvRow[] }>("/api/investigations");
  const [invId] = useQueryParam("investigation");
  const [targetParam] = useQueryParam("target");
  const update = useQueryUpdater();
  const user = useShellUser();
  const canEdit = user?.role !== "viewer";
  const [target, setTarget] = React.useState<{ entityId: string; name: string; type: string } | null>(null);
  const [scenario, setScenario] = React.useState<InvestigationScenario>("unavailable");
  const [title, setTitle] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  // Deep link from an entity drawer: /response/investigations?target=<entityId>
  React.useEffect(() => {
    if (!targetParam) return;
    api<any>(`/api/entities/${targetParam}`).then((d) => setTarget({ entityId: d.entity.id, name: d.entity.name, type: d.entity.type })).catch(() => setErr("The requested target was not found in this workspace."));
  }, [targetParam]);

  const start = async () => {
    if (!target) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<{ id: string }>("/api/investigations", { method: "POST", json: { entityId: target.entityId, scenario, title: title.trim() || null } });
      list.reload(); setTarget(null); setTitle("");
      update({ investigation: r.id, target: null });
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };

  if (invId) return <InvestigationDetail id={invId} onBack={() => update({ investigation: null })} onChanged={list.reload} canEdit={canEdit} />;

  const rows = list.data?.investigations ?? [];
  return (
    <>
      <PageHeader eyebrow="Response" title="Investigations" description="Search a target and analyse what happens if it fails or is compromised: confirmed versus potential impact, dependency paths, owners, recovery procedures and evidence gaps." />
      {canEdit && (
        <Card className="mb-6" data-testid="new-investigation">
          <CardHeader title="Start an investigation" description="Containment options are recommendations only — STRATUM never changes infrastructure." />
          <CardBody className="space-y-3">
            {target ? (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-bg-subtle px-3 py-2">
                <EntityChip type={target.type} name={target.name} className="flex-1 font-medium" /><span className="text-xs text-fg-muted">{typeLabel(target.type)}</span>
                <button aria-label="Clear target" className="rounded p-1 hover:bg-panel cursor-pointer" onClick={() => { setTarget(null); update({ target: null }); }}><X className="size-4" /></button>
              </div>
            ) : <TargetSearch onPick={(h) => setTarget({ entityId: h.entityId, name: h.name, type: h.type })} />}
            <fieldset className="flex flex-wrap gap-2" aria-label="Scenario">
              <legend className="sr-only">Scenario</legend>
              {INVESTIGATION_SCENARIOS.map((s) => (
                <label key={s.id} className={cn("flex min-w-[180px] flex-1 cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm transition-colors", scenario === s.id ? "border-accent/50 bg-accent-soft/50" : "border-border hover:border-border-strong")}>
                  <input type="radio" name="scenario" value={s.id} checked={scenario === s.id} onChange={() => setScenario(s.id)} className="mt-0.5 accent-[hsl(var(--accent))]" data-testid={`scenario-${s.id}`} />
                  <span><span className="font-medium">{s.label}</span><span className="block text-xs text-fg-muted">{s.description}</span></span>
                </label>
              ))}
            </fieldset>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[220px] flex-1"><Label htmlFor="inv-title">Title (optional)</Label><Input id="inv-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={target ? `${target.name} ${scenario}` : "e.g. Shared Dispatcher outage"} /></div>
              <Button variant="primary" disabled={!target || busy} onClick={start} data-testid="start-investigation">{busy ? <Loader2 className="animate-spin" /> : <Siren />}Analyse impact</Button>
            </div>
            {err && <p role="alert" className="text-sm text-critical">{err}</p>}
          </CardBody>
        </Card>
      )}
      <h2 className="mb-2 text-sm font-semibold">Investigations</h2>
      {list.error ? <ErrorState message={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Skeleton className="h-40" /> : rows.length === 0 ? (
        <EmptyState icon={Siren} title="No investigations yet" description="Search a domain, application, BAID, repository, CVE, integration or infrastructure component above to analyse its blast radius." />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="investigation-list">
          {rows.map((r) => (
            <li key={r.id}>
              <button onClick={() => update({ investigation: r.id })} className="h-full w-full rounded-xl border border-border bg-panel p-4 text-left transition-colors hover:border-border-strong cursor-pointer">
                <div className="flex items-center justify-between gap-2"><Badge tone={r.scenario === "compromised" ? "critical" : r.scenario === "degraded" ? "medium" : "high"}>{titleCase(r.scenario)}</Badge><StatusBadge status={r.status} /></div>
                <p className="mt-2 text-sm font-semibold">{r.title}</p>
                <p className="mt-1 line-clamp-2 text-xs text-fg-muted">{r.headline ?? "—"}</p>
                {r.totals && <p className="mt-2 text-xs tabular-nums text-fg-muted">{r.confirmed?.entities ?? 0} confirmed · {(r.totals.entities ?? 0) - (r.confirmed?.entities ?? 0)} potential impacted entities</p>}
                <p className="mt-2 text-[11px] text-fg-subtle">{r.created_by_name ?? "System"} · {fmtDate(r.created_at, true)}</p>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function InvestigationDetail({ id, onBack, onChanged, canEdit }: { id: string; onBack: () => void; onChanged: () => void; canEdit: boolean }) {
  const { data, error, loading, reload, setData } = useApi<{ id: string; title: string; scenario: string; status: string; result: BlastRadius; created_at: string; updated_at: string; created_by_name: string | null; target_entity_id: string | null }>(`/api/investigations/${id}`);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const patch = async (json: Record<string, unknown>, k: string) => {
    setBusy(k); setErr(null);
    try { setData(await api(`/api/investigations/${id}`, { method: "PATCH", json })); onChanged(); } catch (x: any) { setErr(x.message); } finally { setBusy(null); }
  };
  return (
    <>
      <Button variant="ghost" size="sm" className="mb-3 -ml-2" onClick={onBack}><ArrowLeft />All investigations</Button>
      {error ? <ErrorState message={error} onRetry={reload} /> : loading && !data ? <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-32" /><Skeleton className="h-96" /></div> : data ? (
        <>
          <PageHeader eyebrow="Investigation" title={data.title}
            description={<>Opened by {data.created_by_name ?? "System"} {fmtRelative(data.created_at)} · last analysed {fmtRelative(data.result.computedAt ?? data.updated_at)} · <StatusBadge status={data.status} /></>}
            actions={canEdit ? (
              <>
                <Button size="sm" disabled={!!busy || !data.target_entity_id} onClick={() => patch({ refresh: true }, "refresh")} data-testid="refresh-investigation">{busy === "refresh" ? <Loader2 className="animate-spin" /> : <RefreshCw />}Re-analyse with current estate</Button>
                {data.status === "open"
                  ? <Button size="sm" disabled={!!busy} onClick={() => patch({ status: "closed" }, "close")}><CheckCircle2 />Close</Button>
                  : <Button size="sm" disabled={!!busy} onClick={() => patch({ status: "open" }, "open")}><FolderOpen />Reopen</Button>}
              </>
            ) : undefined} />
          {err && <p role="alert" className="mb-3 text-sm text-critical">{err}</p>}
          <BlastRadiusReport r={data.result} />
          <p className="mt-4 text-xs text-fg-muted">Need a different angle? <Link className="text-accent hover:underline" href={`/response/impact?entity=${data.result.target.id}`}>Open impact analysis for {data.result.target.name}</Link></p>
        </>
      ) : null}
    </>
  );
}
