"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { Activity, BadgeCheck, Eye, FileKey2, Fingerprint, Flame, Gavel, Network, ShieldAlert, Timer, Archive, ArrowRight, Radar, HelpCircle } from "lucide-react";
import { useApi } from "@/lib/use-api";
import { SEVERITIES, CERT_BUCKETS, WAF_MODES } from "@/lib/domain";
import { cn, fmtDate, fmtRelative, titleCase } from "@/lib/utils";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge, SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageSkeleton } from "@/components/estate/page-skeleton";
import { Chart, axisStyle, type ChartColors } from "./chart";
import { SegmentBar, SectionTitle, SourceKindBadge, SlaBadge } from "./common";
import { SOURCE_KIND_LABELS } from "@/lib/security-domains";

type Sev = (typeof SEVERITIES)[number];
interface Posture {
  lastRun: { id: string; status: string; finished_at: string | null } | null;
  findings: {
    total: number; active: number; bySeverity: Record<Sev, number>; bySource: Record<string, Record<Sev, number>>; byStatus: Record<string, number>;
    byDomain: Record<string, { label: string; count: number; bySeverity: Record<Sev, number> }>;
    sla: { overdue: number; atRisk: number; onTrack: number; noSla: number; overdueItems: { id: string; ref: string; title: string; severity: string; sla_due_at: string; owner: string | null }[] };
  };
  contracts: {
    certificates: { total: number; buckets: Record<string, number>; items: { entityId: string; name: string; bucket: string; days: number | null; conflicting: boolean }[] };
    edge: { total: number; tiers: { tier: string; total: number; covered: number; notCovered: number; unknown: number }[]; items: any[] };
    waf: { total: number; modes: Record<string, number>; items: { entityId: string; name: string; mode: string; environment: string | null }[] };
    monitoring: { total: number; stages: Record<string, number>; items: { entityId: string; name: string; stage: string }[] };
    access: { total: number; privileged: number; mfa: { yes: number; no: number; unknown: number }; ownerMissing: number; validated: number; items: any[] };
    evidence: { total: number; freshness: Record<string, number>; items: any[] };
  };
  policies: { id: string; key: string; version: number; name: string; contract: string; severity: string; compliant: number; violation: number; unknown: number; evaluated_at: string | null }[];
  domains: { id: string; label: string; analysis: string; entities: { type: string; count: number }[]; observations: number; claims: number; openFindings: number; worstSeverity: string | null; coverage: "evidenced" | "partial" | "unknown"; unknowns: string[] }[];
  openGaps: number;
}

const SOURCE_ORDER = ["verified", "scanner", "document_reported", "ai_suggested"];

