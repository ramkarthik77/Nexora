import { Pool, type PoolClient, type QueryResultRow } from "pg";

declare global {
  // eslint-disable-next-line no-var
  var __nexoraPool: Pool | undefined;
}

export function getPool(): Pool {
  if (!globalThis.__nexoraPool) {
    const connectionString = process.env.DATABASE_URL ?? "postgres://nexora:nexora@localhost:5432/nexora";
    globalThis.__nexoraPool = new Pool({ connectionString, max: Number(process.env.NEXORA_DB_POOL ?? 10) });
    globalThis.__nexoraPool.on("error", (err) => console.error(JSON.stringify({ level: "error", msg: "pg pool error", err: err.message })));
  }
  return globalThis.__nexoraPool;
}

export type Queryable = Pick<PoolClient, "query">;

export async function q<T extends QueryResultRow = any>(text: string, params: unknown[] = [], db: Queryable = getPool()): Promise<T[]> {
  const res = await db.query<T>(text, params as any[]);
  return res.rows;
}

export async function one<T extends QueryResultRow = any>(text: string, params: unknown[] = [], db: Queryable = getPool()): Promise<T | null> {
  const rows = await q<T>(text, params, db);
  return rows[0] ?? null;
}

/** Run fn in a transaction. Any thrown error rolls back everything (no silent partial writes). */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (globalThis.__nexoraPool) { await globalThis.__nexoraPool.end(); globalThis.__nexoraPool = undefined; }
}
