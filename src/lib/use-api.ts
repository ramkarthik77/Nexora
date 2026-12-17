"use client";
import * as React from "react";

export class ApiError extends Error { constructor(public status: number, message: string, public details?: unknown) { super(message); } }

export async function api<T = any>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const text = await res.text();
  let data: any = null;
  // Non-JSON bodies (e.g. an HTML 404 page) are never surfaced verbatim as an error message.
  try { data = text ? JSON.parse(text) : null; } catch { data = res.ok ? { error: text } : { error: res.status === 404 ? "This service is not available (404). It may not be installed yet — try again shortly." : `Request failed (${res.status})` }; }
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`, data?.details);
  }
  return data as T;
}

/** Fetch JSON with loading/error state and a reload() for retry. Pass null to skip. */
export function useApi<T = any>(url: string | null, opts: { refreshMs?: number } = {}) {
  const [data, setData] = React.useState<T | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState<boolean>(!!url);
  const [tick, setTick] = React.useState(0);
  const reload = React.useCallback(() => setTick((t) => t + 1), []);
  React.useEffect(() => {
    if (!url) { setLoading(false); return; }
    let alive = true;
    setLoading((prev) => prev || data === null);
    api<T>(url).then((d) => { if (alive) { setData(d); setError(null); } }).catch((e) => { if (alive) setError(e.message); }).finally(() => alive && setLoading(false));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, tick]);
  React.useEffect(() => {
    if (!opts.refreshMs || !url) return;
    const t = setInterval(reload, opts.refreshMs);
    return () => clearInterval(t);
  }, [opts.refreshMs, url, reload]);
  return { data, error, loading, reload, setData };
}
