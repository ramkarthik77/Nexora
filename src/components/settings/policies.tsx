"use client";
import * as React from "react";
import { History, Loader2, Plus, Scale } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, SeverityBadge } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/drawer";
import { Input, Label, Select, Textarea } from "@/components/ui/inputs";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/estate/page-skeleton";
import { api, ApiError, useApi } from "@/lib/use-api";
import { fmtDate, titleCase } from "@/lib/utils";
import { Feedback, ReadOnlyNotice, useRole } from "./common";

interface Policy { id: string; key: string; version: number; contract: string; name: string; expected: Record<string, unknown>; severity: string; active: boolean; created_at: string; created_by: string | null; violations: number; compliant: number; unknown: number }
const SEVERITIES = ["critical", "high", "medium", "low", "info"];
const OPERATORS = "bucket_not_in, bucket_in, mode_in, covered, lifecycle_in, mfa, owner_present, max_age_days";

interface Draft { key: string; name: string; contract: string; severity: string; expected: string; activate: boolean; isNew: boolean }

export function PoliciesView() {
  const { isAdmin } = useRole();
  const { data, error, loading, reload } = useApi<{ policies: Policy[]; contracts: string[] }>("/api/policies");
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<{ error?: string; success?: string }>({});
  const [formError, setFormError] = React.useState<string | null>(null);

  const groups = React.useMemo(() => {
    const m = new Map<string, Policy[]>();
    for (const p of data?.policies ?? []) m.set(p.key, [...(m.get(p.key) ?? []), p]);
    return [...m.entries()];
  }, [data]);

  const toggle = async (p: Policy) => {
    setBusy(p.id); setMsg({});
    try { await api(`/api/policies/${p.id}`, { method: "PATCH", json: { active: !p.active } }); setMsg({ success: `${p.key} v${p.version} ${p.active ? "deactivated" : "activated"}.` }); reload(); }
    catch (e) { setMsg({ error: (e as Error).message }); }
    finally { setBusy(null); }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setFormError(null);
    let expected: unknown;
    try { expected = JSON.parse(draft.expected); } catch (err) { setFormError(`Expected conditions are not valid JSON: ${(err as Error).message}`); return; }
    if (!expected || typeof expected !== "object" || Array.isArray(expected)) { setFormError("Expected conditions must be a JSON object."); return; }
    setBusy("form");
    try {
      const r = await api<{ key: string; version: number }>("/api/policies", { method: "POST", json: { key: draft.key.trim(), name: draft.name.trim(), contract: draft.contract, severity: draft.severity, expected, activate: draft.activate } });
      setDraft(null); setMsg({ success: `Created ${r.key} v${r.version}${draft.activate ? " and activated it" : ""}. Earlier versions are unchanged.` }); reload();
    } catch (err) {
      const details = (err as ApiError).details;
      setFormError(Array.isArray(details) && details.length ? details.map((d) => (typeof d === "string" ? d : JSON.stringify(d))).join("; ") : (err as Error).message);
    } finally { setBusy(null); }
  };

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <PageSkeleton />;

  return (
    <div data-testid="settings-policies">
      <PageHeader eyebrow="Settings" title="Policies" description="Versioned control policies evaluated against normalized security contracts. Editing creates a new version — history is never changed in place. One version per policy is active."
        actions={isAdmin && <Button size="sm" variant="primary" data-testid="new-policy" onClick={() => { setFormError(null); setDraft({ key: "", name: "", contract: data?.contracts[0] ?? "certificates", severity: "medium", expected: "{\n  \"owner_present\": true\n}", activate: true, isNew: true }); }}><Plus />New policy</Button>} />
      {!isAdmin && <ReadOnlyNotice>Only administrators can create policy versions or change which version is active.</ReadOnlyNotice>}
      <Feedback error={msg.error} success={msg.success} />
      {groups.length === 0 ? (
        <EmptyState icon={Scale} title="No policies" description="Policies are seeded with the workspace or created here. Each one evaluates a security contract (certificates, edge, WAF, monitoring, access, evidence)." />
      ) : (
        <div className="mt-3 space-y-4">
          {groups.map(([key, versions]) => {
            const latest = versions[0];
            const active = versions.find((v) => v.active);
            return (
              <Card key={key} className="overflow-hidden" data-testid={`policy-${key}`}>
                <div className="flex flex-wrap items-start gap-3 border-b border-border px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold">{(active ?? latest).name}<span className="font-mono text-xs font-normal text-fg-subtle">{key}</span></h2>
                    <p className="mt-0.5 text-xs text-fg-muted">Contract: {titleCase(latest.contract)} · {versions.length} version{versions.length === 1 ? "" : "s"} · {active ? `v${active.version} active` : "no active version"}</p>
                  </div>
                  {isAdmin && <Button size="sm" variant="secondary" onClick={() => { setFormError(null); setDraft({ key, name: latest.name, contract: latest.contract, severity: latest.severity, expected: JSON.stringify(latest.expected, null, 2), activate: true, isNew: false }); }} data-testid={`new-version-${key}`}><History />New version</Button>}
                </div>
                <ul className="divide-y divide-border">
                  {versions.map((v) => (
                    <li key={v.id} className="grid gap-2 px-4 py-2.5 text-[13px] md:grid-cols-[4rem_1fr_auto] md:items-center">
                      <div className="flex items-center gap-2"><span className="font-medium">v{v.version}</span>{v.active && <Badge tone="ok">Active</Badge>}</div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2"><SeverityBadge severity={v.severity} /><code className="truncate rounded bg-bg-subtle px-1.5 py-0.5 font-mono text-[11.5px]">{JSON.stringify(v.expected)}</code></div>
                        <p className="text-[11.5px] text-fg-subtle">Created {fmtDate(v.created_at, true)}{v.created_by ? ` by ${v.created_by}` : ""} · {v.compliant} compliant · {v.violations} violations · {v.unknown} unknown</p>
                      </div>
                      {isAdmin && <Button size="sm" variant={v.active ? "ghost" : "secondary"} disabled={busy === v.id} onClick={() => toggle(v)}>{busy === v.id && <Loader2 className="animate-spin" />}{v.active ? "Deactivate" : "Activate"}</Button>}
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}

      <Drawer open={!!draft} onOpenChange={(o) => !o && setDraft(null)} title={draft?.isNew ? "New policy" : `New version of ${draft?.key}`}
        description={draft?.isNew ? "Creates version 1 of a new policy." : "Creates the next version. The current versions stay unchanged in history."}>
        {draft && (
          <form onSubmit={submit} className="space-y-4" data-testid="policy-form">
            <div><Label htmlFor="pol-key">Key</Label><Input id="pol-key" value={draft.key} disabled={!draft.isNew} required onChange={(e) => setDraft({ ...draft, key: e.target.value })} placeholder="cert-not-expired" className="font-mono" /></div>
            <div><Label htmlFor="pol-name">Name</Label><Input id="pol-name" value={draft.name} required minLength={3} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="pol-contract">Contract</Label><Select id="pol-contract" className="w-full" value={draft.contract} disabled={!draft.isNew} onChange={(e) => setDraft({ ...draft, contract: e.target.value })}>{data?.contracts.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</Select></div>
              <div><Label htmlFor="pol-sev">Severity</Label><Select id="pol-sev" className="w-full" value={draft.severity} onChange={(e) => setDraft({ ...draft, severity: e.target.value })}>{SEVERITIES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></div>
            </div>
            <div>
              <Label htmlFor="pol-expected">Expected conditions (JSON)</Label>
              <Textarea id="pol-expected" rows={8} value={draft.expected} onChange={(e) => setDraft({ ...draft, expected: e.target.value })} className="font-mono text-[12px]" aria-describedby="pol-expected-help" spellCheck={false} />
              <p id="pol-expected-help" className="mt-1 text-[11px] text-fg-subtle">Supported operators: {OPERATORS}. Validated on the server; unknown operators are rejected.</p>
            </div>
            <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className="size-4 accent-[hsl(var(--accent))]" checked={draft.activate} onChange={(e) => setDraft({ ...draft, activate: e.target.checked })} />Activate this version (deactivates other versions of this policy)</label>
            <Feedback error={formError} />
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)}>Cancel</Button><Button type="submit" variant="primary" size="sm" disabled={busy === "form"}>{busy === "form" && <Loader2 className="animate-spin" />}Create version</Button></div>
          </form>
        )}
      </Drawer>
    </div>
  );
}
