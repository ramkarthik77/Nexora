"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { ArrowRight, Copy, FileCheck2, History, Link2, Lock, MessageSquare, Save, Unlink, Undo2, CheckCircle2, X } from "lucide-react";
import { api, useApi } from "@/lib/use-api";
import { cn, fmtDate, titleCase } from "@/lib/utils";
import { Drawer } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { Badge, SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { Input, Label, Select, Textarea } from "@/components/ui/inputs";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useShellUser } from "@/components/shell/app-shell";
import { EntityChip } from "@/components/estate/entity-meta";
import { ConfidenceMeter } from "@/components/estate/entity-meta";
import { Field, SlaBadge, SourceKindBadge, SourceRefCard, UserStamp, type SourceRef } from "./common";
import { DocumentPicker } from "./pickers";

export interface FindingDetail {
  finding: { id: string; ref: string; title: string; description: string; domain: string; domain_label: string; severity: string; confidence: number; source_kind: string; status: string; owner: string | null;
    remediation: string | null; cve: string | null; sla_due_at: string | null; sla_state: string; first_seen_at: string; last_seen_at: string; accepted_until: string | null; resolution_note: string | null };
  entities: { id: string; type: string; name: string; key: string; verification_status: string }[];
  evidence: SourceRef[];
  events: { id: string; event: string; from_status: string | null; to_status: string | null; note: string | null; evidence: any; created_at: string; user_name: string | null }[];
  duplicates: { id: string; ref: string; title: string; severity: string; status: string }[];
  duplicateOf: { id: string; ref: string; title: string; severity: string; status: string } | null;
  lifecycle: { allowed: string[]; evidenceRequired: boolean; hasRegressionEvidence: boolean; blocked: string[] };
}

const STATUS_FLOW = ["discovered", "reviewed", "confirmed", "remediated", "validated", "closed"];
const NEEDS_NOTE = ["false_positive", "accepted_risk"];
const REOPEN_FROM = ["closed", "false_positive", "accepted_risk"];

