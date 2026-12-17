"use client";
import * as React from "react";
import { Tooltip } from "radix-ui";
import { Info } from "lucide-react";

/** Small (i) trigger with an accessible tooltip — keyboard focusable, used to explain KPI formulas. */
export function InfoTip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={150}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button type="button" aria-label={label} className="rounded p-0.5 text-fg-subtle hover:text-fg focus-visible:text-fg cursor-help" onClick={(e) => e.preventDefault()}>
            <Info className="size-3.5" />
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content side="bottom" align="start" sideOffset={6} className="z-50 max-w-72 rounded-lg border border-border bg-panel-raised px-3 py-2 text-xs leading-relaxed text-fg shadow-xl">
            {children}
            <Tooltip.Arrow className="fill-[hsl(var(--border))]" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
