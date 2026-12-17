"use client";
import * as React from "react";
import Link from "next/link";
import { BookCheck, ExternalLink, FileText, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/estate/page-skeleton";
import { api, useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/utils";
import { Feedback, ReadOnlyNotice, useRole } from "./common";

interface Version { framework_id: string; key: string; name: string; description: string | null; id: string; version_no: number; status: string; imported_at: string; source_file: string | null; source_document_id: string | null; sections: number; controls: number; assessments: number }

export function FrameworksSettingsView() {
  const { isAdmin } = useRole();
  const { data, error, loading, reload } = useApi<{ versions: Version[] }>("/api/settings/frameworks");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<{ error?: string; success?: string }>({});

  const setStatus = async (v: Version, status: "active" | "inactive") => {
    setBusy(v.id); setMsg({});
    try { await api(`/api/settings/frameworks/${v.id}`, { method: "PATCH", json: { status } }); setMsg({ success: `${v.name} v${v.version_no} ${status === "active" ? "activated" : "deactivated"}.` }); reload(); }
    catch (e) { setMsg({ error: (e as Error).message }); }
    finally { setBusy(null); }
  };

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <PageSkeleton />;
  const groups = new Map<string, Version[]>();
  for (const v of data?.versions ?? []) groups.set(v.framework_id, [...(groups.get(v.framework_id) ?? []), v]);

  return (
    <div data-testid="settings-frameworks">
      <PageHeader eyebrow="Settings" title="Frameworks" description="Imported assessment frameworks and their versions. Versions are immutable; deactivating one removes it from dashboards and default reports while keeping its history."
        actions={<Button asChild size="sm" variant="secondary"><Link href="/security/assessments"><ExternalLink />Open assessments</Link></Button>} />
      {!isAdmin && <ReadOnlyNotice>Only administrators can activate or deactivate framework versions.</ReadOnlyNotice>}
      <Feedback error={msg.error} success={msg.success} />
      {groups.size === 0 ? (
        <EmptyState icon={BookCheck} title="No frameworks imported" description="Frameworks are imported from documents in your evidence location (e.g. a control baseline spreadsheet) or from Security → Assessments."
          action={<Button asChild size="sm" variant="primary"><Link href="/security/assessments">Go to assessments</Link></Button>} />
      ) : (
        <div className="mt-3 space-y-4">
          {[...groups.values()].map((versions) => (
            <Card key={versions[0].framework_id} className="overflow-hidden">
              <div className="border-b border-border px-4 py-3">
                <h2 className="text-sm font-semibold">{versions[0].name} <span className="font-mono text-xs font-normal text-fg-subtle">{versions[0].key}</span></h2>
                {versions[0].description && <p className="mt-0.5 text-xs text-fg-muted">{versions[0].description}</p>}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="bg-bg-subtle/60 text-xs text-fg-muted"><tr>
                    {["Version", "Status", "Imported", "Source", "Sections", "Controls", "Assessments", ""].map((h) => <th key={h} scope="col" className="whitespace-nowrap px-4 py-2 text-left font-medium">{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {versions.map((v) => (
                      <tr key={v.id} className="border-t border-border" data-testid={`framework-version-${v.id}`}>
                        <td className="px-4 py-2 font-medium">v{v.version_no}</td>
                        <td className="px-4 py-2"><StatusBadge status={v.status === "active" ? "approved" : v.status} label={v.status === "active" ? "Active" : v.status === "inactive" ? "Inactive" : undefined} /></td>
                        <td className="whitespace-nowrap px-4 py-2 text-fg-muted">{fmtDate(v.imported_at)}</td>
                        <td className="px-4 py-2">{v.source_document_id ? <Link className="inline-flex items-center gap-1 text-accent hover:underline" href={`/estate/evidence?document=${v.source_document_id}`}><FileText className="size-3.5" aria-hidden />{v.source_file}</Link> : <span className="text-fg-subtle">—</span>}</td>
                        <td className="px-4 py-2 tabular-nums">{v.sections}</td>
                        <td className="px-4 py-2 tabular-nums">{v.controls}</td>
                        <td className="px-4 py-2 tabular-nums">{v.assessments}</td>
                        <td className="px-4 py-2 text-right">
                          {isAdmin && (v.status === "active"
                            ? <Button size="sm" variant="ghost" disabled={busy === v.id} onClick={() => setStatus(v, "inactive")}>{busy === v.id && <Loader2 className="animate-spin" />}Deactivate</Button>
                            : <Button size="sm" variant="secondary" disabled={busy === v.id} onClick={() => setStatus(v, "active")}>{busy === v.id && <Loader2 className="animate-spin" />}Activate</Button>)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
