// Technical debt: imported from debt registers (refs TD-001…, original register id kept in source_ref) plus
// engineering-health heuristics (unsupported library versions, production pipelines without an enforced quality
// gate, repositories without tests or CI). Human edits (tech_debt_events with a user) are never overwritten.
import { one, q, tx } from "../../db";
import { auxRecords, ownerOf, type EstateData } from "./data";
import { UNSUPPORTED, compareVersions } from "../advisories";
import { appKey, compact, yesNo } from "../normalize";

interface DebtDraft {
  fingerprint: string; source: "register" | "heuristic"; sourceRef: string | null; area: string; title: string; description: string | null;
  owner: string | null; businessImpact: string | null; effort: string | null; priority: string; status: string; acceptance: string | null;
  entityId: string | null; claimId: string | null; dependsOnRefs: string[];
}

const AREAS: [RegExp, string][] = [
  [/depend|librar|package|supply/i, "dependencies"], [/test|qa\b/i, "testing"], [/ci|cd|pipeline|build|deploy/i, "ci_cd"],
  [/doc/i, "documentation"], [/perf|cach|latency/i, "performance"], [/resil|recover|backup|monitor|operat|reliab|alert/i, "reliability"],
  [/code|frontend|quality|refactor/i, "code_quality"], [/platform|moderni|migrat|upgrade/i, "platform_modernization"], [/edge|platform|integrat|architect|identity|govern|security/i, "architecture"],
];
export function debtArea(v: string): string { for (const [re, a] of AREAS) if (re.test(v)) return a; return "architecture"; }
export function debtPriority(v: string): string {
  const s = v.toLowerCase();
  if (/p0|critical|urgent/.test(s)) return "critical";
  if (/p1|high/.test(s)) return "high";
  if (/p3|p4|low/.test(s)) return "low";
  return "medium";
}
export function debtEffort(v: string): string | null {
  const s = v.trim().toUpperCase();
  if (!s) return null;
  if (s === "XS" || s === "S" || /^SMALL/.test(s)) return "S";
  if (s === "M" || /^MED/.test(s)) return "M";
  if (s === "L" || /^LARGE/.test(s)) return "L";
  if (s === "XL" || /^X+L/.test(s)) return "XL";
  const days = Number.parseFloat(s);
  if (!Number.isNaN(days)) return days <= 3 ? "S" : days <= 10 ? "M" : days <= 30 ? "L" : "XL";
  return null;
}
export function debtStatus(v: string): string {
  const s = v.toLowerCase();
  if (/progress|doing|started/.test(s)) return "in_progress";
  if (/plan|sched|backlog/.test(s)) return "planned";
  if (/done|closed|complete|resolved/.test(s)) return "done";
  if (/won.?t|reject|cancel/.test(s)) return "wont_fix";
  return "open";
}

