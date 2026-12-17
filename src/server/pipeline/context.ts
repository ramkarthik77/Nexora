import { one, q } from "../db";
import type { PipelineStage } from "@/lib/domain";

export class CancelledError extends Error {
  constructor() { super("Run cancelled by user."); }
}

export interface RunContext {
  runId: string;
  workspaceId: string;
  rootId: string;
  rootPath: string;
  mode: "incremental" | "full";
  userId: string | null;
  stage: PipelineStage;
  /** Time the run started (first claim); used for stale detection. */
  startedAt: Date;
  /** Throws CancelledError if a cancel was requested. Call between documents in long stages. */
  checkpoint(progress?: Record<string, unknown>): Promise<void>;
}

export function makeContext(run: { id: string; workspace_id: string; root_id: string; mode: string; created_by: string | null; started_at: Date | null }, rootPath: string, stage: PipelineStage, heartbeat?: () => Promise<void>): RunContext {
  let lastBeat = 0;
  return {
    runId: run.id,
    workspaceId: run.workspace_id,
    rootId: run.root_id,
    rootPath,
    mode: run.mode === "full" ? "full" : "incremental",
    userId: run.created_by,
    stage,
    startedAt: run.started_at ?? new Date(),
    async checkpoint(progress) {
      const now = Date.now();
      if (heartbeat && now - lastBeat > 5000) { lastBeat = now; await heartbeat(); }
      if (progress) await q(`update pipeline_stages set stats = stats || $3::jsonb where run_id = $1 and stage = $2`, [run.id, stage, JSON.stringify({ progress })]);
      const r = await one<{ cancel_requested: boolean }>(`select cancel_requested from pipeline_runs where id = $1`, [run.id]);
      if (r?.cancel_requested) throw new CancelledError();
    },
  };
}
