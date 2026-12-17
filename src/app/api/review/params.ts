export function page(req: Request) {
  const sp = new URL(req.url).searchParams;
  const n = (k: string, d: number, max: number) => { const v = Number(sp.get(k) ?? d); return Number.isFinite(v) ? Math.min(Math.max(Math.trunc(v), 0), max) : d; };
  return { limit: Math.max(n("limit", 100, 500), 1), offset: n("offset", 0, 1_000_000) };
}