export function debtDrafts(d: EstateData): DebtDraft[] {
  const out: DebtDraft[] = [];
  for (const r of auxRecords(d.auxClaims("tech_debt"))) {
    const a = r.attrs;
    const app = a.application ? d.byKey.get(`application|${appKey(String(a.application))}`) ?? d.byType("application").find((e) => compact(e.name) === compact(String(a.application))) : undefined;
    const doc = d.docs.get(r.documentId);
    out.push({
      fingerprint: `register|${doc?.rel_path ?? r.documentId}|${r.key}`, source: "register", sourceRef: a.source_ref ? String(a.source_ref) : null,
      area: debtArea(String(a.area ?? a.title ?? "")), title: String(a.title ?? r.name), description: a.description ? String(a.description) : null,
      owner: a.owner ? String(a.owner) : app ? ownerOf(d, app) : null, businessImpact: a.business_impact ? String(a.business_impact) : null,
      effort: debtEffort(String(a.effort ?? "")), priority: debtPriority(String(a.priority ?? "")), status: debtStatus(String(a.status ?? "")),
      acceptance: a.acceptance_criteria ? String(a.acceptance_criteria) : null, entityId: app?.id ?? null, claimId: r.claims[0]?.id ?? null,
      dependsOnRefs: String(a.depends_on ?? "").split(/[,;\s]+/).filter((x) => /\w+-?\d+/.test(x)),
    });
  }
  // Unsupported library versions.
  for (const lib of d.byType("library")) {
    const eco = String(lib.attributes.ecosystem ?? ""), pkg = String(lib.attributes.package ?? ""), ver = String(lib.attributes.version ?? "");
    const u = UNSUPPORTED.find((x) => x.ecosystem === eco && x.package === pkg && compareVersions(ver, x.below) < 0);
    if (!u) continue;
    const repos = d.inn(lib.id, "depends_on").map((x) => x.source);
    out.push({
      fingerprint: `heuristic|unsupported-library|${lib.key}`, source: "heuristic", sourceRef: null, area: "dependencies",
      title: `Replace unsupported ${pkg.split(":").pop()} ${ver}`, description: `${u.reason}. Declared in ${repos.map((r) => r.name).join(", ") || "a dependency manifest"}.`,
      owner: repos[0] ? ownerOf(d, repos[0]) : null, businessImpact: "Unsupported libraries receive no security fixes.", effort: "M", priority: "high", status: "open",
      acceptance: `No manifest declares ${pkg} ${ver}; the replacement is covered by regression tests.`, entityId: lib.id, claimId: d.claimsOf(lib.id, "version")[0]?.id ?? null, dependsOnRefs: [],
    });
  }
  // Production pipelines whose quality gate is not enforced.
  for (const app of d.byType("application")) {
    const gate = app.attributes.ci_quality_gate;
    if (gate === undefined || /^enforced$|^(true|yes)$/i.test(String(gate))) continue;
    out.push({
      fingerprint: `heuristic|quality-gate|${app.key}`, source: "heuristic", sourceRef: null, area: "ci_cd",
      title: `Enforce the production code-quality gate for ${app.name}`, description: `The production pipeline for ${app.name} reports its code-quality gate as "${gate}", so failing security rules can be overridden.`,
      owner: ownerOf(d, app), businessImpact: "Code that fails security quality rules can reach production.", effort: "S", priority: "high", status: "open",
      acceptance: "The production pipeline fails on quality-gate violations with no override.", entityId: app.id, claimId: d.claimsOf(app.id, "ci_quality_gate")[0]?.id ?? null, dependsOnRefs: [],
    });
  }
  // Repositories without automated tests / CI.
  for (const repo of d.byType("repository")) {
    if (yesNo(repo.attributes.has_tests) === false) out.push({
      fingerprint: `heuristic|no-tests|${repo.key}`, source: "heuristic", sourceRef: null, area: "testing",
      title: `Add automated tests to ${repo.name}`, description: `The repository inventory records no automated tests for ${repo.name}.`,
      owner: ownerOf(d, repo), businessImpact: "Changes ship without regression coverage.", effort: "M", priority: "medium", status: "open",
      acceptance: "CI runs an automated test suite on every change.", entityId: repo.id, claimId: d.claimsOf(repo.id, "has_tests")[0]?.id ?? null, dependsOnRefs: [],
    });
    if (repo.attributes.ci !== undefined && /^(none|no|n\/a|manual|-)$/i.test(String(repo.attributes.ci))) out.push({
      fingerprint: `heuristic|no-ci|${repo.key}`, source: "heuristic", sourceRef: null, area: "ci_cd",
      title: `Add a CI pipeline for ${repo.name}`, description: `No CI system is recorded for ${repo.name}.`,
      owner: ownerOf(d, repo), businessImpact: "Builds are not reproducible or gated.", effort: "S", priority: "medium", status: "open",
      acceptance: "Every change is built and checked by CI.", entityId: repo.id, claimId: d.claimsOf(repo.id, "ci")[0]?.id ?? null, dependsOnRefs: [],
    });
  }
  return out;
}

