"use client";
import * as React from "react";
import { Loader2, Search } from "lucide-react";
import { api } from "@/lib/use-api";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/inputs";
import { EntityIcon } from "@/components/estate/entity-meta";

export interface TargetHit { entityId: string; name: string; type: string; typeLabel: string; group: string; via?: string; key: string }

/** Search by domain, application, BAID, repository, CVE, integration or infrastructure component. */
export function TargetSearch({ onPick, autoFocus }: { onPick: (h: TargetHit) => void; autoFocus?: boolean }) {
  const [term, setTerm] = React.useState("");
  const [hits, setHits] = React.useState<TargetHit[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [cursor, setCursor] = React.useState(0);
  const listId = React.useId();
  React.useEffect(() => {
    if (!term.trim()) { setHits([]); setError(null); return; }
    setLoading(true);
    const t = setTimeout(() => {
      api<{ hits: TargetHit[] }>(`/api/investigations/targets?q=${encodeURIComponent(term)}`).then((r) => { setHits(r.hits); setError(null); setCursor(0); })
        .catch((e) => setError(e.message)).finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(t);
  }, [term]);
  const groups = React.useMemo(() => {
    const m = new Map<string, TargetHit[]>();
    for (const h of hits) m.set(h.group, [...(m.get(h.group) ?? []), h]);
    return [...m.entries()];
  }, [hits]);
  const flat = groups.flatMap(([, l]) => l);
  const pick = (h: TargetHit) => { onPick(h); setTerm(""); setHits([]); };
  return (
    <div className="relative">
      <div className="relative">
        {loading ? <Loader2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-fg-subtle" /> : <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />}
        <Input autoFocus={autoFocus} aria-label="Search investigation target" role="combobox" aria-expanded={flat.length > 0} aria-controls={listId} data-testid="target-search"
          value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Domain, application, BAID, repository, CVE, integration or infrastructure…" className="h-10 pl-9 text-sm"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, flat.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
            if (e.key === "Enter" && flat[cursor]) { e.preventDefault(); pick(flat[cursor]); }
            if (e.key === "Escape") setHits([]);
          }} />
      </div>
      {term.trim() && !loading && (
        <div id={listId} role="listbox" aria-label="Targets" className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-lg border border-border bg-panel p-1 shadow-xl">
          {error && <p className="px-2 py-2 text-sm text-critical">{error}</p>}
          {!error && flat.length === 0 && <p className="px-2 py-3 text-sm text-fg-muted">No matching entity. Try a domain, BAID, repository name or CVE id.</p>}
          {groups.map(([g, list]) => (
            <div key={g} role="group" aria-label={g}>
              <p className="px-2 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">{g}</p>
              {list.map((h) => {
                const i = flat.indexOf(h);
                return (
                  <button key={g + h.entityId + (h.via ?? "")} role="option" aria-selected={i === cursor} onMouseEnter={() => setCursor(i)} onClick={() => pick(h)} data-testid="target-hit"
                    className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm cursor-pointer", i === cursor && "bg-bg-subtle")}>
                    <EntityIcon type={h.type} className="text-fg-muted" /><span className="min-w-0 flex-1 truncate">{h.name}</span>
                    <span className="shrink-0 text-xs text-fg-subtle">{h.via ? `via ${h.via}` : h.typeLabel}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