export function FindingDrawer({ findingId, onClose, onChanged, findings }: { findingId: string | null; onClose: () => void; onChanged: () => void; findings: { id: string; ref: string; title: string; duplicate_of: string | null }[] }) {
  const { data, error, loading, reload, setData } = useApi<FindingDetail>(findingId ? `/api/findings/${findingId}` : null);
  const user = useShellUser();
  const canEdit = user?.role !== "viewer";
  const d = data && data.finding.id === findingId ? data : null;
  const f = d?.finding;
  const apply = (next: FindingDetail) => { setData(next); onChanged(); };

  return (
    <Drawer open={!!findingId} onOpenChange={(o) => !o && onClose()} width="max-w-2xl"
      title={f ? <span className="flex items-center gap-2"><span className="font-mono text-sm text-fg-muted">{f.ref}</span><span className="truncate">{f.title}</span></span> : loading ? "Loading finding…" : "Finding"}
      description={f ? `${f.domain_label}${f.cve ? ` · ${f.cve}` : ""} · first seen ${fmtDate(f.first_seen_at)}` : undefined}>
      <div data-testid="finding-drawer">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!d && !error && <div className="space-y-3"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-24" /><Skeleton className="h-40" /></div>}
        {d && f && (
          <motion.div key={f.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityBadge severity={f.severity} /><StatusBadge status={f.status} /><SourceKindBadge kind={f.source_kind} />
              <SlaBadge state={f.sla_state} due={f.sla_due_at} /><ConfidenceMeter value={f.confidence} />
            </div>
            {f.source_kind === "ai_suggested" && <p className="rounded-md border border-dashed border-accent/40 bg-accent-soft/50 px-3 py-2 text-xs text-fg-muted">AI-suggested risk: a proposal until a reviewer confirms it with evidence.</p>}
            {d.duplicateOf && (
              <div className="flex items-center gap-2 rounded-md border border-border bg-bg-subtle px-3 py-2 text-sm">
                <Copy className="size-4 text-fg-muted" />Duplicate of <Link className="font-medium text-accent hover:underline" href={`/security/findings?finding=${d.duplicateOf.id}`}>{d.duplicateOf.ref} · {d.duplicateOf.title}</Link>
              </div>
            )}
            <section><p className="whitespace-pre-wrap text-sm text-fg">{f.description}</p></section>

            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Owner"><OwnerEditor key={f.id + (f.owner ?? "")} finding={f} canEdit={canEdit} onSaved={apply} /></Field>
              <Field label="Remediation SLA">{f.sla_due_at ? `${fmtDate(f.sla_due_at)} (${titleCase(f.sla_state)})` : "No SLA set"}</Field>
              {f.accepted_until && <Field label="Risk accepted until">{fmtDate(f.accepted_until)}</Field>}
              {f.resolution_note && <Field label="Justification" className="sm:col-span-2">{f.resolution_note}</Field>}
              <Field label="Remediation recommendation" className="sm:col-span-2">{f.remediation ?? <span className="text-fg-muted">No recommendation recorded.</span>}</Field>
            </dl>

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Affected entities ({d.entities.length})</h3>
              {d.entities.length === 0 ? <p className="text-sm text-fg-muted">No entity is linked to this finding.</p> : (
                <ul className="flex flex-wrap gap-2">
                  {d.entities.map((e) => <li key={e.id}><Link href={`/estate/inventory?entity=${e.id}`} className="inline-flex rounded-md border border-border px-2 py-1 text-sm hover:border-accent/40 hover:bg-bg-subtle"><EntityChip type={e.type} name={e.name} /></Link></li>)}
                </ul>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Source evidence ({d.evidence.length})</h3>
              {d.evidence.length === 0 ? <p className="text-sm text-fg-muted">No source claim is attached. Treat this finding as unverified until evidence is linked.</p> : (
                <div className="space-y-2">{d.evidence.map((r) => <SourceRefCard key={r.claimId} r={r} />)}</div>
              )}
            </section>

            <Lifecycle d={d} canEdit={canEdit} onChanged={apply} />
            <Duplicates d={d} canEdit={canEdit} onChanged={apply} findings={findings} />
            {canEdit && <EvidenceForm findingId={f.id} gated={d.lifecycle.evidenceRequired} onSaved={apply} />}
            <Timeline events={d.events} />
          </motion.div>
        )}
      </div>
    </Drawer>
  );
}

function OwnerEditor({ finding, canEdit, onSaved }: { finding: FindingDetail["finding"]; canEdit: boolean; onSaved: (d: FindingDetail) => void }) {
  const [value, setValue] = React.useState(finding.owner ?? "");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  if (!canEdit) return <>{finding.owner ?? <Badge tone="medium">Unassigned</Badge>}</>;
  const dirty = value.trim() !== (finding.owner ?? "");
  return (
    <form className="flex items-center gap-1.5" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr(null);
      try { onSaved(await api<FindingDetail>(`/api/findings/${finding.id}`, { method: "PATCH", json: { owner: value.trim() || null } })); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
    }}>
      <Input aria-label="Finding owner" data-testid="finding-owner" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Team or person" className="h-7" />
      {dirty && <Button size="sm" type="submit" disabled={busy} aria-label="Save owner"><Save />Save</Button>}
      {err && <span role="alert" className="text-xs text-critical">{err}</span>}
    </form>
  );
}

function Lifecycle({ d, canEdit, onChanged }: { d: FindingDetail; canEdit: boolean; onChanged: (d: FindingDetail) => void }) {
  const f = d.finding;
  const [target, setTarget] = React.useState<string | null>(null);
  const [note, setNote] = React.useState("");
  const [until, setUntil] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => { setTarget(null); setErr(null); setNote(""); setUntil(""); }, [f.id, f.status]);
  const idx = STATUS_FLOW.indexOf(f.status);
  const submit = async () => {
    if (!target) return;
    setBusy(true); setErr(null);
    try { onChanged(await api<FindingDetail>(`/api/findings/${f.id}/transition`, { method: "POST", json: { to: target, note: note || null, acceptedUntil: until || null } })); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <section data-testid="finding-lifecycle">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Lifecycle</h3>
      <ol className="mb-3 flex flex-wrap items-center gap-1 text-[11px]" aria-label="Workflow">
        {STATUS_FLOW.map((s, i) => (
          <li key={s} className="flex items-center gap-1">
            <span aria-current={s === f.status ? "step" : undefined} className={cn("rounded-full border px-2 py-0.5", s === f.status ? "border-accent bg-accent-soft font-semibold text-accent" : idx > i && idx >= 0 ? "border-ok/30 text-ok" : "border-border text-fg-subtle")}>{titleCase(s)}</span>
            {i < STATUS_FLOW.length - 1 && <ArrowRight className="size-3 text-fg-subtle" aria-hidden />}
          </li>
        ))}
        {idx < 0 && <li className="ml-2"><StatusBadge status={f.status} /></li>}
      </ol>
      {d.lifecycle.evidenceRequired && (
        <p className={cn("mb-3 flex items-start gap-2 rounded-md border px-3 py-2 text-xs", d.lifecycle.hasRegressionEvidence ? "border-ok/30 bg-ok/5 text-fg-muted" : "border-high/30 bg-high/5 text-fg-muted")}>
          {d.lifecycle.hasRegressionEvidence ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-ok" /> : <Lock className="mt-0.5 size-3.5 shrink-0 text-high" />}
          {d.lifecycle.hasRegressionEvidence ? "Regression/remediation evidence is attached; validation and closure are permitted." : `${titleCase(f.severity)} findings need regression or remediation evidence before validation or closure. Attach evidence below.`}
        </p>
      )}
      {canEdit ? (
        <>
          <div className="flex flex-wrap gap-2">
            {d.lifecycle.allowed.length === 0 && <p className="text-sm text-fg-muted">No further transitions.</p>}
            {d.lifecycle.allowed.map((s) => {
              const blocked = d.lifecycle.blocked.includes(s);
              const reopen = REOPEN_FROM.includes(f.status);
              return (
                <Button key={s} size="sm" variant={target === s ? "primary" : "secondary"} data-testid={`transition-${s}`} aria-pressed={target === s}
                  title={blocked ? "Attach regression or remediation evidence first" : undefined} onClick={() => setTarget(target === s ? null : s)}>
                  {blocked ? <Lock /> : reopen ? <Undo2 /> : null}{reopen ? `Reopen as ${titleCase(s)}` : `Move to ${titleCase(s)}`}
                </Button>
              );
            })}
          </div>
          {target && (
            <div className="mt-3 space-y-3 rounded-lg border border-border bg-bg-subtle/50 p-3">
              <div>
                <Label htmlFor="transition-note">{NEEDS_NOTE.includes(target) ? "Justification (required)" : "Note (optional)"}</Label>
                <Textarea id="transition-note" data-testid="transition-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={target === "false_positive" ? "Why is this not a real issue?" : target === "accepted_risk" ? "Why is the risk acceptable, and what compensating controls exist?" : "Context for this change"} />
              </div>
              {target === "accepted_risk" && (
                <div><Label htmlFor="accepted-until">Review / expiry date (required)</Label><Input id="accepted-until" data-testid="accepted-until" type="date" value={until} min={new Date(Date.now() + 86400_000).toISOString().slice(0, 10)} onChange={(e) => setUntil(e.target.value)} className="max-w-48" /></div>
              )}
              {d.lifecycle.blocked.includes(target) && <p className="text-xs text-high">This transition will be rejected until regression or remediation evidence is attached.</p>}
              {err && <p role="alert" data-testid="transition-error" className="text-sm text-critical">{err}</p>}
              <div className="flex gap-2">
                <Button size="sm" variant="primary" disabled={busy} onClick={submit} data-testid="transition-confirm">Confirm {titleCase(target)}</Button>
                <Button size="sm" variant="ghost" onClick={() => setTarget(null)}>Cancel</Button>
              </div>
            </div>
          )}
        </>
      ) : <p className="text-sm text-fg-muted">You have read-only access to this finding.</p>}
    </section>
  );
}

function Duplicates({ d, canEdit, onChanged, findings }: { d: FindingDetail; canEdit: boolean; onChanged: (d: FindingDetail) => void; findings: { id: string; ref: string; title: string; duplicate_of: string | null }[] }) {
  const [sel, setSel] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const candidates = findings.filter((x) => x.id !== d.finding.id && !x.duplicate_of);
  const call = async (duplicateOf: string | null) => {
    setBusy(true); setErr(null);
    try { onChanged(await api<FindingDetail>(`/api/findings/${d.finding.id}/duplicate`, { method: "POST", json: { duplicateOf } })); setSel(""); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Duplicate correlation</h3>
      {d.duplicates.length > 0 && (
        <ul className="mb-2 space-y-1">
          {d.duplicates.map((x) => <li key={x.id} className="flex items-center gap-2 text-sm"><Copy className="size-3.5 text-fg-muted" /><Link className="text-accent hover:underline" href={`/security/findings?finding=${x.id}`}>{x.ref} · {x.title}</Link><StatusBadge status={x.status} /></li>)}
        </ul>
      )}
      {d.duplicateOf ? (
        canEdit && <Button size="sm" disabled={busy} onClick={() => call(null)} data-testid="unlink-duplicate"><Unlink />Unlink from {d.duplicateOf.ref}</Button>
      ) : canEdit && d.duplicates.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Mark as duplicate of" value={sel} onChange={(e) => setSel(e.target.value)} className="max-w-full flex-1 sm:max-w-sm" data-testid="duplicate-select">
            <option value="">Mark as duplicate of…</option>
            {candidates.map((c) => <option key={c.id} value={c.id}>{c.ref} · {c.title.slice(0, 70)}</option>)}
          </Select>
          <Button size="sm" disabled={!sel || busy} onClick={() => call(sel)} data-testid="link-duplicate"><Link2 />Link</Button>
        </div>
      ) : d.duplicates.length === 0 ? <p className="text-sm text-fg-muted">Not linked to other findings.</p> : null}
      {err && <p role="alert" className="mt-1 text-sm text-critical">{err}</p>}
    </section>
  );
}

function EvidenceForm({ findingId, gated, onSaved }: { findingId: string; gated: boolean; onSaved: (d: FindingDetail) => void }) {
  const [kind, setKind] = React.useState<"regression_evidence" | "comment">(gated ? "regression_evidence" : "comment");
  const [desc, setDesc] = React.useState("");
  const [ref, setRef] = React.useState("");
  const [doc, setDoc] = React.useState<{ id: string; title: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  return (
    <section data-testid="finding-evidence-form">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Add evidence or comment</h3>
      <form className="space-y-3 rounded-lg border border-border p-3" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(null);
        try {
          onSaved(await api<FindingDetail>(`/api/findings/${findingId}/events`, { method: "POST", json: { kind, description: desc, reference: kind === "regression_evidence" ? (doc?.id ?? ref) : null } }));
          setDesc(""); setRef(""); setDoc(null);
        } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
      }}>
        <div className="inline-flex rounded-md border border-border p-0.5 text-xs" role="radiogroup" aria-label="Entry type">
          {([["regression_evidence", "Regression / remediation evidence", FileCheck2], ["comment", "Comment", MessageSquare]] as const).map(([k, l, I]) => (
            <button type="button" role="radio" aria-checked={kind === k} key={k} onClick={() => setKind(k)} className={cn("inline-flex items-center gap-1 rounded px-2 py-1 cursor-pointer", kind === k ? "bg-bg-subtle text-fg" : "text-fg-muted")}><I className="size-3.5" />{l}</button>
          ))}
        </div>
        <div><Label htmlFor="ev-desc">{kind === "comment" ? "Comment" : "What was verified?"}</Label><Textarea id="ev-desc" data-testid="evidence-description" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={kind === "comment" ? "Add context for reviewers" : "e.g. Re-scan after patch shows the CVE is no longer present"} /></div>
        {kind === "regression_evidence" && (
          <div className="space-y-2">
            <Label>Reference</Label>
            {doc ? (
              <div className="flex items-center gap-2 rounded-md border border-border bg-bg-subtle px-2 py-1.5 text-sm"><FileCheck2 className="size-4 text-ok" /><span className="flex-1 truncate">{doc.title}</span><button type="button" aria-label="Remove document" onClick={() => setDoc(null)} className="rounded p-0.5 hover:bg-panel cursor-pointer"><X className="size-3.5" /></button></div>
            ) : (
              <>
                <DocumentPicker onPick={setDoc} />
                <Input aria-label="Reference URL or change identifier" data-testid="evidence-reference" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="…or a URL / change or test-run ID (e.g. CHG-1042)" />
              </>
            )}
          </div>
        )}
        {err && <p role="alert" className="text-sm text-critical">{err}</p>}
        <Button size="sm" variant="primary" type="submit" disabled={busy || !desc.trim()} data-testid="evidence-submit">{kind === "comment" ? "Add comment" : "Attach evidence"}</Button>
      </form>
    </section>
  );
}

const EVENT_LABEL: Record<string, string> = {
  created: "Created", status_change: "Status changed", reopened: "Reopened", regression_evidence: "Regression evidence attached", comment: "Comment",
  duplicate_linked: "Duplicate linked", duplicate_unlinked: "Duplicate unlinked", updated: "Updated",
};

function Timeline({ events }: { events: FindingDetail["events"] }) {
  return (
    <section data-testid="finding-history">
      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle"><History className="size-3.5" />Verification history ({events.length})</h3>
      {events.length === 0 ? <p className="text-sm text-fg-muted">No lifecycle events yet.</p> : (
        <ol className="relative space-y-3 border-l border-border pl-4">
          {events.map((e) => (
            <li key={e.id} className="relative">
              <span className={cn("absolute -left-[21px] top-1 size-2.5 rounded-full border-2 border-panel", e.event === "regression_evidence" ? "bg-ok" : e.event === "reopened" ? "bg-high" : "bg-accent")} aria-hidden />
              <p className="text-sm font-medium">{EVENT_LABEL[e.event] ?? titleCase(e.event)}{e.from_status && e.to_status && <span className="font-normal text-fg-muted"> · {titleCase(e.from_status)} → {titleCase(e.to_status)}</span>}</p>
              {e.note && <p className="mt-0.5 whitespace-pre-wrap text-sm text-fg-muted">{e.note}</p>}
              {e.evidence?.documentId && <Link href={`/estate/evidence?document=${e.evidence.documentId}`} className="mt-0.5 inline-flex items-center gap-1 text-xs text-accent hover:underline"><FileCheck2 className="size-3" />{e.evidence.documentName ?? "Evidence document"}</Link>}
              {e.evidence?.url && <a href={e.evidence.url} target="_blank" rel="noreferrer noopener" className="mt-0.5 block truncate text-xs text-accent hover:underline">{e.evidence.url}</a>}
              {e.evidence?.reference && !e.evidence.documentId && !e.evidence.url && <p className="mt-0.5 font-mono text-xs text-fg-muted">Ref: {e.evidence.reference}</p>}
              {e.evidence?.acceptedUntil && <p className="mt-0.5 text-xs text-fg-muted">Review by {fmtDate(e.evidence.acceptedUntil)}</p>}
              {e.evidence?.primaryRef && <p className="mt-0.5 text-xs text-fg-muted">Duplicate of {e.evidence.primaryRef}</p>}
              {e.evidence?.duplicateRef && <p className="mt-0.5 text-xs text-fg-muted">{e.evidence.duplicateRef} {e.event === "duplicate_linked" ? "linked as a duplicate of this finding" : "unlinked"}</p>}
              <UserStamp name={e.user_name} at={e.created_at} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
