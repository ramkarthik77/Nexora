/**
 * Post-login redirect target. Only same-origin absolute paths are allowed. Rejects protocol-relative URLs ("//x"),
 * backslash variants ("/\x", which browsers normalise to "//x"), control characters (browsers strip tab/CR/LF, so
 * "/\t/x" becomes "//x") and non-string values (repeated query parameters arrive as arrays).
 */
export function safeNext(next: unknown, fallback = "/overview"): string {
  if (typeof next !== "string" || next.length > 2000) return fallback;
  if (!next.startsWith("/") || next.startsWith("//")) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  return next;
}