export function PostureView() {
  const { data, error, loading, reload } = useApi<Posture>("/api/posture");
  if (error) return <><Header /><ErrorState message={error} onRetry={reload} /></>;
  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;
  const empty = data.findings.total === 0 && data.domains.every((d) => d.coverage === "unknown");
  const f = data.findings;
  return (
    <div data-testid="posture-view">
      <Header lastRun={data.lastRun} />
      {empty ? (
        <EmptyState icon={ShieldAlert} title="No security intelligence yet" description="Posture is computed from findings, observations and policy evaluations produced when evidence is processed. Build Estate Intelligence to populate it."
          action={<Button asChild variant="primary" size="sm"><Link href="/overview/build">Build Estate Intelligence</Link></Button>} />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatTile label="Active findings" value={f.active} hint={`${f.total} total incl. resolved`} />
            <StatTile label="Critical & high" value={f.bySeverity.critical + f.bySeverity.high} tone={f.bySeverity.critical + f.bySeverity.high ? "critical" : "ok"} hint={`${f.bySeverity.critical} critical · ${f.bySeverity.high} high`} />
            <StatTile label="SLA overdue" value={f.sla.overdue} tone={f.sla.overdue ? "critical" : "ok"} hint="Past remediation due date" />
            <StatTile label="SLA at risk" value={f.sla.atRisk} tone={f.sla.atRisk ? "medium" : undefined} hint="Due soon" />
            <StatTile label="Open evidence gaps" value={data.openGaps} tone={data.openGaps ? "medium" : "ok"} hint={<Link className="text-accent hover:underline" href="/estate/evidence">Review gaps</Link>} />
          </div>

          <div className="grid gap-4 xl:grid-cols-5 [&>*]:min-w-0">
            <Card className="xl:col-span-3">
              <CardHeader title="Active findings by source and severity" description="Document-reported, scanner, verified and AI-suggested findings are kept distinct." action={<Button asChild size="sm" variant="ghost"><Link href="/security/findings">All findings <ArrowRight /></Link></Button>} />
              <CardBody><SourceChart data={f.bySource} /></CardBody>
            </Card>
            <Card className="xl:col-span-2">
              <CardHeader title="Remediation SLA" description="Shared remediation contract: priority, SLA, owner and validation." />
              <CardBody>
                <SegmentBar label="SLA status" className="h-2.5" segments={[
                  { key: "overdue", value: f.sla.overdue, color: "critical", label: "Overdue" }, { key: "atRisk", value: f.sla.atRisk, color: "medium", label: "At risk" },
                  { key: "onTrack", value: f.sla.onTrack, color: "ok", label: "On track" }, { key: "noSla", value: f.sla.noSla, color: "border-strong", label: "No SLA" }]} />
                <dl className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">
                  {[["Overdue", f.sla.overdue, "text-critical"], ["At risk", f.sla.atRisk, "text-medium"], ["On track", f.sla.onTrack, "text-ok"], ["No SLA", f.sla.noSla, "text-fg-muted"]].map(([l, v, c]) => (
                    <div key={l as string}><dt className="text-fg-muted">{l}</dt><dd className={cn("text-lg font-semibold tabular-nums", c as string)}>{v}</dd></div>
                  ))}
                </dl>
                <ul className="mt-3 divide-y divide-border rounded-lg border border-border">
                  {f.sla.overdueItems.length === 0 && <li className="px-3 py-4 text-center text-xs text-fg-muted">No overdue findings.</li>}
                  {f.sla.overdueItems.map((x) => (
                    <li key={x.id}>
                      <Link href={`/security/findings?finding=${x.id}`} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-bg-subtle">
                        <SeverityBadge severity={x.severity} /><span className="font-mono text-xs text-fg-muted">{x.ref}</span>
                        <span className="min-w-0 flex-1 truncate">{x.title}</span><span className="shrink-0 text-xs text-critical">due {fmtDate(x.sla_due_at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          </div>

          <Card>
            <CardHeader title="Active findings by analysis domain" description="Click a bar to open the findings for that domain." />
            <CardBody><DomainChart byDomain={f.byDomain} /></CardBody>
          </Card>

          <section aria-labelledby="obs-h">
            <SectionTitle icon={Eye} title="Observed conditions" description="What the evidence shows, per shared assessment contract. Observations are facts — they are not policy verdicts." />
            <h2 id="obs-h" className="sr-only">Observed conditions</h2>
            <Observations c={data.contracts} />
          </section>

          <section aria-labelledby="pol-h">
            <SectionTitle icon={Gavel} title="Policy verdicts" description="Versioned organisational expectations evaluated against the observations above."
              action={<Button asChild size="sm" variant="ghost"><Link href="/settings/policies">Manage policies <ArrowRight /></Link></Button>} />
            <h2 id="pol-h" className="sr-only">Policy verdicts</h2>
            <Policies rows={data.policies} />
          </section>

          <section>
            <SectionTitle icon={Radar} title="Security analysis domains" description="Evidence present and unknowns for each of the 14 analysis domains." />
            <div className="grid gap-3 [&>*]:min-w-0 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" data-testid="domain-cards">
              {data.domains.map((d, i) => <DomainCard key={d.id} d={d} i={i} />)}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function Header({ lastRun }: { lastRun?: Posture["lastRun"] }) {
  return <PageHeader eyebrow="Security" title="Posture" description="Security posture across findings, observed conditions and policy verdicts — every figure traces back to evidence."
    actions={lastRun ? <span className="text-xs text-fg-muted">Last build: <StatusBadge status={lastRun.status} /> {lastRun.finished_at ? fmtRelative(lastRun.finished_at) : ""}</span> : undefined} />;
}

function SourceChart({ data }: { data: Record<string, Record<Sev, number>> }) {
  const kinds = SOURCE_ORDER.filter((k) => data[k]);
  const [view, setView] = React.useState<"chart" | "table">("chart");
  if (!kinds.length) return <p className="py-8 text-center text-sm text-fg-muted">No active findings.</p>;
  const option = (c: ChartColors) => ({
    grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
    legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 10, itemHeight: 10, textStyle: { color: c["fg-muted"], fontSize: 11 } },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: c.border, opacity: 0.25 } } },
    xAxis: { type: "value", minInterval: 1, ...axisStyle(c) },
    yAxis: { type: "category", data: kinds.map((k) => SOURCE_KIND_LABELS[k]?.label ?? k), inverse: true, ...axisStyle(c), splitLine: { show: false } },
    series: SEVERITIES.map((s) => ({ name: titleCase(s), type: "bar", stack: "s", barWidth: 16, data: kinds.map((k) => data[k][s] || null),
      itemStyle: { color: c[s], borderColor: c.panel, borderWidth: 1, borderRadius: 2 }, emphasis: { focus: "series" } })),
  });
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">{kinds.map((k) => <SourceKindBadge key={k} kind={k} />)}</div>
        <ViewToggle view={view} setView={setView} />
      </div>
      {view === "chart" ? <Chart label="Active findings by source kind, stacked by severity" height={Math.max(150, kinds.length * 44 + 50)} option={option} /> : (
        <table className="w-full text-sm"><thead><tr className="text-left text-xs text-fg-muted"><th className="py-1.5 font-medium">Source</th>{SEVERITIES.map((s) => <th key={s} className="py-1.5 text-right font-medium">{titleCase(s)}</th>)}</tr></thead>
          <tbody>{kinds.map((k) => <tr key={k} className="border-t border-border"><td className="py-1.5"><SourceKindBadge kind={k} /></td>{SEVERITIES.map((s) => <td key={s} className="py-1.5 text-right tabular-nums">{data[k][s]}</td>)}</tr>)}</tbody></table>
      )}
    </div>
  );
}

function ViewToggle({ view, setView }: { view: "chart" | "table"; setView: (v: "chart" | "table") => void }) {
  return (
    <div className="inline-flex rounded-md border border-border p-0.5 text-xs" role="group" aria-label="Chart or table">
      {(["chart", "table"] as const).map((v) => <button key={v} aria-pressed={view === v} onClick={() => setView(v)} className={cn("rounded px-2 py-0.5 cursor-pointer", view === v ? "bg-bg-subtle text-fg" : "text-fg-muted")}>{titleCase(v)}</button>)}
    </div>
  );
}

function DomainChart({ byDomain }: { byDomain: Posture["findings"]["byDomain"] }) {
  const rows = Object.entries(byDomain).sort((a, b) => b[1].count - a[1].count);
  const [view, setView] = React.useState<"chart" | "table">("chart");
  if (!rows.length) return <p className="py-8 text-center text-sm text-fg-muted">No active findings.</p>;
  const option = (c: ChartColors) => ({
    grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
    legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 10, itemHeight: 10, textStyle: { color: c["fg-muted"], fontSize: 11 } },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: c.border, opacity: 0.25 } } },
    xAxis: { type: "value", minInterval: 1, ...axisStyle(c) },
    yAxis: { type: "category", inverse: true, data: rows.map(([, v]) => v.label), ...axisStyle(c), splitLine: { show: false } },
    series: SEVERITIES.map((s) => ({ name: titleCase(s), type: "bar", stack: "d", barWidth: 14, data: rows.map(([, v]) => v.bySeverity[s] || null), itemStyle: { color: c[s], borderColor: c.panel, borderWidth: 1, borderRadius: 2 } })),
  });
  return (
    <div>
      <div className="mb-2 flex justify-end"><ViewToggle view={view} setView={setView} /></div>
      {view === "chart" ? <Chart label="Active findings by analysis domain" height={Math.max(160, rows.length * 30 + 50)} option={option}
        onEvents={{ click: (p: any) => { const row = rows[p.dataIndex]; if (row) window.location.href = `/security/findings?domain=${encodeURIComponent(row[0])}`; } }} /> : (
        <table className="w-full text-sm"><thead><tr className="text-left text-xs text-fg-muted"><th className="py-1.5 font-medium">Domain</th>{SEVERITIES.map((s) => <th key={s} className="py-1.5 text-right font-medium">{titleCase(s)}</th>)}<th className="py-1.5 text-right font-medium">Total</th></tr></thead>
          <tbody>{rows.map(([k, v]) => <tr key={k} className="border-t border-border"><td className="py-1.5"><Link className="text-accent hover:underline" href={`/security/findings?domain=${encodeURIComponent(k)}`}>{v.label}</Link></td>{SEVERITIES.map((s) => <td key={s} className="py-1.5 text-right tabular-nums">{v.bySeverity[s]}</td>)}<td className="py-1.5 text-right font-medium tabular-nums">{v.count}</td></tr>)}</tbody></table>
      )}
    </div>
  );
}

