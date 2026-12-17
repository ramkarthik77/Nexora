// Stage 2 — Understand: parse, redact secrets, flag untrusted instructions, classify by content, store segments.
import fs from "node:fs";
import path from "node:path";
import { q, one, tx } from "../../db";
import { parseFile } from "../../ingest/parse";
import type { ParsedDocument } from "../../ingest/types";
import { redactDocument, redactText } from "../../intelligence/redact";
import { isInside } from "../../paths";
import { scanDocument } from "../../intelligence/safety";
import { classifyDocument } from "../../intelligence/classify";
import { validateSkillPackage, looksLikeSkillPackage } from "../../intelligence/skill-package";
import { stableStringify } from "../../intelligence/normalize";
import type { RunContext } from "../context";
import type { StageResult } from "../index";

export async function understandStage(ctx: RunContext): Promise<StageResult> {
  const docs = await q<{ document_id: string; version_id: string; rel_path: string; file_name: string }>(
    `select rd.document_id, rd.version_id, d.rel_path, d.file_name from pipeline_run_documents rd join documents d on d.id = rd.document_id
      where rd.run_id = $1 and rd.process and rd.status = 'pending' order by d.rel_path`, [ctx.runId]);
  let i = 0;
  for (const d of docs) {
    await ctx.checkpoint({ documents: i++, of: docs.length, current: d.rel_path });
    await understandOne(ctx, d);
  }
  const counts = await q<{ status: string; n: number }>(`select status, count(*)::int as n from pipeline_run_documents where run_id = $1 group by status`, [ctx.runId]);
  const by = Object.fromEntries(counts.map((c) => [c.status, c.n]));
  const flags = await one<{ redacted_docs: number; redactions: number; untrusted_docs: number }>(
    `select count(*) filter (where jsonb_array_length(coalesce(dc.flags->'redactions','[]'::jsonb)) > 0)::int as redacted_docs,
            coalesce(sum((select coalesce(sum((r->>'count')::int),0) from jsonb_array_elements(coalesce(dc.flags->'redactions','[]'::jsonb)) r)),0)::int as redactions,
            count(*) filter (where jsonb_array_length(coalesce(dc.flags->'untrusted_instructions','[]'::jsonb)) > 0)::int as untrusted_docs
       from pipeline_run_documents rd join document_content dc on dc.version_id = rd.version_id where rd.run_id = $1 and rd.process`, [ctx.runId]);
  const topics = await q<{ classification: string; n: number }>(
    `select d.classification, count(*)::int as n from pipeline_run_documents rd join documents d on d.id = rd.document_id where rd.run_id = $1 and rd.process and d.classification is not null group by 1 order by 2 desc`, [ctx.runId]);
  const stats = {
    processed: docs.length,
    parsed: by.understood ?? 0,
    unsupported: by.unsupported ?? 0, encrypted: by.encrypted ?? 0, unreadable: by.unreadable ?? 0, empty: by.empty ?? 0,
    rejected: by.rejected ?? 0, failed: by.failed ?? 0, skipped_unchanged: by.skipped ?? 0, duplicates: by.duplicate ?? 0,
    documents_with_secrets_redacted: flags?.redacted_docs ?? 0, secrets_redacted: flags?.redactions ?? 0,
    untrusted_instruction_documents: flags?.untrusted_docs ?? 0,
    classifications: Object.fromEntries(topics.map((t) => [t.classification, t.n])),
  };
  const limited = stats.unsupported + stats.encrypted + stats.unreadable + stats.empty + stats.rejected + stats.failed;
  return { stats, message: `${stats.parsed} parsed${limited ? ` · ${limited} with explicit limitations` : ""}${stats.secrets_redacted ? ` · ${stats.secrets_redacted} secrets redacted` : ""}${stats.untrusted_instruction_documents ? ` · ${stats.untrusted_instruction_documents} with untrusted instructions flagged` : ""}` };
}

