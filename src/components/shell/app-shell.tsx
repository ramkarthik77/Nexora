"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import { Menu, Search, Settings, X } from "lucide-react";
import { NAV } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { Logo, Wordmark } from "./logo";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu } from "./user-menu";
import { CommandPalette } from "./command-palette";
import { AssistantLauncher } from "@/components/assistant/assistant-panel";

export interface ShellUser { name: string; email: string; role: string; workspaceName: string }
export const UserContext = React.createContext<ShellUser | null>(null);
export const useShellUser = () => React.useContext(UserContext)!;

export function AppShell({ user, children }: { user: ShellUser; children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const active = NAV.find((a) => pathname.startsWith(`/${a.id}`));
  React.useEffect(() => setMobileOpen(false), [pathname]);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen((o) => !o); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sidebar = (
    <nav aria-label="Primary" className="flex h-full flex-col gap-1 px-2 py-3">
      {NAV.map((area) => {
        const isActive = active?.id === area.id;
        return (
          <div key={area.id}>
            <Link href={area.href} aria-current={isActive ? "page" : undefined} data-testid={`nav-area-${area.id}`}
              className={cn("flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors", isActive ? "text-fg" : "text-fg-muted hover:bg-bg-subtle hover:text-fg")}>
              <area.icon className={cn("size-4", isActive && "text-accent")} />{area.label}
            </Link>
            {isActive && (
              <motion.ul initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} transition={{ duration: 0.18 }} className="mb-1 ml-[19px] mt-0.5 border-l border-border pl-2.5">
                {area.items.map((item) => {
                  const on = pathname === item.href || (item.href !== area.items[0].href && pathname.startsWith(item.href));
                  return (
                    <li key={item.href}>
                      <Link href={item.href} aria-current={on ? "page" : undefined} className={cn("relative block rounded-md px-2 py-1 text-[13px] transition-colors", on ? "bg-accent-soft font-medium text-accent" : "text-fg-muted hover:text-fg")}>{item.label}</Link>
                    </li>
                  );
                })}
              </motion.ul>
            )}
          </div>
        );
      })}
      <div className="mt-auto border-t border-border pt-2">
        <Link href="/settings" className={cn("flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-fg-muted hover:bg-bg-subtle hover:text-fg", pathname.startsWith("/settings") && "bg-bg-subtle text-fg")}>
          <Settings className="size-4" /> Settings
        </Link>
      </div>
    </nav>
  );

  return (
    <UserContext.Provider value={user}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-panel focus:px-3 focus:py-2">Skip to content</a>
      <div className="flex min-h-screen">
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-bg-subtle/50 lg:flex">
          <div className="flex h-14 items-center gap-2.5 border-b border-border px-4">
            <Logo className="size-6" />
            <div className="min-w-0 leading-tight"><Wordmark className="text-[13px]" /><p className="truncate text-[11px] text-fg-subtle">{user.workspaceName}</p></div>
          </div>
          {sidebar}
        </aside>
        {mobileOpen && (
          <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
            <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
            <motion.aside initial={{ x: -260 }} animate={{ x: 0 }} className="absolute inset-y-0 left-0 w-64 border-r border-border bg-panel">
              <div className="flex h-14 items-center justify-between border-b border-border px-4">
                <div className="flex items-center gap-2"><Logo className="size-6" /><Wordmark className="text-[13px]" /></div>
                <button aria-label="Close navigation" onClick={() => setMobileOpen(false)} className="rounded p-1 hover:bg-bg-subtle"><X className="size-4" /></button>
              </div>
              {sidebar}
            </motion.aside>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-bg/80 px-3 backdrop-blur sm:px-5">
            <button aria-label="Open navigation" data-testid="open-navigation" onClick={() => setMobileOpen(true)} className="rounded-md p-1.5 hover:bg-bg-subtle lg:hidden"><Menu className="size-5" /></button>
            <button onClick={() => setPaletteOpen(true)} data-testid="global-search"
              className="flex h-8 w-full max-w-md items-center gap-2 rounded-md border border-border bg-panel px-2.5 text-sm text-fg-subtle hover:border-border-strong cursor-pointer">
              <Search className="size-3.5" /><span className="flex-1 text-left">Search estate, findings, controls…</span>
              <kbd className="hidden rounded border border-border px-1 font-mono text-[10px] sm:inline">⌘K</kbd>
            </button>
            <div className="ml-auto flex items-center gap-1">
              <AssistantLauncher />
              <ThemeToggle />
              <UserMenu user={user} />
            </div>
          </header>
          <main id="main" className="mx-auto w-full max-w-[1500px] flex-1 px-3 py-5 sm:px-6 sm:py-6">{children}</main>
        </div>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </UserContext.Provider>
  );
}