const CERT_COLORS: Record<string, string> = { expired: "critical", "0-30": "high", "31-60": "medium", ">60": "ok", unknown: "border-strong" };
const CERT_LABELS: Record<string, string> = { expired: "Expired", "0-30": "0–30 days", "31-60": "31–60 days", ">60": "Beyond 60", unknown: "Unknown" };
const WAF_COLORS: Record<string, string> = { enforced: "ok", configured: "low", monitoring_only: "medium", unknown: "border-strong" };
const MON_STAGES = ["configured", "triggered", "delivered", "acknowledged", "resolved", "unknown"];

function ContractCard({ icon: Icon, title, total, unit, children, testId }: { icon: any; title: string; total: number; unit: string; children: React.ReactNode; testId: string }) {
  return (
    <Card data-testid={testId} className="flex flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Icon className="size-4 text-fg-muted" aria-hidden />{title}</h3>
        <span className="text-xs text-fg-muted tabular-nums">{total} {unit}</span>
      </div>
      <div className="flex-1 p-4">{total === 0 ? <p className="flex items-center gap-1.5 text-xs text-fg-muted"><HelpCircle className="size-3.5" />No observations — status unknown. Add evidence covering this contract.</p> : children}</div>
    </Card>
  );
}

function Legend({ rows }: { rows: { label: string; value: number; color: string; href?: string }[] }) {
  return (
    <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
      {rows.map((r) => (
        <li key={r.label} className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-fg-muted"><span className="size-2 rounded-sm" style={{ background: `hsl(var(--${r.color}))` }} aria-hidden />{r.label}</span>
          <span className="font-medium tabular-nums">{r.value}</span>
        </li>
      ))}
    </ul>
  );
}

