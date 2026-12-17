"use client";
import * as React from "react";
import { KeyRound, Loader2, UserPlus } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/drawer";
import { Input, Label, Select } from "@/components/ui/inputs";
import { ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/estate/page-skeleton";
import { api, useApi } from "@/lib/use-api";
import { fmtRelative } from "@/lib/utils";
import { CodeBlock, Feedback, PermissionRequired, useRole } from "./common";

interface Member { id: string; email: string; name: string; disabled: boolean; role: string; joined_at: string; last_seen_at: string | null; workspaces: number }
const ROLES = ["admin", "analyst", "viewer"] as const;
const ROLE_HELP: Record<string, string> = { admin: "Full access including settings, users and evidence locations.", analyst: "Review, decide, generate reports and run analyses.", viewer: "Read-only access; can ask STRATUM and export existing reports." };

export function UsersView() {
  const { isAdmin } = useRole();
  if (!isAdmin) return <><PageHeader eyebrow="Settings" title="Users & access" /><PermissionRequired what="User and access management" /></>;
  return <UsersAdmin />;
}

function UsersAdmin() {
  const { data, error, loading, reload } = useApi<{ members: Member[]; me: string }>("/api/users");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<{ error?: string; success?: string }>({});
  const [invite, setInvite] = React.useState(false);
  const [form, setForm] = React.useState({ email: "", name: "", role: "viewer", password: "" });
  const [formError, setFormError] = React.useState<string | null>(null);
  const [created, setCreated] = React.useState<{ email: string; temporaryPassword: string | null } | null>(null);

  const update = async (m: Member, patch: { role?: string; disabled?: boolean }, label: string) => {
    setBusy(m.id); setMsg({});
    try { await api(`/api/users/${m.id}`, { method: "PATCH", json: patch }); setMsg({ success: `${m.name}: ${label}.` }); reload(); }
    catch (e) { setMsg({ error: (e as Error).message }); reload(); }
    finally { setBusy(null); }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy("form"); setFormError(null);
    try {
      const r = await api<{ email: string; temporaryPassword: string | null }>("/api/users", { method: "POST", json: { email: form.email, name: form.name, role: form.role, ...(form.password ? { password: form.password } : {}) } });
      setCreated(r); setForm({ email: "", name: "", role: "viewer", password: "" }); reload();
    } catch (err) { setFormError((err as Error).message); }
    finally { setBusy(null); }
  };

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;
  const admins = data.members.filter((m) => m.role === "admin" && !m.disabled).length;

  return (
    <div data-testid="settings-users">
      <PageHeader eyebrow="Settings" title="Users & access" description="Local accounts and their role in this workspace. The last active administrator cannot be demoted or disabled."
        actions={<Button size="sm" variant="primary" onClick={() => { setInvite(true); setCreated(null); setFormError(null); }} data-testid="invite-user"><UserPlus />Add user</Button>} />
      <Feedback error={msg.error} success={msg.success} />
      <Card className="mt-3 overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-bg-subtle/60 text-xs text-fg-muted"><tr>{["User", "Role", "Status", "Last active", ""].map((h) => <th key={h} scope="col" className="whitespace-nowrap px-4 py-2 text-left font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {data.members.map((m) => {
              const me = m.id === data.me;
              const lastAdmin = m.role === "admin" && !m.disabled && admins <= 1;
              return (
                <tr key={m.id} className="border-t border-border" data-testid={`member-${m.email}`}>
                  <td className="px-4 py-2.5"><p className="font-medium">{m.name}{me && <span className="ml-1.5 text-xs font-normal text-fg-subtle">(you)</span>}</p><p className="text-xs text-fg-muted">{m.email}</p></td>
                  <td className="px-4 py-2.5">
                    <Select aria-label={`Role for ${m.name}`} value={m.role} disabled={busy === m.id || lastAdmin} title={lastAdmin ? "The last active administrator cannot be demoted." : ROLE_HELP[m.role]}
                      onChange={(e) => update(m, { role: e.target.value }, `role changed to ${e.target.value}`)}>
                      {ROLES.map((r) => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
                    </Select>
                  </td>
                  <td className="px-4 py-2.5">{m.disabled ? <Badge tone="critical">Disabled</Badge> : <Badge tone="ok">Active</Badge>}{lastAdmin && <Badge tone="accent" className="ml-1">Last admin</Badge>}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-fg-muted">{m.last_seen_at ? fmtRelative(m.last_seen_at) : "Never"}</td>
                  <td className="px-4 py-2.5 text-right">
                    {!me && !lastAdmin && (
                      <Button size="sm" variant={m.disabled ? "secondary" : "ghost"} disabled={busy === m.id} onClick={() => update(m, { disabled: !m.disabled }, m.disabled ? "enabled" : "disabled and signed out")}>
                        {busy === m.id && <Loader2 className="animate-spin" />}{m.disabled ? "Enable" : "Disable"}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <dl className="mt-4 grid gap-2 text-xs text-fg-muted sm:grid-cols-3">{ROLES.map((r) => <div key={r} className="rounded-lg border border-border px-3 py-2"><dt className="font-medium text-fg">{r[0].toUpperCase() + r.slice(1)}</dt><dd>{ROLE_HELP[r]}</dd></div>)}</dl>

      <Drawer open={invite} onOpenChange={setInvite} title="Add user" description="Creates a local account (or adds an existing account) with a role in this workspace.">
        {created ? (
          <div className="space-y-3" data-testid="user-created">
            <Feedback success={`${created.email} was added.`} />
            {created.temporaryPassword ? (
              <>
                <p className="flex items-center gap-1.5 text-[13px] font-medium"><KeyRound className="size-4" aria-hidden />Temporary password — shown once</p>
                <CodeBlock label="Temporary password">{created.temporaryPassword}</CodeBlock>
                <p className="text-xs text-fg-muted">Share it through a secure channel. It is not stored in readable form and cannot be shown again.</p>
              </>
            ) : <p className="text-[13px] text-fg-muted">The account uses the password you set, or its existing password if it already existed.</p>}
            <div className="flex justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => setCreated(null)}>Add another</Button><Button size="sm" variant="primary" onClick={() => setInvite(false)}>Done</Button></div>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4" data-testid="user-form">
            <div><Label htmlFor="u-email">Email</Label><Input id="u-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" /></div>
            <div><Label htmlFor="u-name">Name</Label><Input id="u-name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div><Label htmlFor="u-role">Role</Label><Select id="u-role" className="w-full" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}</Select><p className="mt-1 text-[11px] text-fg-subtle">{ROLE_HELP[form.role]}</p></div>
            <div><Label htmlFor="u-pass">Initial password (optional)</Label><Input id="u-pass" type="password" minLength={12} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" aria-describedby="u-pass-help" /><p id="u-pass-help" className="mt-1 text-[11px] text-fg-subtle">At least 12 characters. Leave empty to generate a temporary password.</p></div>
            <Feedback error={formError} />
            <div className="flex justify-end gap-2"><Button type="button" size="sm" variant="ghost" onClick={() => setInvite(false)}>Cancel</Button><Button type="submit" size="sm" variant="primary" disabled={busy === "form"}>{busy === "form" && <Loader2 className="animate-spin" />}Add user</Button></div>
          </form>
        )}
      </Drawer>
    </div>
  );
}
