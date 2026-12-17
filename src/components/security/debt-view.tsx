"use client";
import * as React from "react";
import Link from "next/link";
import { motion } from "motion/react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowRight, Hammer, History, Link2, Pencil, Plus, X } from "lucide-react";
import { api, useApi } from "@/lib/use-api";
import { DEBT_AREAS, DEBT_EFFORTS, DEBT_PRIORITIES, DEBT_STATUSES, debtStatusLabel } from "@/lib/security-domains";
import { fmtDate, titleCase } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/drawer";
import { Badge, SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/inputs";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { useShellUser } from "@/components/shell/app-shell";
import { useQueryParam } from "@/components/estate/use-query-param";
import { EntityChip } from "@/components/estate/entity-meta";
import { Field, SourceRefCard, UserStamp, type SourceRef } from "./common";
import { EntityPicker } from "./pickers";

interface Row { id: string; ref: string; area: string; title: string; owner: string | null; business_impact: string | null; effort: string | null; priority: string; status: string; depends_on: string[]; entity_id: string | null; entity_name: string | null; entity_type: string | null; has_acceptance: boolean; from_document: boolean; updated_at: string }
interface Detail {
  item: { id: string; ref: string; area: string; title: string; description: string | null; owner: string | null; business_impact: string | null; effort: string | null; priority: string; status: string; acceptance_criteria: string | null; depends_on: string[]; entity_id: string | null; created_at: string; updated_at: string };
  dependencies: { id: string; ref: string; title: string; status: string }[]; dependents: { id: string; ref: string; title: string; status: string }[];
  entity: { id: string; name: string; type: string } | null; events: { id: string; event: string; from_status: string | null; to_status: string | null; changes: any; created_at: string; user_name: string | null }[];
  evidence: SourceRef[]; allowedTransitions: string[];
}
const areaLabel = (a: string) => DEBT_AREAS.find((x) => x.id === a)?.label ?? titleCase(a);

export function DebtView() {
  const { data, error, loading, reload } = useApi<{ items: Row[] }>("/api/debt");
  const [debtId, setDebtId] = useQueryParam("debt");
  const [editing, setEditing] = React.useState<Detail["item"] | "new" | null>(null);
  const [tick, setTick] = React.useState(0);
  const user = useShellUser();
  const canEdit = user?.role !== "viewer";
  const items = data?.items ?? [];
  const columns = React.useMemo<ColumnDef<Row, any>[]>(() => [
    { accessorKey: "ref", header: "ID", cell: ({ getValue }) => <span className="whitespace-nowrap font-mono text-xs text-fg-muted">{getValue()}</span> },
    { accessorKey: "title", header: "Item", cell: ({ row }) => <div className="min-w-[220px] max-w-[420px]"><p className="truncate font-medium">{row.original.title}</p><p className="truncate text-xs text-fg-muted">{row.original.business_impact ?? "No business impact recorded"}</p></div> },
    { id: "area", accessorFn: (r) => areaLabel(r.area), header: "Area", filterFn: "equals" },
    { accessorKey: "priority", header: "Priority", filterFn: "equals", sortingFn: (a, b) => DEBT_PRIORITIES.indexOf(b.original.priority as any) - DEBT_PRIORITIES.indexOf(a.original.priority as any), cell: ({ getValue }) => <SeverityBadge severity={getValue()} /> },
    { accessorKey: "status", header: "Status", filterFn: "equals", cell: ({ getValue }) => <StatusBadge status={getValue()} /> },
    { accessorKey: "owner", header: "Owner", cell: ({ getValue }) => getValue() ?? <Badge tone="medium">Unassigned</Badge> },
    { accessorKey: "effort", header: "Effort", cell: ({ getValue }) => getValue() ?? "—" },
    { id: "deps", accessorFn: (r) => r.depends_on.length, header: "Depends on", cell: ({ getValue }) => <span className="tabular-nums">{getValue() || "—"}</span> },
    { id: "entity", accessorFn: (r) => r.entity_name ?? "", header: "Linked entity", cell: ({ row }) => row.original.entity_name ? <EntityChip type={row.original.entity_type!} name={row.original.entity_name} /> : "—" },
  ], []);
  const open = items.filter((i) => !["done", "wont_fix"].includes(i.status));
  return (
    <>
      <PageHeader eyebrow="Security" title="Technical debt" description="Engineering debt beyond vulnerabilities — ownership, business impact, effort, priority, dependencies and acceptance criteria."
        actions={canEdit ? <Button variant="primary" size="sm" onClick={() => setEditing("new")} data-testid="new-debt"><Plus />New item</Button> : undefined} />
      {error ? <ErrorState message={error} onRetry={reload} /> : loading && !data ? <Skeleton className="h-96" /> : !items.length ? (
        <EmptyState icon={Hammer} title="No technical debt recorded" description="Debt is imported from engineering registers in your evidence folder, or add an item manually."
          action={canEdit ? <Button variant="primary" size="sm" onClick={() => setEditing("new")}><Plus />New item</Button> : <Button asChild size="sm"><Link href="/overview/build">Build Estate Intelligence</Link></Button>} />
      ) : (
        <>
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Debt summary">
            {[["Open", open.length], ["Critical / high", open.filter((i) => i.priority === "critical" || i.priority === "high").length], ["Unassigned", open.filter((i) => !i.owner).length], ["Done", items.filter((i) => i.status === "done").length]].map(([l, v]) => (
              <div key={l as string} className="rounded-lg border border-border bg-panel px-3 py-2"><p className="text-xs text-fg-muted">{l}</p><p className="text-lg font-semibold tabular-nums">{v}</p></div>
            ))}
          </div>
          <DataTable testId="debt-table" data={items} columns={columns} getRowId={(r) => r.id} onRowClick={(r) => setDebtId(r.id)} searchPlaceholder="Search debt…"
            facets={[{ columnId: "area", label: "Areas" }, { columnId: "priority", label: "Priorities", options: [...DEBT_PRIORITIES] }, { columnId: "status", label: "Statuses", options: [...DEBT_STATUSES] }]}
            initialSorting={[{ id: "priority", desc: true }]} />
        </>
      )}
      <DebtDrawer id={debtId} refreshKey={tick} onClose={() => setDebtId(null)} onChanged={reload} onEdit={(i) => setEditing(i)} canEdit={canEdit} />
      <DebtForm open={!!editing} item={editing === "new" ? null : editing} all={items} onOpenChange={(o) => !o && setEditing(null)}
        onSaved={(id) => { setEditing(null); reload(); setDebtId(id); setTick((t) => t + 1); }} />
    </>
  );
}

function DebtDrawer({ id, refreshKey, onClose, onChanged, onEdit, canEdit }: { id: string | null; refreshKey: number; onClose: () => void; onChanged: () => void; onEdit: (i: Detail["item"]) => void; canEdit: boolean }) {
  const { data, error, loading, reload, setData } = useApi<Detail>(id ? `/api/debt/${id}` : null);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const d = data && data.item.id === id ? data : null;
  React.useEffect(() => setErr(null), [id]);
  const move = async (status: string) => {
    setBusy(true); setErr(null);
    try { setData(await api<Detail>(`/api/debt/${id}`, { method: "PATCH", json: { status } })); onChanged(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  // Reload when the edit form saves.
  React.useEffect(() => { if (id && refreshKey) reload(); }, [id, refreshKey, reload]);
  const t = d?.item;
  return (
    <Drawer open={!!id} onOpenChange={(o) => !o && onClose()} width="max-w-xl"
      title={t ? <span className="flex items-center gap-2"><span className="font-mono text-sm text-fg-muted">{t.ref}</span><span className="truncate">{t.title}</span></span> : loading ? "Loading…" : "Technical debt"}
      description={t ? `${areaLabel(t.area)} · created ${fmtDate(t.created_at)}` : undefined}
      footer={t && canEdit ? <Button size="sm" onClick={() => onEdit(t)} data-testid="edit-debt"><Pencil />Edit</Button> : undefined}>
      <div data-testid="debt-drawer">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!d && !error && <Skeleton className="h-64" />}
        {d && t && (
          <motion.div key={t.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
            <div className="flex flex-wrap gap-2"><SeverityBadge severity={t.priority} /><StatusBadge status={t.status} />{t.effort && <Badge>Effort {t.effort}</Badge>}</div>
            {t.description && <p className="whitespace-pre-wrap text-sm">{t.description}</p>}
            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Owner">{t.owner ?? <Badge tone="medium">Unassigned</Badge>}</Field>
              <Field label="Linked entity">{d.entity ? <Link href={`/estate/inventory?entity=${d.entity.id}`} className="hover:underline"><EntityChip type={d.entity.type} name={d.entity.name} /></Link> : "—"}</Field>
              <Field label="Business impact" className="sm:col-span-2">{t.business_impact ?? <span className="text-fg-muted">Not recorded</span>}</Field>
              <Field label="Acceptance criteria" className="sm:col-span-2">{t.acceptance_criteria ? <span className="whitespace-pre-wrap">{t.acceptance_criteria}</span> : <span className="text-high">Missing — required before this item can be marked done.</span>}</Field>
            </dl>
            <section>
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle"><Link2 className="size-3.5" />Dependencies</h3>
              {d.dependencies.length === 0 && d.dependents.length === 0 && <p className="text-sm text-fg-muted">No dependencies.</p>}
              {d.dependencies.length > 0 && <DepList label="Depends on" rows={d.dependencies} />}
              {d.dependents.length > 0 && <DepList label="Blocks" rows={d.dependents} />}
            </section>
            {d.evidence.length > 0 && <section><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Source evidence</h3>{d.evidence.map((r) => <SourceRefCard key={r.claimId} r={r} />)}</section>}
            {canEdit && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Lifecycle</h3>
                <div className="flex flex-wrap gap-2">
                  {d.allowedTransitions.map((s) => <Button key={s} size="sm" disabled={busy} onClick={() => move(s)} data-testid={`debt-transition-${s}`}>Move to {debtStatusLabel(s)} <ArrowRight /></Button>)}
                </div>
                {err && <p role="alert" className="mt-2 text-sm text-critical" data-testid="debt-error">{err}</p>}
              </section>
            )}
            <section>
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle"><History className="size-3.5" />History</h3>
              <ol className="space-y-2 border-l border-border pl-4">
                {d.events.map((e) => (
                  <li key={e.id} className="text-sm">
                    <p className="font-medium">{e.event === "status_change" ? `${debtStatusLabel(e.from_status ?? "")} → ${debtStatusLabel(e.to_status ?? "")}` : e.event === "created" ? "Created" : `Updated ${Object.keys(e.changes ?? {}).map((k) => titleCase(k)).join(", ")}`}</p>
                    <UserStamp name={e.user_name} at={e.created_at} />
                  </li>
                ))}
                {d.events.length === 0 && <li className="text-sm text-fg-muted">Imported from evidence; no manual changes yet.</li>}
              </ol>
            </section>
          </motion.div>
        )}
      </div>
    </Drawer>
  );
}

function DepList({ label, rows }: { label: string; rows: { id: string; ref: string; title: string; status: string }[] }) {
  return (
    <div className="mb-2"><p className="mb-1 text-xs text-fg-muted">{label}</p>
      <ul className="space-y-1">{rows.map((r) => <li key={r.id} className="flex items-center gap-2 text-sm"><Link className="text-accent hover:underline" href={`/security/debt?debt=${r.id}`}>{r.ref}</Link><span className="min-w-0 flex-1 truncate">{r.title}</span><StatusBadge status={r.status} /></li>)}</ul>
    </div>
  );
}

function DebtForm({ open, item, all, onOpenChange, onSaved }: { open: boolean; item: Detail["item"] | null; all: Row[]; onOpenChange: (o: boolean) => void; onSaved: (id: string) => void }) {
  const empty = { area: "architecture", title: "", description: "", owner: "", businessImpact: "", effort: "", priority: "medium", acceptanceCriteria: "", dependsOn: [] as string[], entity: null as { id: string; title: string } | null };
  const [f, setF] = React.useState(empty);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!open) return;
    setErr(null);
    setF(item ? { area: item.area, title: item.title, description: item.description ?? "", owner: item.owner ?? "", businessImpact: item.business_impact ?? "", effort: item.effort ?? "", priority: item.priority,
      acceptanceCriteria: item.acceptance_criteria ?? "", dependsOn: item.depends_on, entity: item.entity_id ? { id: item.entity_id, title: all.find((r) => r.id === item.id)?.entity_name ?? "Linked entity" } : null } : empty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const candidates = all.filter((r) => r.id !== item?.id);
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={item ? `Edit ${item.ref}` : "New technical debt item"} description="Acceptance criteria are required before an item can be marked done. Dependencies cannot form cycles."
      footer={<><Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button size="sm" variant="primary" type="submit" form="debt-form" disabled={busy || f.title.trim().length < 3} data-testid="save-debt">Save</Button></>}>
      <form id="debt-form" className="max-h-[60vh] space-y-3 overflow-y-auto pr-1" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(null);
        const payload = { area: f.area, title: f.title.trim(), description: f.description || null, owner: f.owner || null, businessImpact: f.businessImpact || null, effort: f.effort || null, priority: f.priority, acceptanceCriteria: f.acceptanceCriteria || null, dependsOn: f.dependsOn, entityId: f.entity?.id ?? null };
        try {
          const r = item ? await api<{ item: { id: string } }>(`/api/debt/${item.id}`, { method: "PATCH", json: payload }).then((x) => ({ id: x.item.id })) : await api<{ id: string }>("/api/debt", { method: "POST", json: payload });
          onSaved(r.id);
        } catch (x: any) { setErr(x.details ? `${x.message} ${(x.details as string[]).join("; ")}` : x.message); } finally { setBusy(false); }
      }}>
        <div><Label htmlFor="d-title">Title</Label><Input id="d-title" data-testid="debt-title" value={f.title} onChange={(e) => set("title", e.target.value)} required minLength={3} /></div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div><Label htmlFor="d-area">Area</Label><Select id="d-area" className="w-full" value={f.area} onChange={(e) => set("area", e.target.value)} data-testid="debt-area">{DEBT_AREAS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</Select></div>
          <div><Label htmlFor="d-prio">Priority</Label><Select id="d-prio" className="w-full" value={f.priority} onChange={(e) => set("priority", e.target.value)}>{DEBT_PRIORITIES.map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}</Select></div>
          <div><Label htmlFor="d-effort">Effort</Label><Select id="d-effort" className="w-full" value={f.effort} onChange={(e) => set("effort", e.target.value)}><option value="">Not estimated</option>{DEBT_EFFORTS.map((p) => <option key={p} value={p}>{p}</option>)}</Select></div>
        </div>
        <p className="-mt-1 text-[11px] text-fg-subtle">e.g. {DEBT_AREAS.find((a) => a.id === f.area)?.example}</p>
        <div><Label htmlFor="d-owner">Owner</Label><Input id="d-owner" value={f.owner} onChange={(e) => set("owner", e.target.value)} placeholder="Team or person" /></div>
        <div><Label htmlFor="d-desc">Description</Label><Textarea id="d-desc" rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} /></div>
        <div><Label htmlFor="d-impact">Business impact</Label><Textarea id="d-impact" rows={2} value={f.businessImpact} onChange={(e) => set("businessImpact", e.target.value)} /></div>
        <div><Label htmlFor="d-ac">Acceptance criteria</Label><Textarea id="d-ac" rows={2} value={f.acceptanceCriteria} onChange={(e) => set("acceptanceCriteria", e.target.value)} placeholder="How will we know this is done?" data-testid="debt-acceptance" /></div>
        <div>
          <Label htmlFor="d-deps">Depends on</Label>
          {f.dependsOn.length > 0 && <ul className="mb-1.5 flex flex-wrap gap-1.5">{f.dependsOn.map((id) => { const r = all.find((x) => x.id === id); return <li key={id}><Badge>{r?.ref ?? "Item"}<button type="button" aria-label={`Remove dependency ${r?.ref}`} className="cursor-pointer" onClick={() => set("dependsOn", f.dependsOn.filter((x) => x !== id))}><X className="size-3" /></button></Badge></li>; })}</ul>}
          <Select id="d-deps" className="w-full" value="" onChange={(e) => e.target.value && set("dependsOn", [...f.dependsOn, e.target.value])}>
            <option value="">Add a dependency…</option>
            {candidates.filter((c) => !f.dependsOn.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.ref} · {c.title.slice(0, 60)}</option>)}
          </Select>
        </div>
        <div><Label>Linked entity</Label>
          {f.entity ? <div className="flex items-center gap-2 rounded-md border border-border bg-bg-subtle px-2 py-1.5 text-sm"><span className="flex-1 truncate">{f.entity.title}</span><button type="button" aria-label="Unlink entity" className="cursor-pointer" onClick={() => set("entity", null)}><X className="size-3.5" /></button></div>
            : <EntityPicker onPick={(e) => set("entity", { id: e.id, title: e.title })} placeholder="Optional — search an application, repository…" />}
        </div>
        {err && <p role="alert" className="text-sm text-critical" data-testid="debt-form-error">{err}</p>}
      </form>
    </Modal>
  );
}