function Observations({ c }: { c: Posture["contracts"] }) {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0">
      <ContractCard testId="contract-certificates" icon={FileKey2} title="Certificates" total={c.certificates.total} unit="certificates">
        <SegmentBar label="Certificate expiry" segments={CERT_BUCKETS.map((b) => ({ key: b, value: c.certificates.buckets[b] ?? 0, color: CERT_COLORS[b], label: CERT_LABELS[b] }))} />
        <Legend rows={CERT_BUCKETS.map((b) => ({ label: CERT_LABELS[b], value: c.certificates.buckets[b] ?? 0, color: CERT_COLORS[b] }))} />
        <EntityList items={c.certificates.items.filter((i) => i.bucket === "expired" || i.bucket === "0-30").slice(0, 4).map((i) => ({ id: i.entityId, name: i.name, note: i.bucket === "expired" ? `expired${i.days != null ? ` ${Math.abs(i.days)}d ago` : ""}` : `${i.days}d left`, tone: i.bucket === "expired" ? "critical" : "high" }))} />
      </ContractCard>
      <ContractCard testId="contract-edge" icon={Network} title="Edge security coverage" total={c.edge.total} unit="tier observations">
        <ul className="space-y-3">
          {c.edge.tiers.map((t) => (
            <li key={t.tier}>
              <div className="mb-1 flex items-center justify-between text-xs"><span className="font-medium">{titleCase(t.tier)}</span><span className="text-fg-muted tabular-nums">{t.covered}/{t.total} covered{t.unknown ? ` · ${t.unknown} unknown` : ""}</span></div>
              <SegmentBar label={`${t.tier} edge coverage`} segments={[{ key: "c", value: t.covered, color: "ok", label: "Covered" }, { key: "n", value: t.notCovered, color: "critical", label: "Not covered" }, { key: "u", value: t.unknown, color: "border-strong", label: "Unknown" }]} />
              {t.total === 0 && <p className="mt-1 text-[11px] text-fg-subtle">No {t.tier} tier observed.</p>}
            </li>
          ))}
        </ul>
      </ContractCard>
      <ContractCard testId="contract-waf" icon={Flame} title="WAF mode" total={c.waf.total} unit="WAFs">
        <SegmentBar label="WAF modes" segments={WAF_MODES.map((m) => ({ key: m, value: c.waf.modes[m] ?? 0, color: WAF_COLORS[m], label: titleCase(m) }))} />
        <Legend rows={WAF_MODES.map((m) => ({ label: titleCase(m), value: c.waf.modes[m] ?? 0, color: WAF_COLORS[m] }))} />
        <EntityList items={c.waf.items.filter((w) => w.mode !== "enforced").slice(0, 4).map((w) => ({ id: w.entityId, name: w.name, note: `${titleCase(w.mode)}${w.environment ? ` · ${w.environment}` : ""}`, tone: w.mode === "unknown" ? "neutral" : "medium" }))} />
      </ContractCard>
      <ContractCard testId="contract-monitoring" icon={Activity} title="Monitoring lifecycle" total={c.monitoring.total} unit="monitors">
        <ol className="flex items-stretch gap-1" aria-label="Alert lifecycle stages">
          {MON_STAGES.filter((s) => s !== "unknown").map((s) => (
            <li key={s} className="flex-1 rounded-md border border-border bg-bg-subtle/60 px-1.5 py-2 text-center">
              <p className="text-lg font-semibold tabular-nums">{c.monitoring.stages[s] ?? 0}</p>
              <p className="text-[10px] leading-tight text-fg-muted">{titleCase(s)}</p>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-xs text-fg-muted">{c.monitoring.stages.unknown ?? 0} monitor(s) without alert lifecycle evidence. Resolved = configured through a delivered and resolved alert.</p>
      </ContractCard>
      <ContractCard testId="contract-access" icon={Fingerprint} title="Access" total={c.access.total} unit="identities">
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-xs text-fg-muted">Privileged</dt><dd className="text-lg font-semibold tabular-nums">{c.access.privileged}</dd></div>
          <div><dt className="text-xs text-fg-muted">Validated privileges</dt><dd className="text-lg font-semibold tabular-nums">{c.access.validated}</dd></div>
          <div><dt className="text-xs text-fg-muted">MFA yes / no / unknown</dt><dd className="font-semibold tabular-nums">{c.access.mfa.yes} / <span className={c.access.mfa.no ? "text-critical" : ""}>{c.access.mfa.no}</span> / {c.access.mfa.unknown}</dd></div>
          <div><dt className="text-xs text-fg-muted">Owner missing</dt><dd className={cn("text-lg font-semibold tabular-nums", c.access.ownerMissing && "text-high")}>{c.access.ownerMissing}</dd></div>
        </dl>
      </ContractCard>
      <ContractCard testId="contract-evidence" icon={Archive} title="Evidence freshness" total={c.evidence.total} unit="observations">
        <SegmentBar label="Evidence freshness" segments={Object.entries(c.evidence.freshness).map(([k, v], i) => ({ key: k, value: v, color: ["ok", "medium", "critical", "border-strong"][i], label: k }))} />
        <Legend rows={Object.entries(c.evidence.freshness).map(([k, v], i) => ({ label: k, value: v, color: ["ok", "medium", "critical", "border-strong"][i] }))} />
      </ContractCard>
    </div>
  );
}

function EntityList({ items }: { items: { id: string; name: string; note: string; tone: string }[] }) {
  if (!items.length) return null;
  return (
    <ul className="mt-3 space-y-1 border-t border-border pt-2">
      {items.map((i) => (
        <li key={i.id + i.note} className="flex items-center justify-between gap-2 text-xs">
          <Link href={`/estate/inventory?entity=${i.id}`} className="min-w-0 truncate text-accent hover:underline">{i.name}</Link>
          <Badge tone={i.tone as any}>{i.note}</Badge>
        </li>
      ))}
    </ul>
  );
}

function Policies({ rows }: { rows: Posture["policies"] }) {
  if (!rows.length) return <Card><EmptyState icon={Gavel} title="No active policies" description="Define versioned expected conditions in Settings → Policies to evaluate observations." /></Card>;
  return (
    <Card className="overflow-x-auto" data-testid="policy-verdicts">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="border-b border-border bg-bg-subtle/60 text-left text-xs text-fg-muted">
          <tr><th className="px-3 py-2 font-medium">Policy</th><th className="px-3 py-2 font-medium">Contract</th><th className="px-3 py-2 font-medium">Severity</th><th className="px-3 py-2 text-right font-medium">Compliant</th><th className="px-3 py-2 text-right font-medium">Violation</th><th className="px-3 py-2 text-right font-medium">Unknown</th><th className="px-3 py-2 font-medium">Evaluated</th></tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} className="border-b border-border last:border-0">
              <td className="px-3 py-2"><p className="font-medium">{p.name}</p><p className="font-mono text-[11px] text-fg-subtle">{p.key} · v{p.version}</p></td>
              <td className="px-3 py-2 text-fg-muted">{titleCase(p.contract)}</td>
              <td className="px-3 py-2"><SeverityBadge severity={p.severity} /></td>
              <td className="px-3 py-2 text-right tabular-nums text-ok">{p.compliant}</td>
              <td className="px-3 py-2 text-right tabular-nums"><span className={p.violation ? "font-semibold text-critical" : ""}>{p.violation}</span></td>
              <td className="px-3 py-2 text-right tabular-nums text-fg-muted">{p.unknown}</td>
              <td className="px-3 py-2 text-xs text-fg-muted">{p.evaluated_at ? fmtRelative(p.evaluated_at) : "Not evaluated"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

const COVERAGE: Record<string, { label: string; tone: any; icon: any }> = {
  evidenced: { label: "Evidenced", tone: "ok", icon: BadgeCheck },
  partial: { label: "Partial evidence", tone: "medium", icon: Timer },
  unknown: { label: "Unknown", tone: "neutral", icon: HelpCircle },
};

function DomainCard({ d, i }: { d: Posture["domains"][number]; i: number }) {
  const cov = COVERAGE[d.coverage];
  const Icon = cov.icon;
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.02, 0.25), duration: 0.2 }}>
      <Card className="flex h-full flex-col p-4" data-testid={`domain-${d.id}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0"><h3 className="text-sm font-semibold">{d.label}</h3><p className="mt-0.5 text-xs text-fg-muted">{d.analysis}</p></div>
          <Badge tone={cov.tone}><Icon className="size-3" aria-hidden />{cov.label}</Badge>
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-md bg-bg-subtle/70 py-1.5"><dt className="text-[10px] text-fg-muted">Records</dt><dd className="text-sm font-semibold tabular-nums">{d.entities.reduce((s, e) => s + e.count, 0)}</dd></div>
          <div className="rounded-md bg-bg-subtle/70 py-1.5"><dt className="text-[10px] text-fg-muted">Observations</dt><dd className="text-sm font-semibold tabular-nums">{d.observations}</dd></div>
          <div className="rounded-md bg-bg-subtle/70 py-1.5"><dt className="text-[10px] text-fg-muted">Open findings</dt><dd className="text-sm font-semibold tabular-nums">{d.openFindings ? <Link className="text-accent hover:underline" href={`/security/findings?domain=${d.id}`}>{d.openFindings}</Link> : 0}</dd></div>
        </dl>
        {d.worstSeverity && <p className="mt-2 flex items-center gap-1.5 text-xs text-fg-muted">Worst: <SeverityBadge severity={d.worstSeverity} /></p>}
        {d.unknowns.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-xs text-fg-muted">
            {d.unknowns.slice(0, 3).map((u) => <li key={u} className="flex gap-1.5"><HelpCircle className="mt-0.5 size-3 shrink-0 text-fg-subtle" aria-hidden />{u}</li>)}
          </ul>
        )}
      </Card>
    </motion.div>
  );
}

export function PostureSkeleton() { return <Skeleton className="h-96" />; }
