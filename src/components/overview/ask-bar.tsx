"use client";
import * as React from "react";
import { ArrowUp, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * "Ask STRATUM anything…" entry point. Contract with the assistant panel:
 * window.dispatchEvent(new CustomEvent('nexora:ask', { detail: { question, context } })) — the panel opens and asks.
 */
export function AskBar({ className, context }: { className?: string; context?: Record<string, unknown> }) {
  const [q, setQ] = React.useState("");
  const suggestions = ["Which applications depend on our shared Dispatcher?", "What critical risks need attention this week?", "Where is evidence missing?"];
  const ask = (question: string) => {
    const text = question.trim();
    if (!text) return;
    window.dispatchEvent(new CustomEvent("nexora:ask", { detail: { question: text, context: { page: "overview", ...context } } }));
    setQ("");
  };
  return (
    <div className={cn("rounded-xl border border-border bg-panel p-1.5 shadow-[0_1px_2px_hsl(var(--shadow)/0.04)] focus-within:border-accent/50 focus-within:ring-2 focus-within:ring-accent/15", className)}>
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="flex items-center gap-2 pl-2" role="search">
        <Sparkles className="size-4 shrink-0 text-accent" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} data-testid="ask-nexora-input" aria-label="Ask STRATUM anything about your estate"
          placeholder="Ask STRATUM anything about your estate…" className="h-9 min-w-0 flex-1 bg-transparent text-sm placeholder:text-fg-subtle focus:outline-none" />
        <button type="submit" disabled={!q.trim()} aria-label="Ask" className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-accent-fg transition-opacity disabled:opacity-40 cursor-pointer"><ArrowUp className="size-4" /></button>
      </form>
      <div className="flex gap-1.5 overflow-x-auto px-2 pb-1 pt-1.5 scrollbar-thin">
        {suggestions.map((s) => <button key={s} type="button" onClick={() => ask(s)} className="shrink-0 rounded-full border border-border px-2.5 py-1 text-xs text-fg-muted transition-colors hover:border-accent/40 hover:text-fg cursor-pointer">{s}</button>)}
      </div>
    </div>
  );
}
