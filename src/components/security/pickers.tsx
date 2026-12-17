"use client";
import * as React from "react";
import { Boxes, FileText, Loader2, Search } from "lucide-react";
import { api } from "@/lib/use-api";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/inputs";

interface Hit { kind: "entity" | "finding" | "control" | "document"; id: string; title: string; subtitle: string }

/** Search-as-you-type picker over the workspace search index, restricted to the given kinds. */
export function SearchPicker({ kinds, onPick, placeholder, label, testId }: { kinds: Hit["kind"][]; onPick: (h: { id: string; title: string; kind: Hit["kind"]; subtitle: string }) => void; placeholder: string; label: string; testId?: string }) {
  const [term, setTerm] = React.useState("");
  const [hits, setHits] = React.useState<Hit[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [cursor, setCursor] = React.useState(0);
  const listId = React.useId();
  React.useEffect(() => {
    if (!term.trim()) { setHits([]); return; }
    setLoading(true);
    const t = setTimeout(() => {
      api<{ hits: Hit[] }>(`/api/search?q=${encodeURIComponent(term)}`).then((r) => { setHits(r.hits.filter((h) => kinds.includes(h.kind))); setError(null); setCursor(0); })
        .catch((e) => setError(e.message)).finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(t);
  }, [term, kinds]);
  const pick = (h: Hit) => { onPick(h); setTerm(""); setHits([]); };
  return (
    <div className="relative">
      <div className="relative">
        {loading ? <Loader2 className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 animate-spin text-fg-subtle" /> : <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />}
        <Input aria-label={label} data-testid={testId} role="combobox" aria-expanded={hits.length > 0} aria-controls={listId} value={term} onChange={(e) => setTerm(e.target.value)} placeholder={placeholder} className="pl-8"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, hits.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
            if (e.key === "Enter" && hits[cursor]) { e.preventDefault(); pick(hits[cursor]); }
            if (e.key === "Escape") setHits([]);
          }} />
      </div>
      {(hits.length > 0 || error || (term.trim() && !loading)) && (
        <ul id={listId} role="listbox" aria-label={`${label} results`} className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-border bg-panel p-1 shadow-lg">
          {error && <li className="px-2 py-1.5 text-xs text-critical">{error}</li>}
          {!error && hits.length === 0 && <li className="px-2 py-1.5 text-xs text-fg-muted">No matches.</li>}
          {hits.map((h, i) => (
            <li key={h.kind + h.id} role="option" aria-selected={i === cursor}>
              <button type="button" onMouseEnter={() => setCursor(i)} onClick={() => pick(h)} className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm cursor-pointer", i === cursor && "bg-bg-subtle")}>
                {h.kind === "document" ? <FileText className="size-3.5 shrink-0 text-fg-muted" /> : <Boxes className="size-3.5 shrink-0 text-fg-muted" />}
                <span className="min-w-0 flex-1 truncate">{h.title}</span><span className="max-w-[45%] shrink-0 truncate text-xs text-fg-subtle">{h.subtitle}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const DOC_KINDS: Hit["kind"][] = ["document"];
const ENTITY_KINDS: Hit["kind"][] = ["entity"];
export function DocumentPicker({ onPick }: { onPick: (d: { id: string; title: string }) => void }) {
  return <SearchPicker kinds={DOC_KINDS} onPick={onPick} label="Find an evidence document" placeholder="Search evidence documents…" testId="document-picker" />;
}
export function EntityPicker({ onPick, placeholder = "Search estate entities…" }: { onPick: (e: { id: string; title: string; subtitle: string }) => void; placeholder?: string }) {
  return <SearchPicker kinds={ENTITY_KINDS} onPick={onPick} label="Find an entity" placeholder={placeholder} testId="entity-picker" />;
}
