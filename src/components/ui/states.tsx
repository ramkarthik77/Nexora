"use client";
import * as React from "react";
import { AlertTriangle, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton rounded-md", className)} aria-hidden />;
}

export function EmptyState({ icon: Icon, title, description, action, className }: { icon?: React.ComponentType<{ className?: string }>; title: string; description: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-12 text-center", className)}>
      {Icon && <div className="mb-3 rounded-xl border border-border bg-bg-subtle p-3"><Icon className="size-5 text-fg-muted" /></div>}
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-fg-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry, className }: { message: string; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={cn("flex items-start gap-3 rounded-lg border border-critical/30 bg-critical/5 p-4 text-sm", className)}>
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-critical" />
      <div className="flex-1"><p className="font-medium text-fg">Something didn&apos;t load</p><p className="mt-0.5 text-fg-muted">{message}</p></div>
      {onRetry && <Button size="sm" onClick={onRetry}><RotateCw /> Retry</Button>}
    </div>
  );
}
