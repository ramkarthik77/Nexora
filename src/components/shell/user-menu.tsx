"use client";
import { DropdownMenu } from "radix-ui";
import { LogOut, Settings } from "lucide-react";
import Link from "next/link";
import type { ShellUser } from "./app-shell";

export function UserMenu({ user }: { user: ShellUser }) {
  const initials = user.name.split(" ").map((s) => s[0]).join("").slice(0, 2).toUpperCase();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger aria-label="Account menu" data-testid="user-menu" className="ml-1 grid size-8 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent cursor-pointer">{initials}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-56 rounded-lg border border-border bg-panel p-1 text-sm shadow-xl">
          <div className="px-2 py-1.5"><p className="font-medium">{user.name}</p><p className="text-xs text-fg-muted">{user.email}</p><p className="mt-1 text-[11px] uppercase tracking-wide text-fg-subtle">{user.role} · {user.workspaceName}</p></div>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item asChild><Link href="/settings" className="flex items-center gap-2 rounded px-2 py-1.5 outline-none data-[highlighted]:bg-bg-subtle"><Settings className="size-4" />Settings</Link></DropdownMenu.Item>
          <DropdownMenu.Item onSelect={async () => { await fetch("/api/auth/logout", { method: "POST" }); window.location.href = "/login"; }} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 outline-none data-[highlighted]:bg-bg-subtle"><LogOut className="size-4" />Sign out</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
