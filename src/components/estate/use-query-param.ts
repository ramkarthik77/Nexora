"use client";
import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** A URL search param as state (deep-linkable drawers such as ?entity=<id>). Requires a Suspense boundary. */
export function useQueryParam(name: string): [string | null, (v: string | null) => void] {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const value = sp.get(name);
  const set = React.useCallback((v: string | null) => {
    const next = new URLSearchParams(window.location.search);
    if (v == null || v === "") next.delete(name); else next.set(name, v);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [name, pathname, router]);
  return [value, set];
}

/** Debounced value for search inputs. */
export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = React.useState(value);
  React.useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** Update several search params in one navigation (e.g. close one drawer and open another). */
export function useQueryUpdater() {
  const router = useRouter();
  const pathname = usePathname();
  return React.useCallback((updates: Record<string, string | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(updates)) { if (v == null || v === "") next.delete(k); else next.set(k, v); }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [pathname, router]);
}
