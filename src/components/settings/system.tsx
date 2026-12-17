"use client";
import * as React from "react";
import { CheckCircle2, AlertTriangle, XCircle, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/states";
import { cn, fmtDate, fmtRelative } from "@/lib/utils";
import { CodeBlock } from "./common";

interface Health {
  status: "ok" | "degraded" | "down"; version: string; gitSha: string | null; node: string; uptimeSeconds: number; checkedAt: string;
  database: { ok: boolean; latencyMs: number | null; message: string; serverVersion?: string };
  migrations: { ok: boolean; applied: string[]; pending: string[] };
  worker: { ok: boolean; lastHeartbeatAt: string | null; activeJobs: number; queued: number; failed: number; message: string };
}

const STATUS = { ok: { icon: CheckCircle2, tone: "ok" as const, label: "Healthy" }, degraded: { icon: AlertTriangle, tone: "medium" as const, label: "Degraded" }, down: { icon: XCircle, tone: "critical" as const, label: "Down" } };

function Check({ ok, warn, title, children }: { ok: boolean; warn?: boolean; title: string; children: React.ReactNode }) {
  const Icon = ok ? CheckCircle2 : warn ? AlertTriangle : XCircle;
  return (
    <Card>
      <CardBody className="flex gap-3">
        <Icon className={cn("mt-0.5 size-5 shrink-0", ok ? "text-ok" : warn ? "text-medium" : "text-critical")} aria-label={ok ? "OK" : warn ? "Warning" : "Failing"} />
        <div className="min-w-0 space-y-1"><h2 className="text-sm font-semibold">{title}</h2><div className="text-[13px] text-fg-muted">{children}</div></div>
      </CardBody>
    </Card>
  );
}

function uptime(s: number) {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

export function SystemView() {
  const [data, setData] = React.useState<Health | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const load = React.useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      setData(await res.json()); // 503 still carries the diagnostic body
    } catch (e) { setError(`Health endpoint unreachable: ${(e as Error).message}`); }
    finally { setLoading(false); }
  }, []);
  React.useEffect(() => { void load(); }, [load]);

  const s = data ? STATUS[data.status] : null;
  return (
    <div data-testid="settings-system">
      <PageHeader eyebrow="Settings" title="System" description="Live health of this STRATUM installation: database, migrations, background worker and build information. Also available at GET /api/health (status only when unauthenticated)."
        actions={<Button size="sm" variant="secondary" onClick={load} disabled={loading} data-testid="health-refresh"><RefreshCw className={cn(loading && "animate-spin")} />Re-check</Button>} />
      {error && <p role="alert" className="mb-4 rounded-lg border border-critical/30 bg-critical/10 px-3 py-2 text-[13px] text-critical">{error}</p>}
      {!data ? <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-panel px-4 py-3" data-testid="health-status">
            {s && <Badge tone={s.tone}><s.icon className="size-3" aria-hidden />{s.label}</Badge>}
            <span className="text-[13px]">STRATUM v{data.version}{data.gitSha ? ` · ${data.gitSha}` : ""}</span>
            <span className="text-xs text-fg-muted">Node {data.node} · up {uptime(data.uptimeSeconds)} · checked {fmtDate(data.checkedAt, true)}</span>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Check ok={data.database.ok} title="Database">
              <p>{data.database.message}{data.database.latencyMs != null ? ` · ${data.database.latencyMs} ms` : ""}</p>
              {data.database.serverVersion && <p className="text-xs">PostgreSQL {data.database.serverVersion}</p>}
            </Check>
            <Check ok={data.migrations.ok} title="Migrations">
              <p>{data.migrations.applied.length} applied{data.migrations.pending.length ? `, ${data.migrations.pending.length} pending` : " · schema up to date"}</p>
              {data.migrations.pending.length > 0 && <p className="font-mono text-xs text-critical">{data.migrations.pending.join(", ")}</p>}
              {data.migrations.applied.length > 0 && <p className="text-xs">Latest: <span className="font-mono">{data.migrations.applied[data.migrations.applied.length - 1]}</span></p>}
            </Check>
            <Check ok={data.worker.ok} warn={!data.worker.ok} title="Background worker">
              <p>{data.worker.message}</p>
              <p className="text-xs">{data.worker.activeJobs} running · {data.worker.queued} queued · {data.worker.failed} failed{data.worker.lastHeartbeatAt ? ` · last activity ${fmtRelative(data.worker.lastHeartbeatAt)}` : ""}</p>
            </Check>
            <Check ok title="Build">
              <p>Version {data.version}{data.gitSha ? `, commit ${data.gitSha}` : " (git commit not available)"}</p>
              <p className="text-xs">Runtime Node {data.node}</p>
            </Check>
          </div>
          <Card>
            <CardHeader title="Troubleshooting" />
            <CardBody className="space-y-4 text-[13px]">
              <div><p className="font-medium">Database unreachable</p><p className="text-fg-muted">Check that PostgreSQL 16 is running and DATABASE_URL points to it.</p><CodeBlock>{"pg_isready -d \"$DATABASE_URL\"\npsql \"$DATABASE_URL\" -c 'select 1'"}</CodeBlock></div>
              <div><p className="font-medium">Pending migrations</p><p className="text-fg-muted">Apply forward-only migrations, then re-check.</p><CodeBlock>npm run db:migrate</CodeBlock></div>
              <div><p className="font-medium">Jobs stay queued</p><p className="text-fg-muted">The worker processes Build Intelligence and analyses. Start it in a separate terminal and keep it running; failed jobs can be retried under Settings → Jobs.</p><CodeBlock>npm run worker</CodeBlock></div>
              <div><p className="font-medium">Evidence folder rejected</p><p className="text-fg-muted">Folders must be inside NEXORA_ALLOWED_ROOTS (comma-separated absolute paths) configured on the server. See Settings → Evidence locations.</p></div>
            </CardBody>
          </Card>
        </div>
      )}
    </div>
  );
}
