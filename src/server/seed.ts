import path from "node:path";
import { one, q, tx } from "./db";
import { hashPassword } from "./auth";

export const DEMO_PASSWORD = process.env.NEXORA_DEMO_PASSWORD ?? "nexora-demo-2027";

export const DEMO_USERS = [
  { email: "admin@stratum.local", name: "Avery Admin", role: "admin" },
  { email: "analyst@stratum.local", name: "Sam Analyst", role: "analyst" },
  { email: "viewer@stratum.local", name: "Vic Viewer", role: "viewer" },
] as const;

/** Default versioned policies for the shared assessment contracts (spec §16). Editable in Settings. */
export const DEFAULT_POLICIES = [
  { key: "cert-not-expired", contract: "certificates", name: "Certificates must not be expired", expected: { bucket_not_in: ["expired"] }, severity: "critical" },
  { key: "cert-renewal-window", contract: "certificates", name: "Certificates must have more than 30 days remaining", expected: { bucket_not_in: ["expired", "0-30"] }, severity: "high" },
  { key: "waf-enforced", contract: "waf", name: "Production WAF must be enforcing", expected: { mode_in: ["enforced"] }, severity: "high" },
  { key: "edge-tier-coverage", contract: "edge", name: "Publish and Preview tiers must be behind CDN and WAF", expected: { covered: true }, severity: "high" },
  { key: "monitoring-resolved", contract: "monitoring", name: "Monitors must have delivered and resolved alert evidence", expected: { lifecycle_in: ["resolved"] }, severity: "medium" },
  { key: "privileged-mfa", contract: "access", name: "Privileged accounts require MFA and an owner", expected: { mfa: true, owner_present: true }, severity: "high" },
  { key: "evidence-fresh", contract: "evidence", name: "Evidence must be reviewed within 365 days", expected: { max_age_days: 365 }, severity: "medium" },
] as const;

export async function seed(opts: { estatePath?: string } = {}) {
  const estatePath = path.resolve(opts.estatePath ?? path.join(process.cwd(), "estate"));
  return tx(async (c) => {
    const ws = await one<{ id: string }>(
      `insert into workspaces(slug, name, settings) values ('demo', 'Synthetic Enterprise', $1)
       on conflict (slug) do update set name = excluded.name returning id`,
      [JSON.stringify({ ai: { provider: "mock" }, retention: { auditDays: 730, snapshotDays: 365 }, backup: { schedule: "daily 02:00", target: "./var/backups" } })], c);
    const other = await one<{ id: string }>(
      `insert into workspaces(slug, name) values ('isolated', 'Isolated Business Unit') on conflict (slug) do update set name = excluded.name returning id`, [], c);
    const hash = hashPassword(DEMO_PASSWORD);
    for (const u of DEMO_USERS) {
      const user = await one<{ id: string }>(
        `insert into users(email, name, password_hash) values ($1,$2,$3)
         on conflict (email) do update set name = excluded.name returning id`, [u.email, u.name, hash], c);
      await q(`insert into memberships(workspace_id, user_id, role) values ($1,$2,$3) on conflict (workspace_id, user_id) do update set role = excluded.role`, [ws!.id, user!.id, u.role], c);
    }
    // A user who belongs only to the other workspace, for tenant isolation tests.
    const outsider = await one<{ id: string }>(
      `insert into users(email, name, password_hash) values ('outsider@stratum.local','Olive Outsider',$1)
       on conflict (email) do update set name = excluded.name returning id`, [hash], c);
    await q(`insert into memberships(workspace_id, user_id, role) values ($1,$2,'admin') on conflict do nothing`, [other!.id, outsider!.id], c);

    await q(`insert into evidence_roots(workspace_id, label, path) values ($1, 'Synthetic enterprise estate', $2) on conflict (workspace_id, path) do nothing`, [ws!.id, estatePath], c);
    for (const p of DEFAULT_POLICIES) {
      await q(`insert into control_policies(workspace_id, key, version, contract, name, expected, severity) values ($1,$2,1,$3,$4,$5,$6) on conflict do nothing`,
        [ws!.id, p.key, p.contract, p.name, JSON.stringify(p.expected), p.severity], c);
    }
    return { workspaceId: ws!.id, isolatedWorkspaceId: other!.id };
  });
}
