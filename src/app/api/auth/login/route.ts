import { NextResponse } from "next/server";
import { z } from "zod";
import { login, SESSION_COOKIE } from "@/server/auth";
import { audit } from "@/server/audit";
import { errorResponse } from "@/server/api";

const schema = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) });

// Simple in-memory throttle against password guessing (per process).
const attempts = new Map<string, { n: number; until: number }>();

export async function POST(req: Request) {
  try {
    const { email, password } = schema.parse(await req.json().catch(() => ({})));
    const key = email.toLowerCase();
    const a = attempts.get(key);
    if (a && a.n >= 5 && a.until > Date.now()) return NextResponse.json({ error: "Too many attempts. Wait a minute and try again." }, { status: 429 });
    const result = await login(email, password);
    if (!result) {
      const n = (a && a.until > Date.now() ? a.n : 0) + 1;
      attempts.set(key, { n, until: Date.now() + 60_000 });
      await audit({ workspaceId: null, action: "auth.login_failed", details: { email: key } });
      return NextResponse.json({ error: "Email or password is incorrect." }, { status: 401 });
    }
    attempts.delete(key);
    await audit({ workspaceId: result.user.workspaceId, userId: result.user.id, action: "auth.login" });
    const res = NextResponse.json({ user: result.user });
    res.cookies.set(SESSION_COOKIE, result.token, { httpOnly: true, sameSite: "lax", secure: process.env.NEXORA_SECURE_COOKIES === "true", path: "/", maxAge: 12 * 3600 });
    return res;
  } catch (e) { return errorResponse(e); }
}
