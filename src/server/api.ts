import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import { HttpError, requireUser, type SessionUser } from "./auth";
import type { Role } from "@/lib/domain";
import { log } from "./log";

type Handler<C> = (ctx: { user: SessionUser; req: Request; params: C }) => Promise<unknown>;

/** Wraps a route handler with authentication, role enforcement and uniform JSON errors. */
export function route<C = Record<string, string>>(min: Role, handler: Handler<C>) {
  return async (req: Request, ctx: { params: Promise<C> }) => {
    try {
      const user = await requireUser(min);
      if (req.method !== "GET" && req.method !== "HEAD") assertSameOrigin(req);
      const params = ctx?.params ? await ctx.params : ({} as C);
      assertIdParams(params);
      const out = await handler({ user, req, params });
      if (out instanceof Response) return out;
      return NextResponse.json(out ?? { ok: true });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every dynamic path segment named `id` or `…Id` must be a UUID: malformed ids are a client error (400), never a 500. */
function assertIdParams(params: unknown) {
  if (!params || typeof params !== "object") return;
  for (const [k, v] of Object.entries(params as Record<string, unknown>)) {
    if ((k === "id" || k.endsWith("Id")) && (typeof v !== "string" || !UUID_RE.test(v))) throw new HttpError(400, `Malformed identifier: ${k} must be a UUID.`);
  }
}

/** PostgreSQL errors caused by malformed client input (bad uuid/number/date text, out-of-range values). */
const PG_INPUT_ERRORS = new Set(["22P02", "22007", "22008", "22003", "22023"]);

export function errorResponse(e: unknown) {
  if (e instanceof HttpError) return NextResponse.json({ error: e.message, details: e.details }, { status: e.status });
  if (e instanceof ZodError) return NextResponse.json({ error: "Invalid request.", details: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  const code = (e as { code?: unknown })?.code;
  if (typeof code === "string" && PG_INPUT_ERRORS.has(code)) {
    log.warn("rejected malformed request value", { code, err: (e as Error)?.message });
    return NextResponse.json({ error: "Invalid request: a parameter has an invalid format." }, { status: 400 });
  }
  log.error("unhandled api error", { err: (e as Error)?.message, stack: (e as Error)?.stack });
  return NextResponse.json({ error: "Something went wrong. Try again; if it persists check the server logs." }, { status: 500 });
}

export async function body<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let json: unknown;
  try { json = await req.json(); } catch { throw new HttpError(400, "Request body must be JSON."); }
  return schema.parse(json);
}

/**
 * CSRF defence: mutating requests must come from the same origin. Browsers always send Origin (and Sec-Fetch-Site) on
 * cross-origin POST/PUT/PATCH/DELETE; requests with neither header are non-browser clients (tests, curl) that carry
 * the session cookie explicitly. The session cookie is also SameSite=Lax.
 */
export function assertSameOrigin(req: Request) {
  if (req.headers.get("sec-fetch-site") === "cross-site") throw new HttpError(403, "Cross-origin request rejected.");
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  let originHost: string | null = null;
  try { originHost = new URL(origin).host; } catch { originHost = null; } // e.g. "Origin: null" from sandboxed frames
  if (!host || !originHost || originHost !== host) throw new HttpError(403, "Cross-origin request rejected.");
}
