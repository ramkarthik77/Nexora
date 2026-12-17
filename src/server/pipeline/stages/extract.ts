// Stage 3 — Extract: run the applicable intelligence capabilities over each understood document and persist
// claims with source locators. Fingerprints make re-extraction idempotent (no duplicate claims, ever).
import { q, one, tx } from "../../db";
import type { ParsedDocument } from "../../ingest/types";
import { CAPABILITY_IMPLS } from "../../intelligence/capabilities";
import type { ClaimDraft, ExtractInput } from "../../intelligence/types";
import { sha256, stableStringify } from "../../intelligence/normalize";
import { CAPABILITIES } from "@/lib/domain";
import type { RunContext } from "../context";
import type { StageResult } from "../index";

export function claimFingerprint(workspaceId: string, versionId: string, c: ClaimDraft): string {
  return sha256([workspaceId, versionId, c.capability, c.subjectType, c.subjectKey, c.predicate, c.objectType ?? "", c.objectKey ?? "", stableStringify(c.value ?? null), stableStringify(c.locator)].join("\u0001"));
}

/** Run every capability whose applies() is true. Never throws: failures are recorded per capability. */
export function runCapabilities(input: ExtractInput) {
  const results: Record<string, { applied: boolean; claims: number; error?: string }> = {};
  const claims: ClaimDraft[] = [];
  for (const cap of CAPABILITY_IMPLS) {
    let applies = false;
    try { applies = cap.applies(input); } catch (e) { results[cap.id] = { applied: false, claims: 0, error: (e as Error).message }; continue; }
    if (!applies) { results[cap.id] = { applied: false, claims: 0 }; continue; }
    try {
      const out = cap.extract(input).filter((c) => c.subjectKey && c.predicate);
      claims.push(...out);
      results[cap.id] = { applied: true, claims: out.length };
    } catch (e) {
      results[cap.id] = { applied: true, claims: 0, error: (e as Error).message.slice(0, 300) };
    }
  }
  return { claims, results };
}

export async function extractStage(ctx: RunContext): Promise<StageResult> {
  const docs = await q<{ document_id: string; version_id: string; rel_path: string; file_name: string; classification: string | null }>(
    `select rd.document_id, rd.version_id, d.rel_path, d.file_name, d.classification from pipeline_run_documents rd join documents d on d.id = rd.document_id
      where rd.run_id = $1 and rd.process and rd.status = 'understood' order by d.rel_path`, [ctx.runId]);
  let i = 0;
  let inserted = 0;
  for (const d of docs) {
    await ctx.checkpoint({ documents: i++, of: docs.length, current: d.rel_path });
    inserted += await extractOne(ctx, d);
  }
  // Capability accounting for this run (from per-document checkpoints, so it survives restarts).
  const rows = await q<{ capabilities: Record<string, { applied: boolean; claims: number; error?: string }>; rel_path: string }>(
    `select rd.capabilities, d.rel_path from pipeline_run_documents rd join documents d on d.id = rd.document_id where rd.run_id = $1 and rd.status = 'extracted'`, [ctx.runId]);
  const per: Record<string, { docs: string[]; claims: number; errors: string[] }> = {};
  const selection: Record<string, string[]> = {};
  for (const r of rows) for (const [cap, v] of Object.entries(r.capabilities ?? {})) {
    per[cap] ??= { docs: [], claims: 0, errors: [] };
    if (v.applied) { per[cap].docs.push(r.rel_path); per[cap].claims += v.claims; (selection[r.rel_path] ??= []).push(cap); }
    if (v.error) per[cap].errors.push(`${r.rel_path}: ${v.error}`);
  }
  for (const cap of CAPABILITIES) {
    if (["self_assessment", "remediation_planning", "assessment_reporting"].includes(cap.id) && !per[cap.id]?.docs.length) continue; // recorded in Assess
    const p = per[cap.id] ?? { docs: [], claims: 0, errors: [] };
    const status = p.errors.length && !p.claims ? "failed" : p.docs.length ? "applied" : "not_applicable";
    await upsertCapabilityRun(ctx, cap.id, status, p.docs.length, { claims: p.claims, documents: p.docs.slice(0, 100), errors: p.errors.slice(0, 20) },
      status === "applied" ? `${p.claims} claims from ${p.docs.length} document(s)` : status === "failed" ? `Failed on ${p.errors.length} document(s)` : "No applicable content in the documents processed by this run");
  }
  await upsertCapabilityRun(ctx, "self_assessment", "applied", rows.length, { stage: "extract", selection }, `Selected capabilities for ${rows.length} document(s) by content`);
  const byCap = Object.fromEntries(Object.entries(per).filter(([, v]) => v.claims).map(([k, v]) => [k, v.claims]));
  // Large bulk loads leave planner statistics stale (nested loops over tens of thousands of rows in later stages).
  if (inserted > 2000) await q(`analyze claims, document_segments`);
  const total = await one<{ n: number }>(`select count(*)::int as n from claims where workspace_id = $1 and status not in ('superseded','rejected')`, [ctx.workspaceId]);
  const failed = Object.values(per).reduce((a, p) => a + p.errors.length, 0);
  return {
    stats: { documents: rows.length, claims_new: inserted, claims_by_capability: byCap, capabilities_applied: Object.values(per).filter((p) => p.docs.length).length, capability_failures: failed, active_claims_total: total?.n ?? 0 },
    message: `${inserted} new claims from ${rows.length} document(s) · ${Object.values(per).filter((p) => p.docs.length).length} capabilities applied${failed ? ` · ${failed} capability failures` : ""}`,
  };
}

