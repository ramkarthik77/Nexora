// Stand-in for next/headers in route-handler tests: cookies() returns the token set by fixtures/http.setSessionToken.
const SESSION_COOKIE = "nexora_session"; // = auth.SESSION_COOKIE (not imported: auth imports this mock)

export async function cookies() {
  const token: string | null = (globalThis as any).__nexoraTestToken ?? null;
  return {
    get: (name: string) => (name === SESSION_COOKIE && token ? { name, value: token } : undefined),
    set: () => undefined, delete: () => undefined, has: (name: string) => name === SESSION_COOKIE && !!token, getAll: () => (token ? [{ name: SESSION_COOKIE, value: token }] : []),
  };
}
export async function headers() { return new Headers(); }
