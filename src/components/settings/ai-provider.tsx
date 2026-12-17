"use client";
import * as React from "react";
import { Activity, CheckCircle2, Cloud, HardDrive, Loader2, ShieldAlert, XCircle } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/estate/page-skeleton";
import { api, useApi } from "@/lib/use-api";
import { cn, fmtDate } from "@/lib/utils";
import { CodeBlock, Feedback, ReadOnlyNotice, useRole } from "./common";

interface Provider { id: "mock" | "anthropic"; label: string; external: boolean; approved: boolean; dataHandling: string[]; description?: string }
interface AiInfo { current: string; fallbackToMock: boolean; providers: Provider[]; env: { NEXORA_AI_PROVIDER: string | null; approvalFlag: boolean; apiKeyConfigured: boolean }; usage: { provider: string; n: number }[] }
interface Health { ok: boolean; provider: string; message: string; checkedAt: string }

export function AiProviderView() {
  const { isAdmin, isAnalyst } = useRole();
  const { data, error, loading, reload, setData } = useApi<AiInfo>("/api/settings/ai");
  const [health, setHealth] = React.useState<Record<string, Health | "pending">>({});
  const [msg, setMsg] = React.useState<{ error?: string; success?: string }>({});
  const [saving, setSaving] = React.useState(false);

  const check = async (provider: string) => {
    setHealth((h) => ({ ...h, [provider]: "pending" }));
    try { const r = await api<Health>("/api/settings/ai", { method: "POST", json: { provider } }); setHealth((h) => ({ ...h, [provider]: r })); }
    catch (e) { setHealth((h) => ({ ...h, [provider]: { ok: false, provider, message: (e as Error).message, checkedAt: new Date().toISOString() } })); }
  };
  const save = async (provider: string, fallbackToMock: boolean) => {
    setSaving(true); setMsg({});
    try { const r = await api<AiInfo>("/api/settings/ai", { method: "PUT", json: { provider, fallbackToMock } }); setData(r); setMsg({ success: "AI settings saved." }); }
    catch (e) { setMsg({ error: (e as Error).message }); }
    finally { setSaving(false); }
  };

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;
  return (
    <div data-testid="settings-ai">
      <PageHeader eyebrow="Settings" title="AI provider" description="Ask STRATUM answers from workspace records through a provider-independent interface. External providers stay disabled until your organisation approves them on the server." />
      {!isAdmin && <ReadOnlyNotice>Only administrators can change the AI provider. {isAnalyst ? "You can run health checks." : ""}</ReadOnlyNotice>}
      <div className="space-y-5">
        <div className="grid gap-4 lg:grid-cols-2">
          {data.providers.map((p) => {
            const h = health[p.id];
            const current = data.current === p.id;
            return (
              <Card key={p.id} className={cn("flex flex-col", current && "ring-1 ring-accent/50")} data-testid={`provider-${p.id}`}>
                <CardHeader title={<span className="flex items-center gap-2">{p.external ? <Cloud className="size-4 text-fg-muted" aria-hidden /> : <HardDrive className="size-4 text-fg-muted" aria-hidden />}{p.label}</span>}
                  description={p.external ? "External API — sends bounded, masked context off this machine" : "Local — no data leaves this machine"}
                  action={<div className="flex gap-1">{current && <Badge tone="accent">Current</Badge>}{p.approved ? <Badge tone="ok"><CheckCircle2 className="size-3" aria-hidden />Approved</Badge> : <Badge tone="high"><ShieldAlert className="size-3" aria-hidden />Not approved</Badge>}</div>} />
                <CardBody className="flex flex-1 flex-col gap-3">
                  <ul className="list-disc space-y-1 pl-4 text-[13px] text-fg-muted">{p.dataHandling.map((d) => <li key={d}>{d}</li>)}</ul>
                  {h && h !== "pending" && (
                    <p role="status" className={cn("flex items-start gap-1.5 rounded-md border px-2.5 py-2 text-xs", h.ok ? "border-ok/30 bg-ok/10 text-ok" : "border-critical/30 bg-critical/10 text-critical")}>
                      {h.ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />}<span>{h.message} <span className="opacity-70">({fmtDate(h.checkedAt, true)})</span></span>
                    </p>
                  )}
                  <div className="mt-auto flex flex-wrap gap-2 pt-1">
                    {isAnalyst && <Button size="sm" variant="secondary" onClick={() => check(p.id)} disabled={h === "pending"} data-testid={`health-${p.id}`}>{h === "pending" ? <Loader2 className="animate-spin" /> : <Activity />}Check health</Button>}
                    {isAdmin && !current && (p.approved
                      ? <Button size="sm" variant="primary" onClick={() => save(p.id, data.fallbackToMock)} disabled={saving} data-testid={`select-${p.id}`}>Use this provider</Button>
                      : <span className="self-center text-xs text-fg-subtle" data-testid={`select-${p.id}-blocked`}>Cannot be selected until approved on the server (see below).</span>)}
                  </div>
                </CardBody>
              </Card>
            );
          })}
        </div>
        <Feedback error={msg.error} success={msg.success} />

        <Card>
          <CardHeader title="Fallback when the provider is unavailable" description="Either show an explicit error to the user, or answer with the approved local mock provider (labelled as such in the answer)." />
          <CardBody>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" className="size-4 accent-[hsl(var(--accent))]" checked={data.fallbackToMock} disabled={!isAdmin || saving} onChange={(e) => save(data.current, e.target.checked)} data-testid="fallback-toggle" />
              Fall back to the local mock provider when the selected provider fails
            </label>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Approval state on this server" description="External providers require all three conditions. These are server environment settings, not workspace settings." />
          <CardBody className="space-y-3">
            <ul className="space-y-1.5 text-[13px]">
              {[
                ["NEXORA_AI_PROVIDER=anthropic", data.env.NEXORA_AI_PROVIDER === "anthropic", data.env.NEXORA_AI_PROVIDER ? `currently "${data.env.NEXORA_AI_PROVIDER}"` : "not set"],
                ["NEXORA_AI_PROVIDER_APPROVED=true", data.env.approvalFlag, data.env.approvalFlag ? "set" : "not set"],
                ["ANTHROPIC_API_KEY configured", data.env.apiKeyConfigured, data.env.apiKeyConfigured ? "present (value never shown)" : "not set"],
              ].map(([k, ok, note]) => (
                <li key={String(k)} className="flex items-center gap-2">{ok ? <CheckCircle2 className="size-4 text-ok" aria-label="Met" /> : <XCircle className="size-4 text-fg-subtle" aria-label="Not met" />}<code className="font-mono text-[12px]">{k}</code><span className="text-fg-subtle">— {String(note)}</span></li>
              ))}
            </ul>
            <CodeBlock label="Server environment for an approved external provider">{"NEXORA_AI_PROVIDER=anthropic\nNEXORA_AI_PROVIDER_APPROVED=true\nANTHROPIC_API_KEY=<from your secrets manager>"}</CodeBlock>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Usage (last 30 days)" />
          <CardBody>
            {data.usage.length === 0 ? <p className="text-[13px] text-fg-muted">No assistant answers in the last 30 days.</p> :
              <ul className="space-y-1 text-[13px]">{data.usage.map((u) => <li key={u.provider ?? "none"} className="flex justify-between"><span>{u.provider ?? "Error (no provider)"}</span><span className="tabular-nums text-fg-muted">{u.n} answers</span></li>)}</ul>}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
