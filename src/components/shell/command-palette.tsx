"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import { Boxes, FileText, Loader2, Search, ShieldAlert, ListChecks, CornerDownLeft } from "lucide-react";
import { api } from "@/lib/use-api";
import { NAV } from "@/lib/nav";
import { cn } from "@/lib/utils";

const icons = { entity: Boxes, finding: ShieldAlert, control: ListChecks, document: FileText, page: CornerDownLeft } as const;
interface Hit { kind: keyof typeof icons; id: string; title: string; subtitle: string; href: string }

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [term, setTerm] = React.useState("");
  const [hits, setHits] = React.useState<Hit[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [cursor, setCursor] = React.useState(0);

  const pages: Hit[] = React.useMemo(() => NAV.flatMap((a) => a.items.map((i) => ({ kind: "page" as const, id: i.href, title: i.label, subtitle: a.label, href: i.href }))), []);
  const shown = term.trim() ? [...pages.filter((p) => p.title.toLowerCase().includes(term.toLowerCase())).slice(0, 3), ...hits] : pages;

  React.useEffect(() => {
    if (!term.trim()) { setHits([]); setError(null); return; }
    setLoading(true);
    const t = setTimeout(() => {
      api<{ hits: Hit[] }>(`/api/search?q=${encodeURIComponent(term)}`).then((r) => { setHits(r.hits); setError(null); }).catch((e) => setError(e.message)).finally(() => setLoading(false));
    }, 150);
    return () => clearTimeout(t);
  }, [term]);
  React.useEffect(() => setCursor(0), [term, hits.length]);
  React.useEffect(() => { if (!open) setTerm(""); }, [open]);

  const go = (h: Hit) => { onOpenChange(false); router.push(h.href); };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-[12vh] z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-panel shadow-2xl outline-none">
          <Dialog.Title className="sr-only">Search the estate</Dialog.Title>
          <Dialog.Description className="sr-only">Search applications, websites, infrastructure, findings, controls and documents.</Dialog.Description>
          <div className="flex items-center gap-2 border-b border-border px-3">
            {loading ? <Loader2 className="size-4 animate-spin text-fg-subtle" /> : <Search className="size-4 text-fg-subtle" />}
            <input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search applications, domains, CVEs, controls, documents…" aria-label="Search"
              data-testid="global-search-input"
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, shown.length - 1)); }
                if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
                if (e.key === "Enter" && shown[cursor]) go(shown[cursor]);
              }}
              className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-fg-subtle" />
          </div>
          <ul role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto p-1.5">
            {error && <li className="px-3 py-2 text-sm text-critical">{error}</li>}
            {!loading && term.trim() && shown.length === 0 && !error && <li className="px-3 py-6 text-center text-sm text-fg-muted">No matches. Try an application name, domain, BAID or CVE — or build intelligence first.</li>}
            {shown.map((h, i) => {
              const Icon = icons[h.kind];
              return (
                <li key={`${h.kind}-${h.id}`} role="option" aria-selected={i === cursor}>
                  <button onMouseEnter={() => setCursor(i)} onClick={() => go(h)} className={cn("flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-sm cursor-pointer", i === cursor && "bg-bg-subtle")}>
                    <Icon className="size-4 shrink-0 text-fg-subtle" />
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{h.title}</span><span className="block truncate text-xs text-fg-muted">{h.subtitle}</span></span>
                    <span className="text-[10px] uppercase tracking-wide text-fg-subtle">{h.kind}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
