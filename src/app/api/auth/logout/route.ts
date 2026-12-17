import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { destroySession, SESSION_COOKIE, userFromToken } from "@/server/auth";
import { assertSameOrigin, errorResponse } from "@/server/api";
import { audit } from "@/server/audit";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req); // a cross-site page must not be able to sign the user out
    const jar = await cookies();
    const token = jar.get(SESSION_COOKIE)?.value;
    if (token) {
      const user = await userFromToken(token);
      await destroySession(token);
      if (user) await audit({ workspaceId: user.workspaceId, userId: user.id, action: "auth.logout" });
    }
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE);
    return res;
  } catch (e) { return errorResponse(e); }
}
