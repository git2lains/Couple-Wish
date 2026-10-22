import pg from 'pg';
import {
  CAMEL_COLUMNS,
  normalizeRows,
  registerPgExecutor,
  type PgConnection,
  type PgExecutor,
} from './db';

const { Pool } = pg;

let defaultPgPool: pg.Pool | null = null;

function getEnvVar(env: any, key: string): string | undefined {
  if (env && typeof env[key] === 'string' && env[key].trim() !== '') {
    return env[key].trim();
  }
  if (
    typeof process !== 'undefined' &&
    process.env &&
    typeof process.env[key] === 'string' &&
    process.env[key]!.trim() !== ''
  ) {
    return process.env[key]!.trim();
  }
  return undefined;
}

export function getPgPool(env?: any): pg.Pool {
  const connectionString =
    getEnvVar(env, 'DATABASE_URL') ||
    getEnvVar(env, 'SUPABASE_DB_URL') ||
    getEnvVar(env, 'POSTGRES_URL');

  if (connectionString) {
    if (!defaultPgPool) {
      defaultPgPool = new Pool({
        connectionString,
        ssl:
          connectionString.includes('localhost') || connectionString.includes('127.0.0.1')
            ? false
            : { rejectUnauthorized: false },
      });
    }
    return defaultPgPool;
  }

  if (!defaultPgPool) {
    const host = getEnvVar(env, 'DB_HOST') || 'localhost';
    const port = parseInt(getEnvVar(env, 'DB_PORT') || '5432', 10);
    const user = getEnvVar(env, 'DB_USER') || 'postgres';
    const password = getEnvVar(env, 'DB_PASSWORD') || '';
    const database = getEnvVar(env, 'DB_NAME') || 'postgres';

    defaultPgPool = new Pool({
      host,
      port,
      user,
      password,
      database,
      ssl:
        host === 'localhost' || host === '127.0.0.1'
          ? false
          : { rejectUnauthorized: false },
    });
  }

  return defaultPgPool;
}

export function translateSqlToPg(
  sql: string,
  params: any[] = [],
  quoteCamelCase = true
): { text: string; values: any[] } {
  let translated = sql;

  // Replace MySQL-style double-quoted status literals with single-quoted literals
  translated = translated.replace(
    /=\s*"(pending|approved|used|in_progress|fulfilled|text|image|video)"/g,
    "= '$1'"
  );

  // Quote camelCase column names if requested
  if (quoteCamelCase) {
    const pattern = new RegExp(`(?<!")\\b(${CAMEL_COLUMNS.join('|')})\\b(?!")`, 'g');
    translated = translated.replace(pattern, '"$1"');
  }

  // Convert ? placeholders to $1, $2, ...
  let paramIndex = 0;
  let resultSql = '';
  let inSingleQuote = false;

  for (let i = 0; i < translated.length; i++) {
    const ch = translated[i];
    if (ch === "'") {
      if (inSingleQuote && translated[i + 1] === "'") {
        resultSql += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      resultSql += ch;
    } else if (ch === '?' && !inSingleQuote) {
      paramIndex += 1;
      resultSql += `$${paramIndex}`;
    } else {
      resultSql += ch;
    }
  }

  return { text: resultSql, values: params };
}

async function executePgQuery(
  clientOrPool: { query: (text: string, values?: any[]) => Promise<any> },
  sql: string,
  params: any[] = []
): Promise<[any, any]> {
  const { text, values } = translateSqlToPg(sql, params, true);
  const run = async (queryText: string, queryValues: any[]): Promise<[any, any]> => {
    const res = await clientOrPool.query(queryText, queryValues);
    const rows = normalizeRows(res.rows || []);
    const meta = {
      affectedRows: res.rowCount ?? 0,
      rowCount: res.rowCount ?? 0,
    };
    const isSelect = /^\s*(SELECT|WITH)\b/i.test(sql);
    return (isSelect ? [rows, meta] : [meta, rows]) as [any, any];
  };

  try {
    return await run(text, values);
  } catch (err: any) {
    // Fall back to unquoted identifiers when the schema uses lower-case columns.
    if (err && err.code === '42703') {
      const fallback = translateSqlToPg(sql, params, false);
      return await run(fallback.text, fallback.values);
    }
    throw err;
  }
}

export function createPgExecutor(env?: any): PgExecutor {
  const pgPool = getPgPool(env);

  return {
    async query(sql: string, params: any[] = []): Promise<[any, any]> {
      return executePgQuery(pgPool, sql, params);
    },

    async getConnection(): Promise<PgConnection> {
      const client = await pgPool.connect();
      return {
        async query(sql: string, params: any[] = []) {
          return executePgQuery(client, sql, params);
        },
        async beginTransaction() {
          await client.query('BEGIN');
        },
        async commit() {
          await client.query('COMMIT');
        },
        async rollback() {
          await client.query('ROLLBACK');
        },
        release() {
          client.release();
        },
      };
    },
  };
}

/**
 * Registers the Node.js PostgreSQL driver with the shared database layer.
 * Only call this from Node.js entrypoints (e.g. `server.ts`) — Cloudflare
 * Workers cannot open raw TCP connections and must use the Supabase HTTP API.
 */
export function registerPostgresBackend(): void {
  registerPgExecutor(createPgExecutor);
}
