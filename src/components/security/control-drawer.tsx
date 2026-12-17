"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { Bot, Check, ChevronRight, FileText, Gavel, History, Lightbulb, Plus, Share2, User, Wand2, X, Boxes } from "lucide-react";
import { api, useApi } from "@/lib/use-api";
import { CONTROL_OUTCOMES, OUTCOME_LABELS } from "@/lib/domain";
import { cn, titleCase } from "@/lib/utils";
import { Drawer } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Label, Select, Textarea } from "@/components/ui/inputs";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useShellUser } from "@/components/shell/app-shell";
import { EntityChip } from "@/components/estate/entity-meta";
import { OutcomeBadge, SourceRefCard, UserStamp, type SourceRef } from "./common";
import { SearchPicker } from "./pickers";

interface ControlDetail {
  control: { id: string; original_id: string; title: string; description: string | null; applicability: any; evidence_hints: string[]; framework_name: string; version_no: number; version_status: string; source_locator: any };
  path: { original_id: string; title: string }[];
  shared: boolean;
  mappings: { id: string; origin: string; status: string; rationale: string | null; created_at: string; decided_at: string | null; decided_by_name: string | null; entity_id: string | null; entity_name: string | null; entity_type: string | null; document_id: string | null; document_name: string | null; source: SourceRef | null }[];
  result: { id: string; assessment_id: string; assessment_name: string; outcome: string; suggested_outcome: string | null; suggestion_rationale: string | null; rationale: string | null; decided_at: string | null; decided_by_name: string | null; reflected_from: string | null; reflected_from_assessment: string | null } | null;
  results: { id: string; assessment_id: string; assessment_name: string; outcome: string; decided_at: string | null }[];
  history: { id: string; outcome: string; rationale: string | null; note: string | null; created_at: string; decided_by_name: string | null }[];
  reflected?: number;
}

const REQUIRES_RATIONALE = ["pass", "fail", "partial", "not_applicable"];
const ORIGIN: Record<string, { label: string; icon: any; cls: string }> = {
  rule: { label: "Rule-proposed", icon: Wand2, cls: "text-low" },
  ai_suggested: { label: "AI-suggested", icon: Bot, cls: "text-accent" },
  human: { label: "Added by reviewer", icon: User, cls: "text-ok" },
};

