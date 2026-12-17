"use client";
import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/inputs";
import { api } from "@/lib/use-api";

export function LoginForm({ next }: { next: string }) {
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(null);
    try {
      await api("/api/auth/login", { method: "POST", json: { email: f.get("email"), password: f.get("password") } });
      window.location.href = next;
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="rounded-xl border border-border bg-panel p-5 shadow-sm">
      <div className="space-y-3">
        <div><Label htmlFor="email">Email</Label><Input id="email" name="email" type="email" autoComplete="username" required defaultValue="admin@stratum.local" /></div>
        <div><Label htmlFor="password">Password</Label><Input id="password" name="password" type="password" autoComplete="current-password" required /></div>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-critical">{error}</p>}
      <Button type="submit" variant="primary" className="mt-4 w-full" disabled={busy}>{busy && <Loader2 className="animate-spin" />}Sign in</Button>
      <p className="mt-3 text-xs text-fg-subtle">Demo accounts: admin@, analyst@, viewer@stratum.local — password from the README.</p>
    </form>
  );
}
