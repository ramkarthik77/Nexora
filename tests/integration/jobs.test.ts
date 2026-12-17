import { afterAll, describe, expect, it } from "vitest";
import { closePool, one, q } from "@/server/db";
import { migrate } from "@/server/migrate";
import { claimJob, enqueue } from "@/server/jobs";

afterAll(async () => { await closePool(); });

describe("job queue crash safety", () => {
  it("re-claims an expired lease, but fails a job that crashed on its final attempt instead of looping", async () => {
    await migrate();
    // Isolate from other queued jobs: park everything else.
    const key = `crash-${Date.now()}`;
    const job = await enqueue("test.noop", {}, { idempotencyKey: key, maxAttempts: 2 });
    await q(`update jobs set run_after = now() + interval '1 hour' where status = 'queued' and id <> $1`, [job!.id]);
    const first = await claimJob("w1");
    expect(first?.id).toBe(job!.id);
    await q(`update jobs set locked_until = now() - interval '1 second' where id = $1`, [job!.id]); // worker w1 "crashed"
    const second = await claimJob("w2");
    expect(second?.id).toBe(job!.id);
    expect(second?.attempts).toBe(2);
    await q(`update jobs set locked_until = now() - interval '1 second' where id = $1`, [job!.id]); // crashed again on final attempt
    const third = await claimJob("w3");
    expect(third?.id).not.toBe(job!.id);
    const row = await one<{ status: string; last_error: string }>(`select status, last_error from jobs where id = $1`, [job!.id]);
    expect(row!.status).toBe("failed");
    expect(row!.last_error).toMatch(/stopped responding/);
    await q(`update jobs set run_after = now() where status = 'queued' and run_after > now() + interval '50 minutes'`);
  });
});
