// Calls App Router route handlers in-process with a real session cookie. Test files must mock next/headers:
//   vi.mock("next/headers", () => import("./fixtures/next-headers-mock"));
// so that cookies() (normally bound to the Next request context) reads the cookie set by callRoute().
import fs from "node:fs";
import path from "node:path";
import { SESSION_COOKIE } from "@/server/auth";

const API_DIR = path.resolve(__dirname, "../../../src/app/api");
export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type Method = (typeof METHODS)[number];

/** Every route module under src/app/api as { route: "/api/x/[id]", file }. */
export function routeFiles(): { route: string; file: string }[] {
  const out: { route: string; file: string }[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "route.ts") out.push({ route: "/api/" + path.relative(API_DIR, path.dirname(p)).split(path.sep).join("/"), file: p });
    }
  };
  walk(API_DIR);
  return out.sort((a, b) => a.route.localeCompare(b.route));
}

export function setSessionToken(token: string | null) { (globalThis as any).__nexoraTestToken = token; }

export interface CallOpts { token?: string | null; params?: Record<string, string>; body?: unknown; query?: string; headers?: Record<string, string> }

/** Invoke an exported handler (GET/POST/…) of a route module like Next would. Returns status and parsed JSON (if any). */
export async function callRoute(mod: Record<string, any>, method: Method, url: string, o: CallOpts = {}) {
  const handler = mod[method];
  if (typeof handler !== "function") throw new Error(`${url} has no ${method} handler`);
  setSessionToken(o.token ?? null);
  const headers: Record<string, string> = { host: "localhost", ...(o.headers ?? {}) };
  if (o.token) headers.cookie = `${SESSION_COOKIE}=${o.token}`;
  if (o.body !== undefined) headers["content-type"] = "application/json";
  const req = new Request(`http://localhost${url}${o.query ? `?${o.query}` : ""}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const res: Response = await handler(req, { params: Promise.resolve(o.params ?? {}) });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
}

/** Fill a route pattern's [param] segments. */
export function fill(route: string, params: Record<string, string>) {
  return route.replace(/\[(\w+)\]/g, (_, k) => params[k] ?? `:${k}`);
}
export function paramNames(route: string): string[] { return [...route.matchAll(/\[(\w+)\]/g)].map((m) => m[1]); }
