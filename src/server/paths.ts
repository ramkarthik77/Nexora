import fs from "node:fs";
import path from "node:path";
import { HttpError } from "./auth";

export function allowedRoots(): string[] {
  const raw = process.env.NEXORA_ALLOWED_ROOTS ?? path.join(process.cwd(), "estate");
  return raw.split(",").map((s) => s.trim()).filter(Boolean).map((p) => path.resolve(p));
}

/** Resolve a user-provided folder; reject anything outside the authorized roots (incl. symlink escapes). */
export function authorizeFolder(input: string): string {
  if (!input || typeof input !== "string") throw new HttpError(400, "Folder path is required.");
  const abs = path.resolve(input);
  const within = (candidate: string) => allowedRoots().some((root) => {
    let r = root; try { r = fs.realpathSync(root); } catch { /* root may not exist yet */ }
    return candidate === r || candidate.startsWith(r + path.sep) || candidate === root || candidate.startsWith(root + path.sep);
  });
  // Authorize BEFORE touching the filesystem so the response never reveals whether a path outside the roots exists.
  let real = abs;
  try { real = fs.realpathSync(abs); } catch { /* does not exist: judged by its literal path */ }
  if (!within(abs) || !within(real)) {
    throw new HttpError(403, `Access to ${input} is not authorized. Allowed roots: ${allowedRoots().join(", ")}. An administrator can change NEXORA_ALLOWED_ROOTS.`);
  }
  if (real === abs && !fs.existsSync(abs)) throw new HttpError(400, `Folder not found: ${input}`);
  if (!fs.statSync(real).isDirectory()) throw new HttpError(400, "Path is not a folder.");
  return real;
}

/** Ensure a file found during discovery is still inside the authorized root. */
export function isInside(root: string, file: string): boolean {
  try { const real = fs.realpathSync(file); return real === root || real.startsWith(root + path.sep); } catch { return false; }
}