export function ControlDrawer({ controlId, assessmentId, onClose, onChanged }: { controlId: string | null; assessmentId: string | null; onClose: () => void; onChanged: () => void }) {
  const url = controlId ? `/api/controls/${controlId}${assessmentId ? `?assessment=${assessmentId}` : ""}` : null;
  const { data, error, loading, reload, setData } = useApi<ControlDetail>(url);
  const user = useShellUser();
  const canEdit = user?.role !== "viewer";
  const d = data && data.control.id === controlId ? data : null;
  const c = d?.control;
  const apply = (next: ControlDetail) => { setData(next); onChanged(); };
  const appl = c?.applicability ?? {};

  return (
    <Drawer open={!!controlId} onOpenChange={(o) => !o && onClose()} width="max-w-2xl"
      title={c ? <span className="flex items-center gap-2"><span className="font-mono text-sm text-fg-muted">{c.original_id}</span><span className="truncate">{c.title}</span></span> : loading ? "Loading control…" : "Control"}
      description={c ? `${c.framework_name} · version ${c.version_no}${c.version_status !== "active" ? ` (${c.version_status})` : ""}` : undefined}>
      <div data-testid="control-drawer">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!d && !error && <div className="space-y-3"><Skeleton className="h-5 w-1/2" /><Skeleton className="h-20" /><Skeleton className="h-40" /></div>}
        {d && c && (
          <motion.div key={c.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="space-y-6">
            <nav aria-label="Section path" className="flex flex-wrap items-center gap-1 text-xs text-fg-muted">
              {d.path.map((p, i) => <React.Fragment key={p.original_id}>{i > 0 && <ChevronRight className="size-3" aria-hidden />}<span><span className="font-mono">{p.original_id}</span> {p.title}</span></React.Fragment>)}
            </nav>
            <section>
              <p className="whitespace-pre-wrap text-sm">{c.description ?? <span className="text-fg-muted">No description in the source framework.</span>}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {d.shared && <Badge tone="accent"><Share2 className="size-3" />Shared control · assessed once</Badge>}
                {(appl.platforms ?? []).map((p: string) => <Badge key={p}>Platform: {p}</Badge>)}
                {(appl.environments ?? []).map((p: string) => <Badge key={p}>Env: {p}</Badge>)}
                {(appl.entity_types ?? []).map((p: string) => <Badge key={p}>Applies to: {titleCase(p)}</Badge>)}
                {appl.ownership && <Badge>Owner: {String(appl.ownership)}</Badge>}
                {!d.shared && !(appl.platforms?.length || appl.environments?.length || appl.entity_types?.length) && <span className="text-xs text-fg-subtle">Applies to all scopes.</span>}
              </div>
              {c.evidence_hints?.length > 0 && <p className="mt-2 text-xs text-fg-muted">Expected evidence: {c.evidence_hints.join(", ")}</p>}
            </section>

            <Mappings d={d} canEdit={canEdit} assessmentId={assessmentId} onChanged={apply} />

            {d.result ? (
              <>
                <section data-testid="control-suggestion" className="rounded-lg border border-dashed border-border-strong bg-bg-subtle/50 p-3">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle"><Lightbulb className="size-3.5" />Engine suggestion · not a decision</h3>
                  {d.result.suggested_outcome ? (
                    <>
                      <div className="mt-2"><OutcomeBadge outcome={d.result.suggested_outcome} suggested /></div>
                      <p className="mt-1.5 text-sm text-fg-muted">{d.result.suggestion_rationale}</p>
                    </>
                  ) : <p className="mt-1 text-sm text-fg-muted">No suggestion available.</p>}
                  <p className="mt-2 text-[11px] text-fg-subtle">Suggestions never set the outcome. Only a reviewer’s decision below is final.</p>
                </section>
                <Decision d={d} canEdit={canEdit} onChanged={apply} />
                <section>
                  <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle"><History className="size-3.5" />Decision history · {d.result.assessment_name}</h3>
                  {d.history.length === 0 ? <p className="text-sm text-fg-muted">No decisions yet.</p> : (
                    <ol className="relative space-y-3 border-l border-border pl-4" data-testid="control-history">
                      {d.history.map((h) => (
                        <li key={h.id} className="relative">
                          <span className="absolute -left-[21px] top-1 size-2.5 rounded-full border-2 border-panel bg-accent" aria-hidden />
                          <OutcomeBadge outcome={h.outcome} />
                          {h.rationale && <p className="mt-1 whitespace-pre-wrap text-sm text-fg-muted">{h.rationale}</p>}
                          {h.note && <p className="mt-0.5 text-xs italic text-fg-subtle">{h.note}</p>}
                          <UserStamp name={h.decided_by_name} at={h.created_at} />
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              </>
            ) : (
              <p className="rounded-lg border border-border bg-bg-subtle/50 p-3 text-sm text-fg-muted">Open this control from an assessment to record a decision. It is not yet part of any assessment.</p>
            )}

            {d.results.length > 1 && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Across assessments</h3>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {d.results.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                      <Link className="truncate text-accent hover:underline" href={`/security/assessments?assessment=${r.assessment_id}&control=${c.id}`}>{r.assessment_name}</Link>
                      <OutcomeBadge outcome={r.outcome} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </motion.div>
        )}
      </div>
    </Drawer>
  );
}

function Mappings({ d, canEdit, assessmentId, onChanged }: { d: ControlDetail; canEdit: boolean; assessmentId: string | null; onChanged: (d: ControlDetail) => void }) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [pick, setPick] = React.useState<{ id: string; title: string; kind: string; subtitle: string } | null>(null);
  const [rationale, setRationale] = React.useState("");
  const decide = async (id: string, status: "approved" | "rejected") => {
    setBusy(id); setErr(null);
    try { onChanged(await api<ControlDetail>(`/api/controls/${d.control.id}/mappings/${id}`, { method: "PATCH", json: { status, assessmentId } })); } catch (x: any) { setErr(x.message); } finally { setBusy(null); }
  };
  const add = async () => {
    if (!pick) return;
    setBusy("add"); setErr(null);
    try {
      onChanged(await api<ControlDetail>(`/api/controls/${d.control.id}/mappings`, { method: "POST", json: { entityId: pick.kind === "entity" ? pick.id : null, documentId: pick.kind === "document" ? pick.id : null, rationale, assessmentId } }));
      setAdding(false); setPick(null); setRationale("");
    } catch (x: any) { setErr(x.message); } finally { setBusy(null); }
  };
  const approved = d.mappings.filter((m) => m.status === "approved").length;
  return (
    <section data-testid="control-mappings">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Evidence mappings · {approved} approved / {d.mappings.length}</h3>
        {canEdit && !adding && <Button size="sm" variant="ghost" onClick={() => setAdding(true)} data-testid="add-mapping"><Plus />Add evidence</Button>}
      </div>
      {d.mappings.length === 0 && !adding && <p className="rounded-lg border border-dashed border-border p-3 text-sm text-fg-muted">No evidence is mapped. Without approved evidence this control cannot pass.</p>}
      <ul className="space-y-2">
        {d.mappings.map((m) => {
          const o = ORIGIN[m.origin] ?? ORIGIN.rule;
          const I = o.icon;
          return (
            <li key={m.id} className={cn("rounded-lg border p-3", m.status === "rejected" ? "border-border opacity-60" : "border-border")} data-testid="mapping" data-status={m.status}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                  <span className={cn("inline-flex items-center gap-1 text-xs", o.cls)}><I className="size-3.5" aria-hidden />{o.label}</span>
                  {m.entity_id && <Link href={`/estate/inventory?entity=${m.entity_id}`} className="hover:underline"><EntityChip type={m.entity_type ?? "control"} name={m.entity_name ?? "Entity"} /></Link>}
                  {m.document_id && <Link href={`/estate/evidence?document=${m.document_id}`} className="inline-flex items-center gap-1 text-accent hover:underline"><FileText className="size-3.5" />{m.document_name}</Link>}
                </div>
                <StatusBadge status={m.status} />
              </div>
              {m.rationale && <p className="mt-1.5 text-xs text-fg-muted">{m.rationale}</p>}
              {m.source && <SourceRefCard r={m.source} className="mt-2 bg-bg-subtle/40" />}
              {m.decided_at && <p className="mt-1"><UserStamp name={m.decided_by_name} at={m.decided_at} /></p>}
              {canEdit && m.status !== "approved" && m.status !== "rejected" && (
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="primary" disabled={busy === m.id} onClick={() => decide(m.id, "approved")} data-testid="approve-mapping"><Check />Approve</Button>
                  <Button size="sm" disabled={busy === m.id} onClick={() => decide(m.id, "rejected")} data-testid="reject-mapping"><X />Reject</Button>
                </div>
              )}
              {canEdit && (m.status === "approved" || m.status === "rejected") && (
                <Button size="sm" variant="link" className="mt-1 h-auto text-xs" disabled={busy === m.id} onClick={() => decide(m.id, m.status === "approved" ? "rejected" : "approved")}>{m.status === "approved" ? "Revoke approval" : "Approve instead"}</Button>
              )}
            </li>
          );
        })}
      </ul>
      {adding && (
        <div className="mt-2 space-y-2 rounded-lg border border-border bg-bg-subtle/50 p-3">
          {pick ? (
            <div className="flex items-center gap-2 rounded-md border border-border bg-panel px-2 py-1.5 text-sm">
              {pick.kind === "document" ? <FileText className="size-4 text-fg-muted" /> : <Boxes className="size-4 text-fg-muted" />}<span className="flex-1 truncate">{pick.title}</span><span className="text-xs text-fg-subtle">{pick.subtitle}</span>
              <button aria-label="Clear selection" onClick={() => setPick(null)} className="rounded p-0.5 hover:bg-bg-subtle cursor-pointer"><X className="size-3.5" /></button>
            </div>
          ) : <SearchPicker kinds={["entity", "document"]} onPick={(h) => setPick(h)} label="Find evidence" placeholder="Search entities or documents…" testId="mapping-picker" />}
          <div><Label htmlFor="map-rationale">Why does this evidence support the control?</Label><Textarea id="map-rationale" rows={2} value={rationale} onChange={(e) => setRationale(e.target.value)} data-testid="mapping-rationale" /></div>
          <div className="flex gap-2"><Button size="sm" variant="primary" disabled={!pick || busy === "add"} onClick={add} data-testid="save-mapping">Add approved mapping</Button><Button size="sm" variant="ghost" onClick={() => { setAdding(false); setPick(null); }}>Cancel</Button></div>
        </div>
      )}
      {err && <p role="alert" className="mt-2 text-sm text-critical">{err}</p>}
    </section>
  );
}

function Decision({ d, canEdit, onChanged }: { d: ControlDetail; canEdit: boolean; onChanged: (d: ControlDetail) => void }) {
  const r = d.result!;
  const [outcome, setOutcome] = React.useState(r.outcome);
  const [rationale, setRationale] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<string | null>(null);
  React.useEffect(() => { setOutcome(r.outcome); setRationale(""); setErr(null); }, [r.id, r.outcome]);
  const approved = d.mappings.filter((m) => m.status === "approved").length;
  const needs = REQUIRES_RATIONALE.includes(outcome);
  return (
    <section data-testid="control-decision">
      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle"><Gavel className="size-3.5" />Human decision</h3>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-fg-muted">Current outcome:</span><OutcomeBadge outcome={r.outcome} />
        {r.decided_at && <UserStamp name={r.decided_by_name} at={r.decided_at} />}
      </div>
      {r.reflected_from && <p className="mb-3 rounded-md bg-accent-soft/60 px-3 py-2 text-xs text-fg-muted"><Share2 className="mr-1 inline size-3" />Reflected from the shared control decision{r.reflected_from_assessment ? ` in “${r.reflected_from_assessment}”` : ""}.</p>}
      {r.rationale && <p className="mb-3 whitespace-pre-wrap text-sm text-fg-muted">“{r.rationale}”</p>}
      {canEdit ? (
        <form className="space-y-3 rounded-lg border border-border p-3" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setErr(null); setMsg(null);
          try {
            const next = await api<ControlDetail>(`/api/assessments/${r.assessment_id}/results/${d.control.id}`, { method: "POST", json: { outcome, rationale: rationale || null } });
            onChanged(next); setRationale("");
            setMsg(next.reflected ? `Decision recorded and reflected in ${next.reflected} other assessment(s).` : "Decision recorded.");
          } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
        }}>
          <div>
            <Label htmlFor="outcome">Outcome</Label>
            <Select id="outcome" data-testid="outcome-select" value={outcome} onChange={(e) => setOutcome(e.target.value)} className="w-full sm:w-64">
              {CONTROL_OUTCOMES.map((o) => <option key={o} value={o}>{OUTCOME_LABELS[o]}</option>)}
            </Select>
            {outcome === "pass" && approved === 0 && <p className="mt-1 text-xs text-high">Pass requires at least one approved evidence mapping. Approve or add evidence first.</p>}
          </div>
          <div>
            <Label htmlFor="rationale">Rationale {needs ? "(required)" : "(optional)"}</Label>
            <Textarea id="rationale" data-testid="outcome-rationale" rows={3} value={rationale} onChange={(e) => setRationale(e.target.value)} placeholder="Which evidence supports this verdict? What is missing?" />
          </div>
          {err && <p role="alert" data-testid="decision-error" className="text-sm text-critical">{err}</p>}
          {msg && <p role="status" className="text-sm text-ok">{msg}</p>}
          <Button type="submit" variant="primary" size="sm" disabled={busy || (needs && rationale.trim().length < 5)} data-testid="record-decision">Record decision</Button>
        </form>
      ) : <p className="text-sm text-fg-muted">Read-only access.</p>}
      {d.shared && <p className="mt-2 text-xs text-fg-muted">This is a shared control: the decision is applied to every assessment that includes it.</p>}
    </section>
  );
}
