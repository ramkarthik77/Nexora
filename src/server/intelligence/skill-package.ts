// Developer skill assessment packages (§6/§27). A package is a JSON manifest declaring checks that map to
// framework controls. Packages are validated strictly; an invalid package is rejected with actionable errors
// and never executed (packages are declarative data — nothing in them is run).
import { z } from "zod";
import type { ParsedDocument } from "../ingest/types";

export const SKILL_PACKAGE_SCHEMA_ID = "nexora.skill-package/v1";
const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
const ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;

const check = z.object({
  id: z.string().min(1, "check id is required"),
  title: z.string().min(3, "check title must be at least 3 characters"),
  severity: z.enum(SEVERITIES, { message: `severity must be one of ${SEVERITIES.join(", ")}` }),
  appliesTo: z.union([z.string(), z.array(z.string())]).optional(),
  evidence: z.union([z.string(), z.array(z.string())]).optional(),
  maps: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)], { message: "maps must list at least one framework control id" }),
}).passthrough();

export const skillPackageSchema = z.object({
  schema: z.literal(SKILL_PACKAGE_SCHEMA_ID, { message: `schema must be "${SKILL_PACKAGE_SCHEMA_ID}"` }),
  name: z.string().regex(ID, "name must be lowercase letters, digits, '.', '_' or '-' (2-64 characters)"),
  displayName: z.string().min(3).optional(),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][\w.]+)?$/, "version must be semantic (e.g. 1.2.0)"),
  description: z.string().min(10, "description must explain what the package checks (at least 10 characters)"),
  author: z.string().min(2).optional(),
  compatibility: z.object({ platforms: z.array(z.string()).optional(), formats: z.array(z.string()).optional() }).passthrough().optional(),
  capabilities: z.array(z.string()).optional(),
  inputs: z.array(z.object({ id: z.string().min(1), description: z.string().optional(), required: z.boolean().optional() }).passthrough()).optional(),
  checks: z.array(check).min(1, "a package must declare at least one check"),
  outputs: z.array(z.unknown()).optional(),
}).passthrough().superRefine((p, ctx) => {
  const seen = new Set<string>();
  p.checks.forEach((c, i) => {
    if (seen.has(c.id)) ctx.addIssue({ code: "custom", path: ["checks", i, "id"], message: `duplicate check id "${c.id}"` });
    seen.add(c.id);
  });
  const inputIds = new Set((p.inputs ?? []).map((x) => x.id));
  if (inputIds.size) p.checks.forEach((c, i) => {
    for (const e of [c.evidence ?? []].flat()) if (!inputIds.has(e)) ctx.addIssue({ code: "custom", path: ["checks", i, "evidence"], message: `evidence "${e}" is not a declared input (declared: ${[...inputIds].join(", ")})` });
  });
});

export type SkillPackage = z.infer<typeof skillPackageSchema>;

/** A JSON document that declares itself (or is shaped like) a skill package. */
export function looksLikeSkillPackage(buf: Buffer, fileName: string): boolean {
  if (!/\.json$/i.test(fileName)) return false;
  const head = buf.subarray(0, 4096).toString("utf8");
  return /nexora\.skill-package|"schema"\s*:\s*"[^"]*skill-package/i.test(head) || (/skill-package/i.test(fileName) && /"checks"\s*:/.test(head));
}

export interface SkillValidation { ok: boolean; errors: string[]; summary?: { name: string; version: string; checks: number; maps: string[] } }

export function validateSkillPackage(buf: Buffer): SkillValidation {
  let json: unknown;
  try { json = JSON.parse(buf.toString("utf8")); } catch (e) { return { ok: false, errors: [`not valid JSON: ${(e as Error).message}`] }; }
  // Parsers may stringify booleans; normalise "true"/"false" before validating.
  const r = skillPackageSchema.safeParse(json);
  if (!r.success) {
    const errors = r.error.issues.slice(0, 12).map((i) => `${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`);
    return { ok: false, errors };
  }
  const maps = [...new Set(r.data.checks.flatMap((c) => [c.maps].flat().flatMap((m) => m.split(/\s*,\s*/))))];
  return { ok: true, errors: [], summary: { name: r.data.name, version: r.data.version, checks: r.data.checks.length, maps } };
}

/** Skill checks as parsed tables (used by self_assessment). */
export function skillChecksOf(doc: ParsedDocument) { return doc.tables.find((t) => /checks/i.test(t.name)); }