async function understandOne(ctx: RunContext, d: { document_id: string; version_id: string; rel_path: string; file_name: string }) {
  const abs = path.join(ctx.rootPath, d.rel_path);
  // Re-check containment right before reading: a file swapped for a symlink after Discover must not escape the root.
  if (!isInside(ctx.rootPath, abs)) {
    await setDocStatus(ctx, d, "rejected", `${d.rel_path} now resolves outside the authorized evidence folder (symbolic link or moved file) and was not read. Replace it with a regular file inside the folder and re-run.`);
    return;
  }
  let buf: Buffer;
  try { buf = fs.readFileSync(abs); } catch (e) {
    await setDocStatus(ctx, d, "unreadable", `The file could not be read from the evidence folder (${(e as NodeJS.ErrnoException).code ?? "error"}). Check permissions and re-run.`);
    return;
  }
  const result = await parseFile(buf, d.file_name);
  if (result.status !== "parsed") {
    await setDocStatus(ctx, d, result.status, result.message);
    return;
  }
  const { doc, redactions } = redactDocument(result.doc);
  const untrusted = scanDocument(doc);
  const cls = classifyDocument(doc, d.file_name);
  // Developer skill assessment packages are validated before their content is trusted as a package.
  let classification = cls.classification;
  let packageInfo: Record<string, unknown> | undefined;
  if (looksLikeSkillPackage(buf, d.file_name)) {
    const v = validateSkillPackage(buf);
    if (!v.ok) {
      await setDocStatus(ctx, d, "rejected", `Invalid developer skill assessment package: ${redactText(v.errors.join("; "))}. Fix the manifest and re-run the build.`);
      return;
    }
    classification = "skill_package";
    // Only manifest metadata is kept, and it is redacted like any other document text.
    const sm = v.summary!;
    packageInfo = { name: redactText(sm.name), version: redactText(sm.version), checks: sm.checks, maps: sm.maps.slice(0, 200).map((m) => redactText(m).slice(0, 64)) };
  }
  const flags = {
    redactions: redactions.map((r) => ({ type: r.type, count: r.count })),
    untrusted_instructions: untrusted.map((u) => ({ pattern: u.pattern, locator: u.locator, excerpt: u.excerpt })),
    ...(packageInfo ? { skill_package: packageInfo } : {}),
  };
  const untrustedKeys = new Set(untrusted.map((u) => stableStringify(u.locator)));
  await tx(async (c) => {
    await q(`delete from document_segments where version_id = $1`, [d.version_id], c);
    await insertSegments(c, ctx.workspaceId, d.version_id, doc, untrustedKeys);
    await q(`insert into document_content(version_id, workspace_id, content, topics, flags) values ($1,$2,$3,$4,$5)
             on conflict (version_id) do update set content = excluded.content, topics = excluded.topics, flags = excluded.flags, created_at = now()`,
      [d.version_id, ctx.workspaceId, JSON.stringify(doc), cls.topics, JSON.stringify(flags)], c);
    await q(`update document_versions set parsed = $2 where id = $1`, [d.version_id, JSON.stringify({ ...doc.summary, title: doc.title ?? null, scores: cls.scores })], c);
    const message = untrusted.length ? `Contains ${untrusted.length} instruction-like passage(s) treated as untrusted data and never acted on.` : null;
    await q(`update documents set processing_status = 'parsed', processing_message = $2, classification = $3, topics = $4, flags = $5 where id = $1`,
      [d.document_id, message, classification, cls.topics, JSON.stringify({ redactions: flags.redactions, untrusted_instructions: untrusted.length, ...(packageInfo ? { skill_package: packageInfo } : {}) })], c);
    await q(`update pipeline_run_documents set status = 'understood', message = $3, updated_at = now() where run_id = $1 and document_id = $2`, [ctx.runId, d.document_id, message], c);
  });
}

async function setDocStatus(ctx: RunContext, d: { document_id: string; version_id: string }, status: string, message: string) {
  await tx(async (c) => {
    await q(`update documents set processing_status = $2, processing_message = $3 where id = $1`, [d.document_id, status, message], c);
    await q(`delete from document_content where version_id = $1`, [d.version_id], c);
    await q(`update pipeline_run_documents set status = $3, message = $4, updated_at = now() where run_id = $1 and document_id = $2`, [ctx.runId, d.document_id, status, message], c);
  });
}

async function insertSegments(c: any, workspaceId: string, versionId: string, doc: ParsedDocument, untrusted: Set<string>) {
  const B = 500;
  for (let s = 0; s < doc.segments.length; s += B) {
    const chunk = doc.segments.slice(s, s + B);
    await q(
      `insert into document_segments(workspace_id, version_id, ordinal, kind, locator, text, data)
       select $1, $2, o, k, l, t, d from unnest($3::int[], $4::text[], $5::jsonb[], $6::text[], $7::jsonb[]) as x(o, k, l, t, d)`,
      [workspaceId, versionId,
        chunk.map((_, i) => s + i),
        chunk.map((g) => g.kind),
        chunk.map((g) => JSON.stringify(g.locator)),
        chunk.map((g) => g.text),
        chunk.map((g) => {
          const flagged = untrusted.has(stableStringify(g.locator));
          if (!g.data && !flagged) return null;
          return JSON.stringify(flagged ? { ...(g.data ?? {}), _untrusted: "instruction-like text; treated as data" } : g.data);
        })], c);
  }
}
