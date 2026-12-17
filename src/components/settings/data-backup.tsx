"use client";
import * as React from "react";
import { DatabaseBackup, Loader2, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/inputs";
import { Modal } from "@/components/ui/drawer";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { PageSkeleton } from "@/components/estate/page-skeleton";
import { api, useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/utils";
import { CodeBlock, Feedback, ReadOnlyNotice, fmtBytes, useRole } from "./common";

interface Retention { auditDays: number; snapshotDays: number; conversationDays: number }
interface Backups { backups: { file: string; path: string; sizeBytes: number; createdAt: string }[]; pgDump: string | null; directory: string }

const FIELDS: { key: keyof Retention; label: string; help: string; min: number }[] = [
  { key: "auditDays", label: "Audit log", help: "Minimum 365 days.", min: 365 },
  { key: "snapshotDays", label: "Report snapshots", help: "Generated report snapshots.", min: 7 },
  { key: "conversationDays", label: "Assistant conversations", help: "Ask STRATUM history, by last activity.", min: 1 },
];

export function DataBackupView() {
  const { isAdmin } = useRole();
  const settings = useApi<{ retention: Retention }>("/api/settings");
  const [form, setForm] = React.useState<Retention | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<{ error?: string; success?: string }>({});
  const [confirmApply, setConfirmApply] = React.useState(false);
  React.useEffect(() => { if (settings.data && !form) setForm(settings.data.retention); }, [settings.data, form]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!form) return; setBusy("save"); setMsg({});
    try { const r = await api<{ retention: Retention }>("/api/settings", { method: "PATCH", json: form }); setForm(r.retention); setMsg({ success: "Retention settings saved." }); }
    catch (err) { setMsg({ error: (err as Error).message }); }
    finally { setBusy(null); }
  };
  const applyNow = async () => {
    setBusy("apply"); setMsg({});
    try { const r = await api<{ snapshots: number; conversations: number; auditEntries: number }>("/api/settings/retention", { method: "POST" }); setMsg({ success: `Retention applied: removed ${r.snapshots} snapshots, ${r.conversations} conversations and ${r.auditEntries} audit entries older than the configured periods.` }); }
    catch (err) { setMsg({ error: (err as Error).message }); }
    finally { setBusy(null); setConfirmApply(false); }
  };

  if (settings.error) return <ErrorState message={settings.error} onRetry={settings.reload} />;
  if (!form) return <PageSkeleton />;
  return (
    <div data-testid="settings-data">
      <PageHeader eyebrow="Settings" title="Data & backup" description="How long workspace history is kept, and how to back up and restore the STRATUM database." />
      {!isAdmin && <ReadOnlyNotice>Only administrators can change retention or create backups.</ReadOnlyNotice>}
      <div className="space-y-5">
        <Card>
          <CardHeader title="Retention" description="Saved in workspace settings. Applying removes records older than these periods; evidence, findings and decisions are never removed by retention." />
          <CardBody>
            <form onSubmit={save} className="space-y-4" data-testid="retention-form">
              <div className="grid gap-3 sm:grid-cols-3">
                {FIELDS.map((f) => (
                  <div key={f.key}>
                    <Label htmlFor={`ret-${f.key}`}>{f.label} (days)</Label>
                    <Input id={`ret-${f.key}`} type="number" min={f.min} max={3650} required disabled={!isAdmin} value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: Number(e.target.value) })} aria-describedby={`ret-${f.key}-help`} />
                    <p id={`ret-${f.key}-help`} className="mt-1 text-[11px] text-fg-subtle">{f.help}</p>
                  </div>
                ))}
              </div>
              {isAdmin && (
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" size="sm" variant="primary" disabled={busy === "save"}>{busy === "save" && <Loader2 className="animate-spin" />}Save retention</Button>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setConfirmApply(true)}><Trash2 />Apply retention now</Button>
                </div>
              )}
            </form>
          </CardBody>
        </Card>
        <Feedback error={msg.error} success={msg.success} />
        {isAdmin ? <BackupCard /> : null}
        <Card>
          <CardHeader title="Backup and restore instructions" description="Run from a machine with the PostgreSQL client tools installed. Stop the web app and worker before restoring." />
          <CardBody className="space-y-3 text-[13px]">
            <p className="font-medium">Back up</p>
            <CodeBlock label="Backup command">{"mkdir -p var/backups\npg_dump --format=custom --no-owner \\\n  --file=var/backups/stratum-$(date +%Y%m%d-%H%M%S).dump \\\n  \"$DATABASE_URL\""}</CodeBlock>
            <p className="font-medium">Restore</p>
            <CodeBlock label="Restore command">{"# stop the web app and worker first\npg_restore --clean --if-exists --no-owner \\\n  --dbname=\"$DATABASE_URL\" var/backups/<file>.dump\nnpm run db:migrate   # applies any newer migrations"}</CodeBlock>
            <p className="text-xs text-fg-muted">Backups contain all workspaces, extracted evidence text and audit history — store them encrypted with the same controls as the evidence folders. The evidence files themselves are not included; back those up from their source location.</p>
          </CardBody>
        </Card>
      </div>
      <Modal open={confirmApply} onOpenChange={setConfirmApply} title="Apply retention now?" description="This permanently deletes records older than the configured periods."
        footer={<><Button size="sm" variant="ghost" onClick={() => setConfirmApply(false)}>Cancel</Button><Button size="sm" variant="danger" onClick={applyNow} disabled={busy === "apply"}>{busy === "apply" && <Loader2 className="animate-spin" />}Delete old records</Button></>}>
        <ul className="list-disc space-y-1 pl-4 text-[13px] text-fg-muted">
          <li>Report snapshots older than {form.snapshotDays} days</li>
          <li>Assistant conversations inactive for {form.conversationDays} days</li>
          <li>Audit entries older than {form.auditDays} days</li>
        </ul>
      </Modal>
    </div>
  );
}