export async function persistDebt(workspaceId: string, drafts: DebtDraft[]) {
  return tx(async (c) => {
    await q(`select pg_advisory_xact_lock(hashtext($1))`, [`debt-ref:${workspaceId}`], c);
    const existing = new Map((await q<{ id: string; fingerprint: string; edited: boolean }>(
      `select t.id, t.fingerprint, exists (select 1 from tech_debt_events e where e.debt_id = t.id and e.user_id is not null) as edited from tech_debt t where t.workspace_id = $1`, [workspaceId], c)).map((r) => [r.fingerprint, r]));
    let next = (await one<{ n: number }>(`select coalesce(max(nullif(regexp_replace(ref, '\\D', '', 'g'), '')::int), 0) as n from tech_debt where workspace_id = $1 and ref like 'TD-%'`, [workspaceId], c))!.n;
    let created = 0, updated = 0;
    const idByRef = new Map<string, string>();
    for (const x of drafts) {
      const ex = existing.get(x.fingerprint);
      let id: string;
      if (ex) {
        id = ex.id;
        if (!ex.edited) {
          await q(`update tech_debt set area=$3, title=$4, description=$5, owner=$6, business_impact=$7, effort=$8, priority=$9, status=$10, acceptance_criteria=$11,
                     entity_id=coalesce($12, entity_id), claim_id=coalesce($13, claim_id), source_ref=$14, updated_at=now()
                   where id=$1 and workspace_id=$2 and (area,title,coalesce(description,''),coalesce(owner,''),coalesce(priority,''),status) is distinct from ($3,$4,coalesce($5,''),coalesce($6,''),$9,$10)`,
            [id, workspaceId, x.area, x.title, x.description, x.owner, x.businessImpact, x.effort, x.priority, x.status, x.acceptance, x.entityId, x.claimId, x.sourceRef], c);
          updated++;
        }
      } else {
        next += 1;
        const ref = `TD-${String(next).padStart(3, "0")}`;
        const r = await one<{ id: string }>(
          `insert into tech_debt(workspace_id, ref, area, title, description, owner, business_impact, effort, priority, status, acceptance_criteria, entity_id, claim_id, fingerprint, source_ref, source)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning id`,
          [workspaceId, ref, x.area, x.title, x.description, x.owner, x.businessImpact, x.effort, x.priority, x.status, x.acceptance, x.entityId, x.claimId, x.fingerprint, x.sourceRef, x.source], c);
        id = r!.id;
        await q(`insert into tech_debt_events(workspace_id, debt_id, event, to_status, changes) values ($1,$2,'created',$3,$4)`, [workspaceId, id, x.status, JSON.stringify({ source: x.source, source_ref: x.sourceRef })], c);
        created++;
      }
      if (x.sourceRef) idByRef.set(x.sourceRef.toLowerCase(), id);
    }
    // Register dependencies ("depends on TD-3") → uuid links.
    for (const x of drafts) {
      if (!x.dependsOnRefs.length || !x.sourceRef) continue;
      const deps = x.dependsOnRefs.map((r) => idByRef.get(r.toLowerCase())).filter(Boolean) as string[];
      if (deps.length) await q(`update tech_debt set depends_on = $2::uuid[] where id = $1 and depends_on = '{}'`, [idByRef.get(x.sourceRef.toLowerCase()), deps], c);
    }
    const total = await one<{ n: number; r: number; h: number }>(`select count(*)::int as n, count(*) filter (where source='register')::int as r, count(*) filter (where source='heuristic')::int as h from tech_debt where workspace_id = $1`, [workspaceId], c);
    return { debt_detected: drafts.length, debt_created: created, debt_refreshed: updated, debt_total: total!.n, debt_from_registers: total!.r, debt_from_heuristics: total!.h };
  });
}
