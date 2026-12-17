"use client";
import * as React from "react";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Check, CheckCheck, CircleHelp, GitMerge, Loader2, ShieldCheck, X } from "lucide-react";
import { api, useApi } from "@/lib/use-api";
import { cn, describeLocator, titleCase } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/inputs";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ClaimCard, capabilityName, predicateLabel, type Claim } from "@/components/estate/claim-card";
import { ConfidenceMeter, EntityIcon, RelStateBadge, fmtValue, relLabel, typeLabel } from "@/components/estate/entity-meta";
import { useDebounced } from "@/components/estate/use-query-param";

// ── Normalizers: tolerate camelCase or snake_case payloads from the review APIs ──
const pickArr = (x: any, ...keys: string[]): any[] => { if (Array.isArray(x)) return x; for (const k of keys) if (Array.isArray(x?.[k])) return x[k]; return []; };
export function normClaim(c: any): Claim & { subjectName?: string | null; entityId?: string | null } {
  return {
    id: c.id, capability: c.capability, predicate: c.predicate, value: c.value, confidence: Number(c.confidence ?? 0), status: c.status,
    subjectType: c.subjectType ?? c.subject_type, subjectKey: c.subjectKey ?? c.subject_key, subjectName: c.subjectName ?? c.subject_name ?? null,
    objectType: c.objectType ?? c.object_type ?? null, objectKey: c.objectKey ?? c.object_key ?? null,
    documentId: c.documentId ?? c.document_id, documentName: c.documentName ?? c.document_name ?? c.file_name ?? "Document", relPath: c.relPath ?? c.rel_path,
    versionNo: c.versionNo ?? c.version_no ?? null, locator: c.locator, segmentText: c.segmentText ?? c.segment_text ?? null, entityId: c.entityId ?? c.entity_id ?? null,
  };
}
interface Conflict { id: string; attribute: string; status: string; subjectType: string; subjectKey: string; entity: { id: string; name: string; type: string } | null; claims: ReturnType<typeof normClaim>[]; resolution: any }
function normConflict(c: any): Conflict {
  const entity = c.entity ?? (c.entity_id || c.entityId ? { id: c.entity_id ?? c.entityId, name: c.entity_name ?? c.entityName ?? c.subject_key, type: c.entity_type ?? c.entityType ?? c.subject_type } : null);
  return { id: c.id, attribute: c.attribute, status: c.status ?? "open", subjectType: c.subjectType ?? c.subject_type, subjectKey: c.subjectKey ?? c.subject_key, entity, claims: pickArr(c.claims).map(normClaim), resolution: c.resolution };
}

