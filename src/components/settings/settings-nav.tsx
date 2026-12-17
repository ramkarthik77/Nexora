"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, Database, FolderTree, History, ListChecks, Scale, ServerCog, ShieldCheck, Users, type LucideIcon } from "lucide-react";
import { SETTINGS_NAV } from "@/lib/nav";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = {
  "/settings": FolderTree, "/settings/ai": Bot, "/settings/frameworks": ShieldCheck, "/settings/policies": Scale, "/settings/users": Users,
  "/settings/jobs": ListChecks, "/settings/audit": History, "/settings/data": Database, "/settings/system": ServerCog,
};

export function SettingsNav() {
  const pathname = usePathname();
  const ref = React.useRef<HTMLElement>(null);
  // On narrow screens the nav scrolls horizontally: keep the current page visible.
  React.useEffect(() => { ref.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "center" }); }, [pathname]);
  return (
    <nav ref={ref} aria-label="Settings" className="-mx-1 overflow-x-auto pb-1 lg:mx-0 lg:overflow-visible lg:pb-0" data-testid="settings-nav">
      <p className="mb-2 hidden px-2.5 text-xs font-medium uppercase tracking-wider text-fg-subtle lg:block">Settings</p>
      <ul className="flex gap-1 px-1 lg:flex-col lg:px-0">
        {SETTINGS_NAV.map((item) => {
          const active = pathname === item.href;
          const Icon = ICONS[item.href] ?? FolderTree;
          return (
            <li key={item.href} className="shrink-0">
              <Link href={item.href} aria-current={active ? "page" : undefined}
                className={cn("flex items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[13px] text-fg-muted transition-colors hover:bg-bg-subtle hover:text-fg",
                  active && "bg-bg-subtle font-medium text-fg ring-1 ring-border")}>
                <Icon className={cn("size-4", active && "text-accent")} aria-hidden />{item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
