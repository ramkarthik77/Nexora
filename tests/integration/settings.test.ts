import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q, closePool } from "@/server/db";
import { login } from "@/server/auth";
import {
  applyRetention, createMember, createPolicyVersion, listMembers, listPolicies, PolicyVersionSchema, queryAudit, AuditQuerySchema, retryJob,
  setFrameworkVersionStatus, setPolicyActive, systemHealth, updateMember, updateRetention, RetentionSchema, listFrameworkVersions, jobStatus,
} from "@/server/settings";
import { aiInfo, updateAiSettings, providerHealth } from "@/server/ai/admin";
import { buildFixture, dropFixture, type EFixture } from "./fixtures/agent-e";

let f: EFixture;
beforeAll(async () => { f = await buildFixture(); });
afterAll(async () => { if (f) await dropFixture(f); await closePool(); });

describe("settings & administration", () => {
  it("forbids non-admins from administrative actions", async () => {
    for (const who of [f.analyst, f.viewer]) {
      await expect(listMembers(who)).rejects.toMatchObject({ status: 403 });
      await expect(createMember(who, { email: `x-${f.tag}@e-test.local`, name: "X", role: "viewer" })).rejects.toMatchObject({ status: 403 });
      await expect(updateMember(who, f.viewer.id, { role: "admin" })).rejects.toMatchObject({ status: 403 });
      await expect(createPolicyVersion(who, PolicyVersionSchema.parse({ key: "cert-not-expired", name: "xyz", contract: "certificates", severity: "high", expected: { bucket_not_in: ["expired"] } }))).rejects.toMatchObject({ status: 403 });
      await expect(queryAudit(who, AuditQuerySchema.parse({}))).rejects.toMatchObject({ status: 403 });
      await expect(updateRetention(who, { auditDays: 730, snapshotDays: 365, conversationDays: 90 })).rejects.toMatchObject({ status: 403 });
      await expect(setFrameworkVersionStatus(who, f.frameworkVersionId, "inactive")).rejects.toMatchObject({ status: 403 });
      await expect(updateAiSettings(who, { provider: "mock", fallbackToMock: true })).rejects.toMatchObject({ status: 403 });
    }
  });

  it("creates local users with a role, changes roles, disables, and protects the last admin", async () => {
    const created = await createMember(f.admin, { email: `New-User-${f.tag}@e-test.local`, name: "New User", role: "viewer" });
    expect(created.temporaryPassword).toBeTruthy();
    const session = await login(`new-user-${f.tag}@e-test.local`, created.temporaryPassword!);
    expect(session?.user.role).toBe("viewer");
    await expect(createMember(f.admin, { email: `new-user-${f.tag}@e-test.local`, name: "Dup", role: "viewer" })).rejects.toMatchObject({ status: 409 });
    await updateMember(f.admin, created.id, { role: "analyst" });
    expect((await listMembers(f.admin)).find((m) => m.id === created.id)!.role).toBe("analyst");
    await updateMember(f.admin, created.id, { disabled: true });
    expect(await q(`select 1 from sessions where user_id = $1`, [created.id])).toHaveLength(0);
    expect(await login(`new-user-${f.tag}@e-test.local`, created.temporaryPassword!)).toBeNull();
    // Last admin protection.
    await expect(updateMember(f.admin, f.admin.id, { role: "analyst" })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/last active administrator/) });
    await expect(updateMember(f.admin, f.admin.id, { disabled: true })).rejects.toMatchObject({ status: 409 });
    await updateMember(f.admin, f.analyst.id, { role: "admin" });
    await updateMember(f.admin, f.admin.id, { role: "analyst" }); // now allowed: another admin exists
    const promoted = { ...f.analyst, role: "admin" as const };
    await expect(updateMember(promoted, promoted.id, { role: "viewer" })).rejects.toMatchObject({ status: 409 });
    await updateMember(promoted, f.admin.id, { role: "admin" });
    await updateMember(f.admin, f.analyst.id, { role: "analyst" });
    // Cross-workspace: cannot manage a user from another workspace.
    await expect(updateMember(f.admin, f.outsider.id, { role: "viewer" })).rejects.toMatchObject({ status: 404 });
    const actions = (await q(`select action from audit_log where workspace_id = $1 and action like 'user.%'`, [f.ws])).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["user.added", "user.role_changed", "user.disabled"]));
  });

  it("versions policies without editing history", async () => {
    const [v1] = await listPolicies(f.ws);
    const v1Expected = JSON.stringify(v1.expected);
    const r = await createPolicyVersion(f.admin, PolicyVersionSchema.parse({ key: "cert-not-expired", name: "Certificates must not be expired or expiring within 30 days", contract: "certificates", severity: "critical", expected: { bucket_not_in: ["expired", "0-30"] } }));
    expect(r.version).toBe(2);
    const all = await listPolicies(f.ws);
    const old = all.find((p) => p.id === v1.id)!;
    expect(JSON.stringify(old.expected)).toBe(v1Expected); // history unchanged
    expect(old.active).toBe(false);
    expect(all.find((p) => p.id === r.id)!.active).toBe(true);
    await setPolicyActive(f.admin, v1.id, true);
    const after = await listPolicies(f.ws);
    expect(after.filter((p) => p.key === "cert-not-expired" && p.active).map((p) => p.version)).toEqual([1]);
    await setPolicyActive(f.admin, v1.id, false);
    expect((await listPolicies(f.ws)).filter((p) => p.active)).toHaveLength(0);
    expect(() => PolicyVersionSchema.parse({ key: "cert-not-expired", name: "bad", contract: "certificates", severity: "high", expected: { bucket_not_in: ["soon"] } })).toThrow();
    expect(() => PolicyVersionSchema.parse({ key: "cert-not-expired", name: "bad", contract: "certificates", severity: "high", expected: { evil: true } })).toThrow();
    expect(() => PolicyVersionSchema.parse({ key: "cert-not-expired", name: "bad", contract: "certificates", severity: "high", expected: {} })).toThrow();
    await expect(createPolicyVersion(f.admin, PolicyVersionSchema.parse({ key: "cert-not-expired", name: "Wrong contract", contract: "waf", severity: "high", expected: { mode_in: ["enforced"] } }))).rejects.toMatchObject({ status: 400 });
    await expect(setPolicyActive(f.outsider, v1.id, true)).rejects.toMatchObject({ status: 404 });
  });

  it("deactivates framework versions and refuses unapproved AI providers", async () => {
    await setFrameworkVersionStatus(f.admin, f.frameworkVersionId, "inactive");
    expect((await listFrameworkVersions(f.ws))[0].status).toBe("inactive");
    await setFrameworkVersionStatus(f.admin, f.frameworkVersionId, "active");
    await expect(setFrameworkVersionStatus(f.outsider, f.frameworkVersionId, "inactive")).rejects.toMatchObject({ status: 404 });
    const prev = process.env.NEXORA_AI_PROVIDER_APPROVED;
    delete process.env.NEXORA_AI_PROVIDER_APPROVED;
    await expect(updateAiSettings(f.admin, { provider: "anthropic", fallbackToMock: false })).rejects.toMatchObject({ status: 403, message: expect.stringMatching(/not approved/i) });
    expect((await aiInfo(f.ws)).current).toBe("mock");
    const h = await providerHealth(f.admin, "anthropic");
    expect(h.ok).toBe(false);
    expect((await providerHealth(f.admin, "mock")).ok).toBe(true);
    const updated = await updateAiSettings(f.admin, { provider: "mock", fallbackToMock: true });
    expect(updated.fallbackToMock).toBe(true);
    if (prev) process.env.NEXORA_AI_PROVIDER_APPROVED = prev;
  });

  it("filters and paginates the audit log; retention and jobs are workspace-scoped", async () => {
    const all = await queryAudit(f.admin, AuditQuerySchema.parse({ pageSize: "10" }));
    expect(all.total).toBeGreaterThan(5);
    expect(all.rows.length).toBe(10);
    const page2 = await queryAudit(f.admin, AuditQuerySchema.parse({ pageSize: "10", page: "2" }));
    expect(page2.rows[0].id).not.toBe(all.rows[0].id);
    const filtered = await queryAudit(f.admin, AuditQuerySchema.parse({ action: "user.role_changed" }));
    expect(filtered.rows.every((r) => r.action === "user.role_changed")).toBe(true);
    expect((await queryAudit(f.outsider, AuditQuerySchema.parse({}))).rows.some((r) => r.action === "user.role_changed")).toBe(false);
    expect(() => RetentionSchema.parse({ auditDays: 30, snapshotDays: 30, conversationDays: 30 })).toThrow(/365/);
    await updateRetention(f.admin, { auditDays: 730, snapshotDays: 7, conversationDays: 1 });
    await q(`insert into report_snapshots(workspace_id, kind, title, data, created_at) values ($1,'audit','old','{}', now() - interval '30 days')`, [f.ws]);
    const applied = await applyRetention(f.admin);
    expect(applied.snapshots).toBe(1);
    const job = await q<{ id: string }>(`insert into jobs(workspace_id, kind, status, last_error) values ($1,'pipeline.run','failed','boom') returning id`, [f.ws]);
    await retryJob(f.admin, job[0].id);
    expect((await q(`select status, attempts from jobs where id = $1`, [job[0].id]))[0]).toMatchObject({ status: "queued", attempts: 0 });
    await expect(retryJob(f.admin, job[0].id)).rejects.toMatchObject({ status: 409 });
    await expect(retryJob(f.outsider, job[0].id)).rejects.toMatchObject({ status: 404 });
    expect((await jobStatus(f.ws)).jobs.some((j) => j.id === job[0].id)).toBe(true);
    await q(`delete from jobs where id = $1`, [job[0].id]);
  });

  it("reports system health", async () => {
    const h = await systemHealth();
    expect(h.database.ok).toBe(true);
    expect(h.migrations.applied).toContain("001_core.sql");
    expect(h.version).toMatch(/\d+\.\d+\.\d+/);
  });
});