export function ReviewPanel({ canDecide, onOpenEntity, onOpenDocument }: { canDecide: boolean; onOpenEntity: (id: string) => void; onOpenDocument: (id: string) => void }) {
  const sp = useSearchParams();
  const focusConflict = sp.get("conflict");
  const conflicts = useApi<any>("/api/review/conflicts?status=open");
  const claims = useApi<any>("/api/review/claims?status=proposed&limit=500");
  const unknown = useApi<{ relationships: any[] }>("/api/graph/relationships?state=unknown");
  const [tab, setTab] = React.useState<string>("conflicts");
  const conflictList = pickArr(conflicts.data, "conflicts", "items").map(normConflict).filter((c) => c.status === "open");
  const claimList = pickArr(claims.data, "claims", "items").map(normClaim);
  const claimTotal = Number(claims.data?.total ?? claimList.length);
  const unknownList = unknown.data?.relationships ?? [];
  React.useEffect(() => { if (focusConflict) setTab("conflicts"); }, [focusConflict]);

  return (
    <div data-testid="review-panel">
      <div className="mb-4 grid grid-cols-3 gap-3">
        <SummaryTile icon={GitMerge} label="Open conflicts" value={conflicts.data ? conflictList.length : null} tone="high" onClick={() => setTab("conflicts")} active={tab === "conflicts"} />
        <SummaryTile icon={ShieldCheck} label="Proposed claims" value={claims.data ? claimTotal : null} tone="accent" onClick={() => setTab("claims")} active={tab === "claims"} />
        <SummaryTile icon={CircleHelp} label="Unknown relationships" value={unknown.data ? unknownList.length : null} onClick={() => setTab("unknown")} active={tab === "unknown"} />
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-3">
          <TabsTrigger value="conflicts" data-testid="review-tab-conflicts">Conflicts</TabsTrigger>
          <TabsTrigger value="claims" data-testid="review-tab-claims">Proposed claims</TabsTrigger>
          <TabsTrigger value="unknown" data-testid="review-tab-unknown">Unknown relationships</TabsTrigger>
        </TabsList>
        <TabsContent value="conflicts">
          {conflicts.error ? <ErrorState message={conflicts.error} onRetry={conflicts.reload} /> : !conflicts.data ? <Skeleton className="h-64" /> : conflictList.length === 0 ? (
            <Card><EmptyState icon={Check} title="No open conflicts" description="Every disagreement between sources has been resolved. Conflicts appear here when two documents assert different values for the same fact; both claims are always preserved." /></Card>
          ) : (
            <div className="space-y-3">
              <AnimatePresence initial={false}>
                {conflictList.map((c) => <ConflictCard key={c.id} c={c} canDecide={canDecide} focused={focusConflict === c.id} onResolved={conflicts.reload} onOpenEntity={onOpenEntity} />)}
              </AnimatePresence>
            </div>
          )}
        </TabsContent>
        <TabsContent value="claims">
          {claims.error ? <ErrorState message={claims.error} onRetry={claims.reload} /> : !claims.data ? <Skeleton className="h-64" /> : (
            <ProposedClaims claims={claimList} total={claimTotal} canDecide={canDecide} onChanged={claims.reload} onOpenDocument={onOpenDocument} />
          )}
        </TabsContent>
        <TabsContent value="unknown">
          {unknown.error ? <ErrorState message={unknown.error} onRetry={unknown.reload} /> : !unknown.data ? <Skeleton className="h-64" /> : unknownList.length === 0 ? (
            <Card><EmptyState icon={Check} title="No unknown relationships" description="Every referenced dependency resolved to an inventoried record." /></Card>
          ) : (
            <Card>
              <CardHeader title="Unknown relationships" description="A document references something STRATUM could not match to an inventoried record. These are never treated as confirmed — add evidence for the target or correct the reference." />
              <ul className="divide-y divide-border" data-testid="unknown-relationships">
                {unknownList.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                    <button className="inline-flex min-w-0 items-center gap-1.5 font-medium hover:text-accent cursor-pointer" onClick={() => onOpenEntity(r.source.id)}><EntityIcon type={r.source.type} className="size-3.5 text-fg-muted" /><span className="truncate">{r.source.name}</span></button>
                    <span className="inline-flex items-center gap-1 text-xs text-fg-muted">{relLabel(r.type)}<ArrowRight className="size-3" /></span>
                    <button className="inline-flex min-w-0 items-center gap-1.5 font-medium hover:text-accent cursor-pointer" onClick={() => onOpenEntity(r.target.id)}><EntityIcon type={r.target.type} className="size-3.5 text-fg-muted" /><span className="truncate">{r.target.name}</span><span className="text-xs font-normal text-fg-subtle">{typeLabel(r.target.type)}</span></button>
                    <RelStateBadge state={r.state} className="ml-auto" />
                    {r.evidence && <button onClick={() => onOpenDocument(r.evidence.documentId)} className="basis-full truncate text-left text-xs text-fg-muted hover:text-accent cursor-pointer">Source: {r.evidence.documentName} · {describeLocator(r.evidence.locator)}</button>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function SummaryTile({ icon: I, label, value, tone, onClick, active }: { icon: React.ComponentType<{ className?: string }>; label: string; value: number | null; tone?: "high" | "accent"; onClick: () => void; active: boolean }) {
  return (
    <button onClick={onClick} className={cn("rounded-xl border bg-panel p-3 text-left transition-colors cursor-pointer sm:p-4", active ? "border-accent ring-2 ring-accent/15" : "border-border hover:border-border-strong")}>
      <p className="flex items-center gap-1.5 text-xs text-fg-muted"><I className="size-3.5" />{label}</p>
      {value == null ? <Skeleton className="mt-2 h-7 w-12" /> : <p className={cn("mt-1 text-2xl font-semibold tabular-nums", value > 0 && tone === "high" && "text-high", value > 0 && tone === "accent" && "text-accent")}>{value.toLocaleString()}</p>}
    </button>
  );
}

function ConflictCard({ c, canDecide, focused, onResolved, onOpenEntity }: { c: Conflict; canDecide: boolean; focused: boolean; onResolved: () => void; onOpenEntity: (id: string) => void }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  React.useEffect(() => { if (focused) ref.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }, [focused]);
  const resolve = async (claimId: string) => {
    setBusy(claimId); setError(null);
    try { await api(`/api/review/conflicts/${c.id}`, { method: "POST", json: { claimId, action: "resolve" } }); setDone(true); setTimeout(onResolved, 450); }
    catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const name = c.entity?.name ?? c.claims[0]?.subjectName ?? c.subjectKey;
  return (
    <motion.div ref={ref} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: done ? 0.4 : 1, y: 0 }} exit={{ opacity: 0, x: 40 }} transition={{ duration: 0.25 }}
      data-testid="conflict-card" className={cn("rounded-xl border bg-panel", focused ? "border-accent ring-2 ring-accent/20" : "border-high/30")}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <GitMerge className="size-4 text-high" />
        <p className="min-w-0 flex-1 text-sm font-semibold">Conflicting <span className="text-high">{titleCase(c.attribute)}</span> for{" "}
          {c.entity ? <button onClick={() => onOpenEntity(c.entity!.id)} className="hover:text-accent hover:underline cursor-pointer">{name}</button> : name}
          <span className="ml-1.5 text-xs font-normal text-fg-subtle">{typeLabel(c.subjectType)}</span></p>
        <Badge tone="high">{c.claims.length} sources disagree</Badge>
      </div>
      <div className="grid gap-3 p-4 md:grid-cols-2">
        {c.claims.map((cl, i) => (
          <div key={cl.id} className="flex flex-col">
            <p className="mb-1.5 text-xs font-medium text-fg-muted">Claim {String.fromCharCode(65 + i)}</p>
            <div className="mb-2 rounded-lg bg-bg-subtle px-3 py-2"><p className="text-[11px] text-fg-subtle">{titleCase(c.attribute)}</p><p className="break-words font-mono text-sm font-semibold">{fmtValue(cl.value)}</p></div>
            <ClaimCard claim={cl} className="flex-1" />
            {canDecide && (
              <Button size="sm" variant={i === 0 ? "primary" : "secondary"} className="mt-2" onClick={() => resolve(cl.id)} disabled={!!busy || done} data-testid="resolve-conflict">
                {busy === cl.id ? <Loader2 className="animate-spin" /> : <Check />}Use this value
              </Button>
            )}
          </div>
        ))}
      </div>
      {error && <p role="alert" className="mx-4 mb-3 rounded-md border border-critical/30 bg-critical/5 px-2.5 py-2 text-xs text-critical">{error}</p>}
      {!canDecide && <p className="px-4 pb-3 text-xs text-fg-muted">Viewers can inspect conflicts; an analyst resolves them.</p>}
    </motion.div>
  );
}

function ProposedClaims({ claims, total, canDecide, onChanged, onOpenDocument }: { claims: ReturnType<typeof normClaim>[]; total: number; canDecide: boolean; onChanged: () => void; onOpenDocument: (id: string) => void }) {
  const [sel, setSel] = React.useState<Set<string>>(new Set());
  const [term, setTerm] = React.useState("");
  const [cap, setCap] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const t = useDebounced(term.trim().toLowerCase(), 150);
  const list = claims.filter((c) => (!cap || c.capability === cap) && (!t || [c.subjectKey, c.subjectName ?? "", c.predicate, fmtValue(c.value), c.documentName].some((s) => String(s).toLowerCase().includes(t))));
  const caps = [...new Set(claims.map((c) => c.capability))].sort();
  const allSel = list.length > 0 && list.every((c) => sel.has(c.id));
  const decide = async (decision: "confirm" | "reject", ids: string[]) => {
    if (!ids.length) return;
    setBusy(true); setMsg(null);
    let ok = 0; const errors: string[] = [];
    try {
      await api("/api/review/claims", { method: "POST", json: { ids, decision } });
      ok = ids.length;
    } catch {
      // Fall back to per-claim decisions when bulk is not available.
      for (const id of ids) {
        try { await api(`/api/review/claims/${id}`, { method: "POST", json: { decision } }); ok++; } catch (e) { errors.push((e as Error).message); }
      }
    }
    setBusy(false); setSel(new Set());
    setMsg(errors.length ? { ok: false, text: `${ok} ${decision === "confirm" ? "confirmed" : "rejected"}, ${errors.length} failed: ${errors[0]}` } : { ok: true, text: `${ok} claim${ok === 1 ? "" : "s"} ${decision === "confirm" ? "confirmed" : "rejected"}.` });
    onChanged();
  };
  if (!claims.length) return <Card><EmptyState icon={CheckCheck} title="No proposed claims" description="Everything extracted has been confirmed automatically (structured, high-confidence sources) or reviewed. Low-confidence and prose-derived claims appear here." /></Card>;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <Input aria-label="Search proposed claims" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search subject, value or document…" className="max-w-xs" />
        <Select aria-label="Filter by capability" value={cap} onChange={(e) => setCap(e.target.value)}>
          <option value="">All capabilities</option>{caps.map((c) => <option key={c} value={c}>{capabilityName(c)}</option>)}
        </Select>
        <span className="text-xs text-fg-subtle">{list.length} shown{total > claims.length ? ` of ${total.toLocaleString()}` : ""}</span>
        {canDecide && (
          <div className="ml-auto flex items-center gap-2">
            <span className="text-xs text-fg-muted" aria-live="polite">{sel.size} selected</span>
            <Button size="sm" variant="primary" disabled={!sel.size || busy} onClick={() => decide("confirm", [...sel])} data-testid="bulk-confirm">{busy ? <Loader2 className="animate-spin" /> : <Check />}Confirm</Button>
            <Button size="sm" disabled={!sel.size || busy} onClick={() => decide("reject", [...sel])} data-testid="bulk-reject"><X />Reject</Button>
          </div>
        )}
      </div>
      {msg && <p role="status" className={cn("mx-4 mt-3 rounded-md px-2.5 py-2 text-xs", msg.ok ? "bg-ok/10 text-ok" : "bg-critical/5 text-critical")}>{msg.text}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="proposed-claims">
          <thead className="border-b border-border bg-bg-subtle/60 text-left text-xs text-fg-muted">
            <tr>
              {canDecide && <th className="w-8 px-3 py-2"><input type="checkbox" aria-label="Select all shown claims" checked={allSel} onChange={(e) => setSel(e.target.checked ? new Set(list.map((c) => c.id)) : new Set())} className="accent-[hsl(var(--accent))]" /></th>}
              <th className="px-3 py-2 font-medium">Subject</th><th className="px-3 py-2 font-medium">Claim</th><th className="px-3 py-2 font-medium">Source</th><th className="px-3 py-2 font-medium">Confidence</th>{canDecide && <th className="px-3 py-2" />}
            </tr>
          </thead>
          <tbody>
            {list.slice(0, 300).map((c) => (
              <tr key={c.id} className={cn("border-b border-border last:border-0", sel.has(c.id) && "bg-accent-soft/50")}>
                {canDecide && <td className="px-3 py-2"><input type="checkbox" aria-label={`Select claim ${predicateLabel(c)} for ${c.subjectName ?? c.subjectKey}`} checked={sel.has(c.id)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(c.id); else n.delete(c.id); setSel(n); }} className="accent-[hsl(var(--accent))]" /></td>}
                <td className="px-3 py-2"><span className="flex items-center gap-1.5"><EntityIcon type={c.subjectType ?? ""} className="size-3.5 text-fg-muted" /><span className="max-w-[200px] truncate font-medium">{c.subjectName ?? c.subjectKey}</span></span><span className="text-[11px] text-fg-subtle">{typeLabel(c.subjectType ?? "")}</span></td>
                <td className="max-w-[280px] px-3 py-2"><p className="truncate">{predicateLabel(c)}{!c.predicate.startsWith("rel:") && c.predicate !== "exists" && <>: <span className="font-mono text-xs">{fmtValue(c.value)}</span></>}</p>
                  {c.segmentText && <p className="truncate text-[11px] text-fg-subtle" title={c.segmentText}>“{c.segmentText}”</p>}</td>
                <td className="max-w-[240px] px-3 py-2"><button onClick={() => onOpenDocument(c.documentId)} className="block max-w-full truncate text-left text-xs text-accent hover:underline cursor-pointer">{c.documentName}</button><span className="text-[11px] text-fg-subtle">{describeLocator(c.locator)} · {capabilityName(c.capability)}</span></td>
                <td className="px-3 py-2"><ConfidenceMeter value={c.confidence} /></td>
                {canDecide && <td className="whitespace-nowrap px-3 py-2 text-right">
                  <Button size="icon" variant="ghost" aria-label="Confirm claim" title="Confirm" onClick={() => decide("confirm", [c.id])} disabled={busy}><Check className="text-ok" /></Button>
                  <Button size="icon" variant="ghost" aria-label="Reject claim" title="Reject" onClick={() => decide("reject", [c.id])} disabled={busy}><X className="text-critical" /></Button>
                </td>}
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <EmptyState title="No matching claims" description="Clear the search or capability filter." />}
        {list.length > 300 && <p className="px-4 py-2 text-xs text-fg-subtle">Showing the first 300 — narrow with search or capability to review the rest.</p>}
      </div>
    </Card>
  );
}

