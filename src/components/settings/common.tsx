"use client";
import * as React from "react";
import { Lock } from "lucide-react";
import { useShellUser } from "@/components/shell/app-shell";
import { cn } from "@/lib/utils";

export function useRole() {
  const u = useShellUser();
  return { role: u?.role ?? "viewer", isAdmin: u?.role === "admin", isAnalyst: u?.role === "admin" || u?.role === "analyst" };
}

export function ReadOnlyNotice({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <div role="note" className={cn("mb-4 flex items-start gap-2 rounded-lg border border-border bg-bg-subtle/60 px-3 py-2 text-[13px] text-fg-muted", className)} data-testid="read-only-notice">
      <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{children ?? "You have read-only access. Changes on this page require the admin role."}</span>
    </div>
  );
}

export function PermissionRequired({ what }: { what: string }) {
  return (
    <div className="rounded-xl border border-border bg-panel px-6 py-12 text-center" data-testid="permission-required">
      <span className="mx-auto grid size-10 place-items-center rounded-full bg-bg-subtle"><Lock className="size-4 text-fg-muted" aria-hidden /></span>
      <h2 className="mt-3 text-sm font-semibold">Administrator access required</h2>
      <p className="mx-auto mt-1 max-w-md text-[13px] text-fg-muted">{what} is only available to workspace administrators. Ask an admin if you need access or a change.</p>
    </div>
  );
}

export function Feedback({ error, success }: { error?: string | null; success?: string | null }) {
  if (error) return <p role="alert" className="rounded-md border border-critical/30 bg-critical/10 px-2.5 py-2 text-xs text-critical">{error}</p>;
  if (success) return <p role="status" className="rounded-md border border-ok/30 bg-ok/10 px-2.5 py-2 text-xs text-ok">{success}</p>;
  return null;
}

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function CodeBlock({ children, label }: { children: string; label?: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <div className="relative">
      <pre aria-label={label} className="overflow-x-auto rounded-lg border border-border bg-bg-subtle px-3 py-2.5 pr-16 font-mono text-[12px] leading-relaxed text-fg scrollbar-thin">{children}</pre>
      <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(children); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard unavailable */ } }}
        className="absolute right-2 top-2 cursor-pointer rounded border border-border bg-panel px-1.5 py-0.5 text-[11px] text-fg-muted hover:text-fg">{copied ? "Copied" : "Copy"}</button>
    </div>
  );
}