function BackupCard() {
  const { data, error, loading, reload } = useApi<Backups>("/api/settings/backup");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ error?: string; success?: string }>({});
  const create = async () => {
    setBusy(true); setMsg({});
    try { const r = await api<{ file: string; sizeBytes: number }>("/api/settings/backup", { method: "POST" }); setMsg({ success: `Backup created: ${r.file} (${fmtBytes(r.sizeBytes)}).` }); reload(); }
    catch (e) { setMsg({ error: (e as Error).message }); }
    finally { setBusy(false); }
  };
  return (
    <Card data-testid="backup-card">
      <CardHeader title="Backups on this server" description={data ? `Written to ./${data.directory} on the server · ${data.pgDump ?? "pg_dump not found on PATH"}` : "Database dumps created by STRATUM"}
        action={<Button size="sm" variant="primary" onClick={create} disabled={busy} data-testid="create-backup">{busy ? <Loader2 className="animate-spin" /> : <DatabaseBackup />}Create backup now</Button>} />
      <CardBody className="space-y-3">
        <Feedback error={msg.error} success={msg.success} />
        {error ? <ErrorState message={error} onRetry={reload} /> : loading && !data ? <Skeleton className="h-16" /> : data && data.backups.length === 0 ? (
          <p className="text-[13px] text-fg-muted">No backups yet.{data.pgDump ? "" : " Install the PostgreSQL client tools so pg_dump is available, or run the command below manually."}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {data?.backups.map((b) => (
              <li key={b.file} className="flex flex-wrap items-center gap-3 px-3 py-2 text-[13px]">
                <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{b.path}</span>
                <span className="tabular-nums text-fg-muted">{fmtBytes(b.sizeBytes)}</span>
                <span className="text-xs text-fg-subtle">{fmtDate(b.createdAt, true)}</span>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