export async function upsertCapabilityRun(ctx: { runId: string; workspaceId: string }, capability: string, status: string, inputs: number, outputs: Record<string, unknown>, message: string) {
  await q(`insert into capability_runs(workspace_id, run_id, capability, status, inputs, outputs, message) values ($1,$2,$3,$4,$5,$6,$7)
           on conflict (run_id, capability) do update set status = excluded.status, inputs = greatest(capability_runs.inputs, excluded.inputs),
             outputs = capability_runs.outputs || excluded.outputs, message = excluded.message`,
    [ctx.workspaceId, ctx.runId, capability, status, inputs, JSON.stringify(outputs), message]);
}

async function extractOne(ctx: RunContext, d: { document_id: string; version_id: string; rel_path: string; file_name: string; classification: string | null }): Promise<number> {
  const content = await one<{ content: ParsedDocument; topics: string[] }>(`select content, topics from document_content where version_id = $1`, [d.version_id]);
  if (!content) {
    await q(`update pipeline_run_documents set status = 'failed', message = 'Parsed content missing; re-run the build.' where run_id = $1 and document_id = $2`, [ctx.runId, d.document_id]);
    return 0;
  }
  const input: ExtractInput = { documentId: d.document_id, versionId: d.version_id, fileName: d.file_name, relPath: d.rel_path, classification: d.classification, topics: content.topics, parsed: content.content };
  const { claims, results } = runCapabilities(input);
  const segs = await q<{ id: string; locator: unknown }>(`select id, locator from document_segments where version_id = $1`, [d.version_id]);
  const segByLoc = new Map(segs.map((s) => [stableStringify(s.locator), s.id]));
  const seen = new Set<string>();
  const rows: { fp: string; c: ClaimDraft; seg: string | null }[] = [];
  for (const c of claims) {
    const fp = claimFingerprint(ctx.workspaceId, d.version_id, c);
    if (seen.has(fp)) continue;
    seen.add(fp);
    rows.push({ fp, c, seg: segByLoc.get(stableStringify(c.locator)) ?? null });
  }
  return tx(async (cl) => {
    let inserted = 0;
    const fresh = new Set<string>();
    const B = 400;
    for (let s = 0; s < rows.length; s += B) {
      const ch = rows.slice(s, s + B);
      const r = await cl.query(
        `insert into claims(workspace_id, run_id, document_id, version_id, segment_id, locator, capability, subject_type, subject_key, predicate, object_type, object_key, value, confidence, fingerprint, subject_name, object_name)
         select $1, $2, $3, $4, x.seg, x.loc, x.cap, x.st, x.sk, x.pred, x.ot, x.ok, x.val, x.conf, x.fp, x.sn, x.on_
           from unnest($5::uuid[], $6::jsonb[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[], $13::jsonb[], $14::real[], $15::text[], $16::text[], $17::text[])
             as x(seg, loc, cap, st, sk, pred, ot, ok, val, conf, fp, sn, on_)
         on conflict (workspace_id, fingerprint) do nothing returning fingerprint`,
        [ctx.workspaceId, ctx.runId, d.document_id, d.version_id,
          ch.map((x) => x.seg), ch.map((x) => JSON.stringify(x.c.locator)), ch.map((x) => x.c.capability), ch.map((x) => x.c.subjectType),
          ch.map((x) => x.c.subjectKey), ch.map((x) => x.c.predicate), ch.map((x) => x.c.objectType ?? null), ch.map((x) => x.c.objectKey ?? null),
          ch.map((x) => JSON.stringify(x.c.value ?? null)),
          ch.map((x) => x.c.confidence), ch.map((x) => x.fp), ch.map((x) => x.c.subjectName ?? null), ch.map((x) => x.c.objectName ?? null)]);
      inserted += r.rowCount ?? 0;
      for (const x of r.rows) fresh.add(x.fingerprint);
    }
    // Segments are rebuilt on every Understand pass; re-link existing claims of this version to the current segments
    // (by fingerprint through the unique index — no join on locators, which degrades to nested loops on fresh data).
    const relink = rows.filter((r) => r.seg && !fresh.has(r.fp)); // new claims were inserted with their segment
    for (let s = 0; s < relink.length; s += 2000) {
      const ch = relink.slice(s, s + 2000);
      await cl.query(
        `update claims c set segment_id = x.seg from unnest($2::text[], $3::uuid[]) as x(fp, seg)
          where c.workspace_id = $1 and c.fingerprint = x.fp and c.segment_id is distinct from x.seg`,
        [ctx.workspaceId, ch.map((r) => r.fp), ch.map((r) => r.seg)]);
    }
    // A previously-superseded version that became current again (file reverted): reactivate its claims.
    await cl.query(`update claims set status = 'proposed' where version_id = $1 and status = 'superseded' and reviewed_by is null and fingerprint in (select unnest($2::text[]))`, [d.version_id, rows.map((r) => r.fp)]);
    // Claims of this version no longer produced (extraction logic changed) are superseded, unless a human decided.
    await cl.query(`update claims set status = 'superseded' where version_id = $1 and reviewed_by is null and status <> 'superseded' and fingerprint not in (select unnest($2::text[]))`, [d.version_id, rows.map((r) => r.fp)]);
    // Human decisions carry over to identical assertions in the new version.
    await cl.query(
      `update claims n set status = o.status, reviewed_by = o.reviewed_by, reviewed_at = o.reviewed_at
         from claims o
        where n.version_id = $1 and o.document_id = $2 and o.version_id <> $1 and o.reviewed_by is not null and n.reviewed_by is null
          and o.capability = n.capability and o.subject_type = n.subject_type and o.subject_key = n.subject_key and o.predicate = n.predicate
          and coalesce(o.object_key,'') = coalesce(n.object_key,'') and coalesce(o.value,'null'::jsonb) = coalesce(n.value,'null'::jsonb)
          and o.status in ('confirmed','rejected')`, [d.version_id, d.document_id]);
    // Claims of superseded versions of this document.
    await cl.query(`update claims set status = 'superseded' where document_id = $1 and version_id <> $2 and status <> 'superseded'`, [d.document_id, d.version_id]);
    await cl.query(`update pipeline_run_documents set status = 'extracted', claims = $3, capabilities = $4, updated_at = now() where run_id = $1 and document_id = $2`,
      [ctx.runId, d.document_id, rows.length, JSON.stringify(results)]);
    return inserted;
  });
}
