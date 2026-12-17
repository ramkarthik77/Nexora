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
      const out = await handler({ user, req, params });
      if (out instanceof Response) return out;
      return NextResponse.json(out ?? { ok: true });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function errorResponse(e: unknown) {
  if (e instanceof HttpError) return NextResponse.json({ error: e.message, details: e.details }, { status: e.status });
  if (e instanceof ZodError) return NextResponse.json({ error: "Invalid request.", details: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  log.error("unhandled api error", { err: (e as Error)?.message, stack: (e as Error)?.stack });
  return NextResponse.json({ error: "Something went wrong. Try again; if it persists check the server logs." }, { status: 500 });
}

export async function body<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let json: unknown;
  try { json = await req.json(); } catch { throw new HttpError(400, "Request body must be JSON."); }
  return schema.parse(json);
}

/** CSRF defence: mutating requests must come from the same origin. */
function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return; // non-browser clients (tests, curl) carry the session cookie explicitly
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!host || new URL(origin).host !== host) throw new HttpError(403, "Cross-origin request rejected.");
}
