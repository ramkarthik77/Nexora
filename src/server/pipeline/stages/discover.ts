// Stage 1 — Discover: recursive walk of the authorized root, hashing, versioning, duplicate and change detection.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { q, one, tx } from "../../db";
import { isInside } from "../../paths";
import { detectFormat } from "../../ingest/parse";
import type { RunContext } from "../context";
import type { StageResult } from "../index";

const IGNORED = /^(\.DS_Store|Thumbs\.db|desktop\.ini|~\$.*|\..*)$/;
const MAX_FILES = 20000;

interface Found { rel: string; abs: string; size: number; mtime: Date; hash: string }

function formatOf(file: string, buf: Buffer): string {
  const f = detectFormat(file, buf);
  if (f === "ole-encrypted" || f === "ole" || f === "archive" || f === "binary") return f === "binary" ? "unknown" : f;
  return f;
}

export async function walk(root: string, report: { symlinkEscapes: string[]; unreadable: string[]; ignored: number }): Promise<{ rel: string; abs: string }[]> {
  const out: { rel: string; abs: string }[] = [];
  const stack = [root];
  const seenDirs = new Set<string>();
  while (stack.length) {
    const dir = stack.pop()!;
    let real: string;
    try { real = fs.realpathSync(dir); } catch { report.unreadable.push(path.relative(root, dir)); continue; }
    if (seenDirs.has(real)) continue;
    seenDirs.add(real);
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { report.unreadable.push(path.relative(root, dir) || "."); continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join("/");
      if (IGNORED.test(e.name)) { report.ignored++; continue; }
      // Symlinks (and anything else) must resolve inside the authorized root.
      if (!isInside(root, abs)) { report.symlinkEscapes.push(rel); continue; }
      let st: fs.Stats;
      try { st = fs.statSync(abs); } catch { report.unreadable.push(rel); continue; }
      if (st.isDirectory()) stack.push(abs);
      else if (st.isFile()) { out.push({ rel, abs }); if (out.length >= MAX_FILES) return out; }
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

export async function discoverStage(ctx: RunContext): Promise<StageResult> {
  const report = { symlinkEscapes: [] as string[], unreadable: [] as string[], ignored: 0 };
  const files = await walk(ctx.rootPath, report);
  const stats = { files_discovered: files.length, new: 0, changed: 0, unchanged: 0, restored: 0, missing: 0, duplicates: 0, to_process: 0, unreadable_files: report.unreadable.length, symlink_escapes: report.symlinkEscapes.length, ignored_system_files: report.ignored, bytes: 0 };

  // Idempotent re-entry: forget per-document state from a previous attempt of this stage.
  await q(`delete from pipeline_run_documents where run_id = $1`, [ctx.runId]);
  const seen = new Set<string>();
  let i = 0;
  for (const f of files) {
    if (i++ % 10 === 0) await ctx.checkpoint({ files: i, of: files.length });
    let buf: Buffer;
    let st: fs.Stats;
    try { buf = fs.readFileSync(f.abs); st = fs.statSync(f.abs); } catch { report.unreadable.push(f.rel); stats.unreadable_files++; continue; }
    const found: Found = { rel: f.rel, abs: f.abs, size: st.size, mtime: st.mtime, hash: crypto.createHash("sha256").update(buf).digest("hex") };
    stats.bytes += found.size;
    const format = formatOf(f.rel, buf);
    const change = await tx(async (c) => {
      const existing = await one<any>(
        `select d.id, d.status, d.current_version_id, v.content_hash from documents d left join document_versions v on v.id = d.current_version_id
          where d.workspace_id = $1 and d.root_id = $2 and d.rel_path = $3 for update of d`, [ctx.workspaceId, ctx.rootId, f.rel], c);
      if (!existing) {
        const d = await one<{ id: string }>(
          `insert into documents(workspace_id, root_id, rel_path, file_name, format, status, processing_status) values ($1,$2,$3,$4,$5,'active','pending') returning id`,
          [ctx.workspaceId, ctx.rootId, f.rel, path.basename(f.rel), format], c);
        const v = await one<{ id: string }>(
          `insert into document_versions(workspace_id, document_id, version_no, content_hash, size_bytes, modified_at) values ($1,$2,1,$3,$4,$5) returning id`,
          [ctx.workspaceId, d!.id, found.hash, found.size, found.mtime], c);
        await q(`update documents set current_version_id = $2 where id = $1`, [d!.id, v!.id], c);
        return { id: d!.id, versionId: v!.id, change: "new" };
      }
      if (existing.content_hash === found.hash) {
        const wasMissing = existing.status === "missing";
        await q(`update documents set last_seen_at = now(), status = 'active', format = $2 where id = $1`, [existing.id, format], c);
        return { id: existing.id, versionId: existing.current_version_id, change: wasMissing ? "restored" : "unchanged" };
      }
      // Content changed: new version (or re-point to an identical historical version). History is preserved.
      let v = await one<{ id: string }>(`select id from document_versions where document_id = $1 and content_hash = $2`, [existing.id, found.hash], c);
      if (!v) {
        v = await one<{ id: string }>(
          `insert into document_versions(workspace_id, document_id, version_no, content_hash, size_bytes, modified_at)
           values ($1,$2,(select coalesce(max(version_no),0)+1 from document_versions where document_id = $2),$3,$4,$5) returning id`,
          [ctx.workspaceId, existing.id, found.hash, found.size, found.mtime], c);
      }
      await q(`update documents set current_version_id = $2, last_seen_at = now(), status = 'active', format = $3, processing_status = 'pending', processing_message = null, duplicate_of = null where id = $1`, [existing.id, v!.id, format], c);
      return { id: existing.id, versionId: v!.id, change: "changed" };
    });
    seen.add(change.id);
    (stats as any)[change.change]++;
    await q(`insert into pipeline_run_documents(run_id, workspace_id, document_id, version_id, change) values ($1,$2,$3,$4,$5)
             on conflict (run_id, document_id) do update set version_id = excluded.version_id, change = excluded.change`,
      [ctx.runId, ctx.workspaceId, change.id, change.versionId, change.change]);
  }

  // Documents that disappeared from the folder: keep history, mark missing, supersede their claims.
  const gone = await q<{ id: string }>(
    `select id from documents where workspace_id = $1 and root_id = $2 and status <> 'missing' and id not in (select unnest($3::uuid[]))`,
    [ctx.workspaceId, ctx.rootId, [...seen]]);
  for (const g of gone) {
    await tx(async (c) => {
      await q(`update documents set status = 'missing', processing_message = 'File no longer present in the evidence folder; history retained.' where id = $1`, [g.id], c);
      await q(`update claims set status = 'superseded' where document_id = $1 and status in ('proposed','conflicting') and reviewed_by is null`, [g.id], c);
      await q(`insert into pipeline_run_documents(run_id, workspace_id, document_id, change, status, message) values ($1,$2,$3,'missing','missing','No longer present in the folder') on conflict do nothing`, [ctx.runId, ctx.workspaceId, g.id], c);
    });
    stats.missing++;
  }

  // Exact duplicates (same content hash as another active document): never extracted twice.
  const dups = await q<{ id: string; canonical: string }>(
    `with cur as (
       select d.id, d.rel_path, d.first_seen_at, v.content_hash from documents d join document_versions v on v.id = d.current_version_id
        where d.workspace_id = $1 and d.status = 'active'),
     ranked as (select id, content_hash, first_value(id) over (partition by content_hash
         order by (first_seen_at < (select started_at from pipeline_runs where id = $2)) desc,  -- already known before this run
                  (rel_path ~* '(copy|archive|backup|\(\d+\))') asc,                          -- prefer the original over copies
                  length(rel_path) - length(replace(rel_path, '/', '')), rel_path) as canonical from cur)
     select id, canonical from ranked where id <> canonical`, [ctx.workspaceId, ctx.runId]);
  const dupIds = new Set(dups.map((d) => d.id));
  for (const d of dups) {
    const canon = await one<{ rel_path: string }>(`select rel_path from documents where id = $1`, [d.canonical]);
    await q(`update documents set processing_status = 'duplicate', duplicate_of = $2, processing_message = $3 where id = $1`, [d.id, d.canonical, `Exact duplicate of ${canon?.rel_path}; intelligence is taken from that document only.`]);
    // The canonical copy carries identical content, so every engine-made claim of the duplicate is superseded.
    await q(`update claims set status = 'superseded' where document_id = $1 and status in ('proposed','conflicting','confirmed') and reviewed_by is null`, [d.id]);
    await q(`update pipeline_run_documents set status = 'duplicate', message = 'Exact duplicate; not extracted twice', process = false where run_id = $1 and document_id = $2`, [ctx.runId, d.id]);
    stats.duplicates++;
  }
  // A document that stopped being a duplicate becomes processable again.
  await q(`update documents set duplicate_of = null, processing_status = 'pending' where workspace_id = $1 and processing_status = 'duplicate' and id not in (select unnest($2::uuid[]))`, [ctx.workspaceId, [...dupIds]]);

  // Which documents need Understand/Extract in this run.
  await q(
    `update pipeline_run_documents rd set process = true
       from documents d
      where rd.run_id = $1 and d.id = rd.document_id and rd.status = 'pending'
        and ($2 = 'full' or rd.change in ('new','changed','restored')
             or d.processing_status = 'pending'
             or (d.processing_status = 'parsed' and not exists (select 1 from document_content dc where dc.version_id = d.current_version_id))
             -- interrupted earlier (cancel, crash, failure): understood but never extracted for this version
             or (d.processing_status = 'parsed' and not exists (select 1 from pipeline_run_documents x where x.document_id = d.id and x.version_id = d.current_version_id and x.status = 'extracted')))`,
    [ctx.runId, ctx.mode]);
  await q(`update pipeline_run_documents set status = 'skipped', message = 'Unchanged since the last build' where run_id = $1 and status = 'pending' and not process`, [ctx.runId]);
  const tp = await one<{ n: number }>(`select count(*)::int as n from pipeline_run_documents where run_id = $1 and process`, [ctx.runId]);
  stats.to_process = tp?.n ?? 0;
  const parts = [`${stats.files_discovered} files`, `${stats.new} new`, `${stats.changed} changed`, `${stats.unchanged} unchanged`];
  if (stats.missing) parts.push(`${stats.missing} missing`);
  if (stats.duplicates) parts.push(`${stats.duplicates} exact duplicates`);
  if (stats.symlink_escapes) parts.push(`${stats.symlink_escapes} links outside the authorized folder skipped`);
  return { stats: { ...stats, symlink_escape_paths: report.symlinkEscapes.slice(0, 50), unreadable_paths: report.unreadable.slice(0, 50) }, message: parts.join(" · ") };
}
