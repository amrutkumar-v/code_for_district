import pg from 'pg';

// NUMERIC/BIGINT stay as strings by default; nothing here needs them as numbers.
export interface Db {
  engine: pg.Pool;
  reader: pg.Pool;
}

export function createDb(env: NodeJS.ProcessEnv): Db {
  const make = (url: string | undefined, name: string) => {
    if (!url) throw new Error(`${name} is not set`);
    return new pg.Pool({ connectionString: url, max: 8 });
  };
  return {
    engine: make(env.ECP_ENGINE_DATABASE_URL, 'ECP_ENGINE_DATABASE_URL'),
    reader: make(env.ECP_READER_DATABASE_URL, 'ECP_READER_DATABASE_URL'),
  };
}

export async function transaction<T>(
  pool: pg.Pool,
  work: (c: pg.PoolClient) => Promise<T>,
  isolation: 'read committed' | 'serializable' = 'read committed'
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(`begin isolation level ${isolation}`);
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
    /** Extra response fields, e.g. the current record on a conflict. */
    readonly details: Record<string, unknown> = {}
  ) {
    super(message);
  }
}
