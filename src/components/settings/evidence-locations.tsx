"use client";
import * as React from "react";
import Link from "next/link";
import { FolderOpen, FolderPlus, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/inputs";
import { Modal } from "@/components/ui/drawer";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { api, useApi } from "@/lib/use-api";
import { fmtRelative } from "@/lib/utils";
import { Feedback, ReadOnlyNotice, useRole } from "./common";

interface Root { id: string; label: string; path: string; created_at?: string; documents?: number; lastRunAt?: string | null }
// Accept the evidence-roots API's list shape ({roots}|{items}|[]) and field casing.
function normalize(data: any): Root[] {
  const list: any[] = Array.isArray(data) ? data : data?.roots ?? data?.items ?? [];
  return list.map((r) => ({ id: r.id, label: r.label ?? r.name ?? r.path, path: r.path, created_at: r.created_at ?? r.createdAt, documents: r.documents ?? r.document_count ?? r.documentCount, lastRunAt: r.last_run_at ?? r.lastRunAt ?? null }));
}

export function EvidenceLocationsView() {
  const { isAdmin } = useRole();
  const roots = useApi<any>("/api/evidence-roots");
  const settings = useApi<{ allowedRoots: string[] }>("/api/settings");
  const [path, setPath] = React.useState("");
  const [label, setLabel] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ error?: string; success?: string }>({});
  const [removing, setRemoving] = React.useState<Root | null>(null);
  const list = normalize(roots.data);

  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg({});
    try {
      await api("/api/evidence-roots", { method: "POST", json: { label: label.trim() || path.trim().split("/").filter(Boolean).pop(), path: path.trim() } });
      setPath(""); setLabel(""); setMsg({ success: "Evidence location added. Build Estate Intelligence to process it." }); roots.reload();
    } catch (err) { setMsg({ error: (err as Error).message }); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!removing) return;
    setBusy(true); setMsg({});
    try { await api(`/api/evidence-roots/${removing.id}`, { method: "DELETE" }); setMsg({ success: `Removed ${removing.label}.` }); roots.reload(); }
    catch (err) { setMsg({ error: (err as Error).message }); }
    finally { setBusy(false); setRemoving(null); }
  };

  return (
    <div data-testid="settings-evidence">
      <PageHeader eyebrow="Settings" title="Evidence locations" description="Folders STRATUM is authorized to read. Only paths inside the server's allowed roots can be added; files are read in place and never modified." />
      {!isAdmin && <ReadOnlyNotice>Only administrators can add or remove evidence locations.</ReadOnlyNotice>}
      <div className="space-y-5">
        <Card>
          <CardHeader title="Allowed roots" description="Set by the server administrator with NEXORA_ALLOWED_ROOTS (comma-separated). Anything outside these folders, including symlink escapes, is rejected." />
          <CardBody>
            {settings.error ? <ErrorState message={settings.error} onRetry={settings.reload} /> : !settings.data ? <Skeleton className="h-8" /> : (
              <ul className="space-y-1.5" data-testid="allowed-roots">
                {settings.data.allowedRoots.map((r) => <li key={r} className="flex items-center gap-2 font-mono text-[12.5px]"><ShieldCheck className="size-3.5 text-ok" aria-hidden />{r}</li>)}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Configured locations" description="Each location can be processed from Overview → Build Intelligence." action={<Button asChild size="sm" variant="secondary"><Link href="/overview/build">Build Intelligence</Link></Button>} />
          <CardBody className="space-y-3">
            {roots.error ? <ErrorState message={roots.error} onRetry={roots.reload} /> : roots.loading && !roots.data ? <Skeleton className="h-20" /> : list.length === 0 ? (
              <EmptyState icon={FolderOpen} title="No evidence locations" description={isAdmin ? "Add a folder inside an allowed root below." : "An administrator needs to add a folder inside an allowed root."} />
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border" data-testid="evidence-roots">
                {list.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                    <FolderOpen className="size-4 text-fg-muted" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium">{r.label}</p>
                      <p className="truncate font-mono text-[11.5px] text-fg-muted">{r.path}</p>
                    </div>
                    <span className="text-[11.5px] text-fg-subtle">{r.documents != null ? `${r.documents} documents · ` : ""}{r.created_at ? `added ${fmtRelative(r.created_at)}` : ""}</span>
                    {isAdmin && <Button size="sm" variant="ghost" onClick={() => setRemoving(r)} aria-label={`Remove ${r.label}`}><Trash2 />Remove</Button>}
                  </li>
                ))}
              </ul>
            )}
            {isAdmin && (
              <form onSubmit={add} className="grid gap-2 rounded-lg border border-dashed border-border-strong p-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end" data-testid="add-evidence-root">
                <div><Label htmlFor="er-path">Folder path</Label><Input id="er-path" required value={path} onChange={(e) => setPath(e.target.value)} placeholder={settings.data?.allowedRoots[0] ?? "/srv/evidence"} className="font-mono text-xs" /></div>
                <div><Label htmlFor="er-label">Label (optional)</Label><Input id="er-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Enterprise documentation" /></div>
                <Button type="submit" variant="primary" size="md" disabled={busy || !path.trim()}>{busy ? <Loader2 className="animate-spin" /> : <FolderPlus />}Add location</Button>
              </form>
            )}
            <Feedback error={msg.error} success={msg.success} />
          </CardBody>
        </Card>
      </div>
      <Modal open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title="Remove evidence location?"
        description={removing ? `${removing.label} — ${removing.path}` : undefined}
        footer={<><Button variant="ghost" size="sm" onClick={() => setRemoving(null)}>Cancel</Button><Button variant="danger" size="sm" onClick={remove} disabled={busy}>{busy && <Loader2 className="animate-spin" />}Remove location</Button></>}>
        <p className="text-[13px] text-fg-muted">STRATUM stops reading this folder. Files on disk are not touched. Previously extracted intelligence is handled by the evidence service according to its retention rules.</p>
      </Modal>
    </div>
  );
}
