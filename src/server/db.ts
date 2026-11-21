import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  filterBackupLogs,
  filterBackupSecrets,
  filterBackupWishes,
} from './security/access';

const COLUMN_MAP: Record<string, string> = {
  partnerid: 'partnerId',
  creatorid: 'creatorId',
  createdat: 'createdAt',
  updatedat: 'updatedAt',
  estimatedtime: 'estimatedTime',
  estimatedcost: 'estimatedCost',
  actualtime: 'actualTime',
  actualcost: 'actualCost',
  wishid: 'wishId',
  authorid: 'authorId',
  ispublic: 'isPublic',
  showinmemories: 'showInMemories',
  targetid: 'targetId',
  requirementtime: 'requirementTime',
  userid: 'userId',
  expiresat: 'expiresAt',
  recoverykey: 'recoveryKey',
  wishstatus: 'wishStatus',
  wishcreatedat: 'wishCreatedAt',
  useremail: 'userEmail',
  requesterid: 'requesterId',
  codehash: 'codeHash',
  tokenversion: 'tokenVersion',
  tokenhash: 'tokenHash',
  deviceid: 'deviceId',
  devicename: 'deviceName',
  lastusedat: 'lastUsedAt',
  revokedat: 'revokedAt',
};

export const CAMEL_COLUMNS = [
  'partnerId',
  'creatorId',
  'createdAt',
  'updatedAt',
  'estimatedTime',
  'estimatedCost',
  'actualTime',
  'actualCost',
  'wishId',
  'authorId',
  'isPublic',
  'showInMemories',
  'targetId',
  'requirementTime',
  'userId',
  'expiresAt',
  'recoveryKey',
  'wishStatus',
  'wishCreatedAt',
  'userEmail',
  'requesterId',
  'codeHash',
  'tokenVersion',
  'tokenHash',
  'deviceId',
  'deviceName',
  'lastUsedAt',
  'revokedAt',
];

const NUMERIC_COLUMNS = new Set([
  'estimatedTime',
  'estimatedCost',
  'actualTime',
  'actualCost',
  'requirementTime',
]);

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

export function normalizeRow<T = any>(row: any): T {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    return row;
  }

  const normalized: Record<string, any> = {};

  for (const [key, value] of Object.entries(row)) {
    const mappedKey = COLUMN_MAP[key.toLowerCase()] || key;
    if (normalized[mappedKey] === undefined || key === mappedKey) {
      normalized[mappedKey] = value;
    }
  }

  for (const numCol of NUMERIC_COLUMNS) {
    if (numCol in normalized && normalized[numCol] !== null && normalized[numCol] !== undefined) {
      if (typeof normalized[numCol] === 'string') {
        const parsed = parseFloat(normalized[numCol]);
        if (!Number.isNaN(parsed)) {
          normalized[numCol] = parsed;
        }
      }
    }
  }

  if ('tags' in normalized) {
    if (typeof normalized.tags === 'string') {
      try {
        normalized.tags = JSON.parse(normalized.tags);
      } catch {
        normalized.tags = [];
      }
    } else if (normalized.tags == null) {
      normalized.tags = [];
    }
  }

  return normalized as T;
}

export function normalizeRows<T = any>(rows: any[]): T[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => normalizeRow<T>(r));
}

function toLowerKeys(obj: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k.toLowerCase()] = v;
  }
  return out;
}

function isColumnError(error: any): boolean {
  if (!error) return false;
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    (typeof error.message === 'string' && /column|schema cache/i.test(error.message))
  );
}

function isMissingTableError(error: any): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    (typeof error.message === 'string' &&
      /relation .* does not exist|could not find the table/i.test(error.message))
  );
}

/** Number of ids sent to the database per lookup request. */
const BACKUP_LOOKUP_CHUNK_SIZE = 100;

/**
 * A row belongs to a foreign account when one of its owner columns points to
 * a user that is not part of the allowed set.
 */
function isForeignOwnedRow(
  row: any,
  ownerColumns: string[],
  allowedUserIds: Set<string>
): boolean {
  if (!row || typeof row !== 'object') return true;
  for (const column of ownerColumns) {
    const value = row[column] !== undefined ? row[column] : row[column.toLowerCase()];
    if (value === undefined || value === null || value === '') return true;
    if (!allowedUserIds.has(String(value))) return true;
  }
  return false;
}

/**
 * Reads an owner column from a row, tolerating camelCase and lower case
 * schemas. Missing / empty values are normalised to an empty string so that
 * two rows can be compared without type juggling.
 */
function readOwnerValue(row: any, column: string): string {
  if (!row || typeof row !== 'object') return '';
  const value = row[column] !== undefined ? row[column] : row[column.toLowerCase()];
  if (value === undefined || value === null || value === '') return '';
  return String(value);
}

/**
 * Looks up the given ids in a table and returns the already existing rows
 * (keyed by their id) together with the requested owner columns.
 *
 * The lookup is chunked so that a large archive never produces a single
 * oversized request.
 */
async function lookupExistingRows(
  table: string,
  ids: string[],
  ownerColumns: string[],
  env?: any
): Promise<Map<string, any>> {
  const existing = new Map<string, any>();
  const uniqueIds = Array.from(new Set(ids.filter(Boolean).map((id) => String(id))));
  if (uniqueIds.length === 0) return existing;

  const supabase = getSupabase(env);
  if (supabase) {
    for (let i = 0; i < uniqueIds.length; i += BACKUP_LOOKUP_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + BACKUP_LOOKUP_CHUNK_SIZE);
      const selectColumns = ['id', ...ownerColumns].join(',');
      let { data, error } = await supabase.from(table).select(selectColumns).in('id', chunk);
      if (error && isColumnError(error)) {
        const lowerColumns = ['id', ...ownerColumns.map((c) => c.toLowerCase())].join(',');
        const retry = await supabase.from(table).select(lowerColumns).in('id', chunk);
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      for (const row of (data as any[]) || []) {
        if (row && row.id !== undefined) {
          existing.set(String(row.id), row);
        }
      }
    }
    return existing;
  }

  const columnList = ['id', ...ownerColumns].join(', ');
  for (let i = 0; i < uniqueIds.length; i += BACKUP_LOOKUP_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + BACKUP_LOOKUP_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const [rows] = await pool.query(
      `SELECT ${columnList} FROM ${table} WHERE id IN (${placeholders})`,
      chunk,
      env
    );
    for (const row of rows || []) {
      if (row && row.id !== undefined) {
        existing.set(String(row.id), row);
      }
    }
  }
  return existing;
}

/**
 * Looks up the given ids in a table and returns the subset of ids that
 * already exist but belong to a foreign account. Those rows must never be
 * overwritten by an imported backup.
 */
async function findForeignOwnedIds(
  table: string,
  ids: string[],
  ownerColumns: string[],
  allowedUserIds: Set<string>,
  env?: any
): Promise<Set<string>> {
  const foreign = new Set<string>();
  const existing = await lookupExistingRows(table, ids, ownerColumns, env);
  for (const [id, row] of existing) {
    if (isForeignOwnedRow(row, ownerColumns, allowedUserIds)) {
      foreign.add(id);
    }
  }
  return foreign;
}

/**
 * Returns the ids of the archive rows whose owner differs from the owner of
 * the already existing row with the same primary key.
 *
 * An imported row must NEVER take over an existing row: the archive controls
 * the primary key of every row, so a crafted archive could otherwise rewrite
 * (and steal) a row that belongs to another account.
 */
async function findOwnerMismatchIds(
  table: string,
  rows: any[],
  ownerColumns: string[],
  env?: any
): Promise<Set<string>> {
  const mismatched = new Set<string>();
  const ids = rows.map((row: any) => (row && row.id ? String(row.id) : '')).filter(Boolean);
  if (ids.length === 0) return mismatched;

  const existing = await lookupExistingRows(table, ids, ownerColumns, env);
  for (const row of rows) {
    const id = row && row.id ? String(row.id) : '';
    if (!id) continue;
    const existingRow = existing.get(id);
    // No row with that id yet -> it is a plain insert.
    if (!existingRow) continue;
    const sameOwner = ownerColumns.every(
      (column) => readOwnerValue(existingRow, column) === readOwnerValue(row, column)
    );
    if (!sameOwner) {
      mismatched.add(id);
    }
  }
  return mismatched;
}

/**
 * Reads the current partner of a user.
 *
 * Returns `null` when the user does not exist and an empty string when the
 * user exists but is not paired yet.
 */
async function readUserPartnerId(userId: string, env?: any): Promise<string | null> {
  const supabase = getSupabase(env);
  if (supabase) {
    let data: any[] | null = null;
    let error: any = null;

    const first = await supabase
      .from('users')
      .select('id, partnerId')
      .eq('id', userId)
      .limit(1);
    data = first.data;
    error = first.error;

    if (error && isColumnError(error)) {
      const retry = await supabase
        .from('users')
        .select('id, partnerid')
        .eq('id', userId)
        .limit(1);
      data = retry.data;
      error = retry.error;
    }
    if (error) throw new Error(error.message);
    const row = data && data[0];
    if (!row) return null;
    return readOwnerValue(row, 'partnerId');
  }

  const [rows] = await pool.query('SELECT partnerId FROM users WHERE id = ?', [userId], env);
  const row = rows && rows[0];
  if (!row) return null;
  return readOwnerValue(row, 'partnerId');
}

/**
 * Sets the partner of a user, but only while the user is still unpaired.
 *
 * The "still unpaired" check is part of the write itself (the `partnerId IS
 * NULL` / `partnerId = ''` guard), so two concurrent requests can never link
 * the same account twice. Returns `true` only when the row was really
 * changed.
 */
async function setPartnerIfUnsetInternal(
  userId: string,
  partnerId: string,
  env?: any
): Promise<boolean> {
  const supabase = getSupabase(env);
  if (supabase) {
    const current = await readUserPartnerId(userId, env);
    if (current === null) return false; // unknown user
    if (current !== '') return false; // already paired

    let { data, error } = await supabase
      .from('users')
      .update({ partnerId })
      .eq('id', userId)
      .is('partnerId', null)
      .select('id');
    if (error && isColumnError(error)) {
      const retry = await supabase
        .from('users')
        .update(toLowerKeys({ partnerId }))
        .eq('id', userId)
        .is('partnerid', null)
        .select('id');
      data = retry.data;
      error = retry.error;
    }
    if (error) throw new Error(error.message);
    if (Array.isArray(data) && data.length > 0) return true;

    // Legacy rows may store an empty string instead of NULL.
    let fallback = await supabase
      .from('users')
      .update({ partnerId })
      .eq('id', userId)
      .eq('partnerId', '')
      .select('id');
    if (fallback.error && isColumnError(fallback.error)) {
      const retry = await supabase
        .from('users')
        .update(toLowerKeys({ partnerId }))
        .eq('id', userId)
        .eq('partnerid', '')
        .select('id');
      fallback = retry;
    }
    if (fallback.error) throw new Error(fallback.error.message);
    return Array.isArray(fallback.data) && fallback.data.length > 0;
  }

  // The camelCase identifier is quoted by the SQL translator
  // (`src/server/db-postgres.ts`), which also falls back to the lower case
  // schema when the quoted column does not exist.
  const [res] = await pool.query(
    "UPDATE users SET partnerId = ? WHERE id = ? AND (partnerId IS NULL OR partnerId = '')",
    [partnerId, userId],
    env
  );
  return (res?.affectedRows ?? 0) > 0;
}

/**
 * Clears the partner of a user (used to roll back a half finished pairing).
 */
async function clearPartnerIdInternal(userId: string, env?: any): Promise<boolean> {
  const supabase = getSupabase(env);
  if (supabase) {
    let { data, error } = await supabase
      .from('users')
      .update({ partnerId: null })
      .eq('id', userId)
      .select('id');
    if (error && isColumnError(error)) {
      const retry = await supabase
        .from('users')
        .update(toLowerKeys({ partnerId: null }))
        .eq('id', userId)
        .select('id');
      data = retry.data;
      error = retry.error;
    }
    if (error) throw new Error(error.message);
    return Array.isArray(data) && data.length > 0;
  }

  const [res] = await pool.query('UPDATE users SET partnerId = NULL WHERE id = ?', [userId], env);
  return (res?.affectedRows ?? 0) > 0;
}

/**
 * Generates a cryptographically random token version nonce (32 hex chars).
 * Never uses `Math.random`.
 */
function generateTokenVersion(): string {
  const cryptoApi = (globalThis as any)?.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('Secure random number generator is not available');
  }
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}


const supabaseCache = new Map<string, SupabaseClient>();

export function getSupabase(env?: any): SupabaseClient | null {
  const supabaseUrl = getEnvVar(env, 'SUPABASE_URL') || getEnvVar(env, 'VITE_SUPABASE_URL');
  // `SUPABASE_SECRET_KEY` (sb_secret_...) is the new name for the legacy
  // `service_role` key.
  //
  // Only a PRIVILEGED key may be used here: this client reads and writes the
  // `users` table (including password hashes) and every other table. The
  // read-only counterparts (`SUPABASE_ANON_KEY` / `SUPABASE_PUBLISHABLE_KEY`)
  // are deliberately NOT accepted as a fallback - the schema has no row level
  // security enabled, so an anon key would grant full read/write access to
  // every account of the project.
  const supabaseKey =
    getEnvVar(env, 'SUPABASE_SECRET_KEY') ||
    getEnvVar(env, 'SUPABASE_SERVICE_ROLE_KEY') ||
    getEnvVar(env, 'SUPABASE_KEY');

  if (!supabaseUrl || !supabaseKey) {
    return null;
  }

  const cacheKey = `${supabaseUrl}::${supabaseKey}`;
  let client = supabaseCache.get(cacheKey);
  if (!client) {
    client = createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    supabaseCache.set(cacheKey, client);
  }
  return client;
}

let defaultPgPool: any = null;

/**
 * The PostgreSQL driver relies on Node.js TCP sockets (`net`/`tls`) which are
 * unavailable inside Cloudflare Workers. The driver therefore lives in the
 * Node-only module `src/server/db-postgres.ts` and registers itself through
 * `registerPgExecutor()`. Edge runtimes transparently fall back to the
 * Supabase HTTP API.
 */
export interface PgConnection {
  query(sql: string, params?: any[]): Promise<[any, any]>;
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  release(): void;
}

export interface PgExecutor {
  query(sql: string, params?: any[]): Promise<[any, any]>;
  getConnection(): Promise<PgConnection>;
}

export type PgExecutorFactory = (env?: any) => PgExecutor | Promise<PgExecutor>;

let pgExecutorFactory: PgExecutorFactory | null = null;

export function registerPgExecutor(factory: PgExecutorFactory): void {
  pgExecutorFactory = factory;
}

export function hasPgExecutor(): boolean {
  return pgExecutorFactory !== null;
}

export async function getPgExecutor(env?: any): Promise<PgExecutor> {
  if (!pgExecutorFactory) {
    throw new Error(
      'PostgreSQL driver unavailable in this runtime. Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.'
    );
  }
  return await pgExecutorFactory(env);
}

export const pool = {
  async query(sql: string, params: any[] = [], env?: any): Promise<[any, any]> {
    const executor = await getPgExecutor(env);
    return executor.query(sql, params);
  },

  async getConnection(env?: any): Promise<PgConnection> {
    const executor = await getPgExecutor(env);
    return executor.getConnection();
  },
};

// Unified database helper functions supporting Supabase JS client first, with fallback to PostgreSQL pool
export const db = {
  async getUserByEmail(email: string, env?: any): Promise<any | null> {
    const supabase = getSupabase(env);
    if (supabase) {
      const { data, error } = await supabase.from('users').select('*').eq('email', email).limit(1);
      if (error) throw new Error(error.message);
      return data && data.length > 0 ? normalizeRow(data[0]) : null;
    }
    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email], env);
    return rows[0] || null;
  },

  async getUserById(id: string, env?: any): Promise<any | null> {
    const supabase = getSupabase(env);
    if (supabase) {
      const { data, error } = await supabase.from('users').select('*').eq('id', id).limit(1);
      if (error) throw new Error(error.message);
      return data && data.length > 0 ? normalizeRow(data[0]) : null;
    }
    const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [id], env);
    return rows[0] || null;
  },

  async getUsersByEmails(emails: string[], env?: any): Promise<any[]> {
    if (!emails || emails.length === 0) return [];
    const supabase = getSupabase(env);
    if (supabase) {
      const { data, error } = await supabase.from('users').select('*').in('email', emails);
      if (error) throw new Error(error.message);
      return normalizeRows(data || []);
    }
    const placeholders = emails.map(() => '?').join(',');
    const [rows] = await pool.query(`SELECT * FROM users WHERE email IN (${placeholders})`, emails, env);
    return rows;
  },

  async createUser(
    user: { id: string; email: string; password: string; nickname?: string },
    env?: any
  ): Promise<void> {
    const supabase = getSupabase(env);
    if (supabase) {
      const payload = {
        id: user.id,
        email: user.email,
        password: user.password,
        nickname: user.nickname || 'User',
      };
      const { error } = await supabase.from('users').insert(payload);
      if (error) throw new Error(error.message);
      return;
    }
    await pool.query(
      'INSERT INTO users (id, email, password, nickname) VALUES (?, ?, ?, ?)',
      [user.id, user.email, user.password, user.nickname || 'User'],
      env
    );
  },

  async updateUser(id: string, fields: Record<string, any>, env?: any): Promise<boolean> {
    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase.from('users').update(fields).eq('id', id).select('id');
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('users')
          .update(toLowerKeys(fields))
          .eq('id', id)
          .select('id');
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return Array.isArray(data) && data.length > 0;
    }
    const keys = Object.keys(fields);
    if (keys.length === 0) return true;
    const setClause = keys.map((k) => `${k} = ?`).join(', ');
    const params = [...keys.map((k) => fields[k]), id];
    const [res] = await pool.query(`UPDATE users SET ${setClause} WHERE id = ?`, params, env);
    return (res?.affectedRows ?? 0) > 0;
  },

  async createPasswordResetRequest(
    reqData: { id: string; userId: string; partnerId: string },
    env?: any
  ): Promise<void> {
    // Supersede any earlier pending/approved requests for this user so there
    // is at most one active request at a time and older codes cannot conflict.
    await this.invalidateActiveResetRequestsForUser(reqData.userId, env);

    const supabase = getSupabase(env);
    if (supabase) {
      const payload = {
        id: reqData.id,
        userId: reqData.userId,
        partnerId: reqData.partnerId,
        status: 'pending',
      };
      let { error } = await supabase.from('password_reset_requests').insert(payload);
      if (error && isColumnError(error)) {
        const retry = await supabase.from('password_reset_requests').insert(toLowerKeys(payload));
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return;
    }
    await pool.query(
      'INSERT INTO password_reset_requests (id, userId, partnerId) VALUES (?, ?, ?)',
      [reqData.id, reqData.userId, reqData.partnerId],
      env
    );
  },

  async invalidateActiveResetRequestsForUser(
    userId: string,
    env?: any,
    exceptRequestId?: string
  ): Promise<void> {
    const supabase = getSupabase(env);
    if (supabase) {
      let query = supabase
        .from('password_reset_requests')
        .update({ status: 'used' })
        .eq('userId', userId)
        .in('status', ['pending', 'approved']);
      if (exceptRequestId) {
        query = query.neq('id', exceptRequestId);
      }
      let { error } = await query;
      if (error && isColumnError(error)) {
        let retryQuery = supabase
          .from('password_reset_requests')
          .update({ status: 'used' })
          .eq('userid', userId)
          .in('status', ['pending', 'approved']);
        if (exceptRequestId) {
          retryQuery = retryQuery.neq('id', exceptRequestId);
        }
        const retry = await retryQuery;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return;
    }

    if (exceptRequestId) {
      await pool.query(
        "UPDATE password_reset_requests SET status = 'used' WHERE userId = ? AND status IN ('pending', 'approved') AND id <> ?",
        [userId, exceptRequestId],
        env
      );
    } else {
      await pool.query(
        "UPDATE password_reset_requests SET status = 'used' WHERE userId = ? AND status IN ('pending', 'approved')",
        [userId],
        env
      );
    }
  },

  async getPasswordResetRequestById(id: string, env?: any): Promise<any | null> {
    const supabase = getSupabase(env);
    if (supabase) {
      const { data, error } = await supabase
        .from('password_reset_requests')
        .select('*')
        .eq('id', id)
        .limit(1);
      if (error) throw new Error(error.message);
      return data && data.length > 0 ? normalizeRow(data[0]) : null;
    }
    const [rows] = await pool.query(
      'SELECT * FROM password_reset_requests WHERE id = ? LIMIT 1',
      [id],
      env
    );
    return rows && rows.length > 0 ? normalizeRow(rows[0]) : null;
  },

  async getPendingPasswordResetRequests(
    partnerId: string,
    env?: any
  ): Promise<Array<{ id: string; userEmail: string }>> {
    const partner = await this.getUserById(partnerId, env);
    if (!partner || !partner.partnerId) return [];
    const expectedRequesterId = String(partner.partnerId);

    const supabase = getSupabase(env);
    if (supabase) {
      let { data: reqs, error } = await supabase
        .from('password_reset_requests')
        .select('*')
        .eq('partnerId', partnerId)
        .eq('userId', expectedRequesterId)
        .eq('status', 'pending')
        .order('createdAt', { ascending: false });

      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('password_reset_requests')
          .select('*')
          .eq('partnerid', partnerId)
          .eq('userid', expectedRequesterId)
          .eq('status', 'pending')
          .order('createdat', { ascending: false });
        reqs = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);

      const normalizedReqs = normalizeRows(reqs || []);
      if (normalizedReqs.length === 0) return [];

      const requester = await this.getUserById(expectedRequesterId, env);
      if (!requester || String(requester.partnerId || '') !== String(partnerId)) {
        return [];
      }

      return normalizedReqs.map((r) => ({
        id: r.id,
        userEmail: requester.email,
      }));
    }

    const [rows] = await pool.query(
      "SELECT r.id, u.email as userEmail FROM password_reset_requests r JOIN users u ON r.userId = u.id WHERE r.partnerId = ? AND r.userId = ? AND u.partnerId = ? AND r.status = 'pending' ORDER BY r.createdAt DESC",
      [partnerId, expectedRequesterId, partnerId],
      env
    );
    return rows;
  },

  async approvePasswordResetRequest(
    params: { requestId: string; partnerId: string; code: string; expiresAt: Date },
    env?: any
  ): Promise<boolean> {
    const existing = await this.getPasswordResetRequestById(params.requestId, env);
    if (
      !existing ||
      existing.status !== 'pending' ||
      String(existing.partnerId || '') !== String(params.partnerId)
    ) {
      return false;
    }

    // Verify both accounts are still mutually paired right now.
    const [requester, partner] = await Promise.all([
      this.getUserById(existing.userId, env),
      this.getUserById(params.partnerId, env),
    ]);
    if (
      !requester ||
      !partner ||
      String(requester.partnerId || '') !== String(partner.id) ||
      String(partner.partnerId || '') !== String(requester.id)
    ) {
      return false;
    }

    // Invalidate any other pending/approved requests for this user before approving.
    await this.invalidateActiveResetRequestsForUser(existing.userId, env, params.requestId);

    const supabase = getSupabase(env);
    if (supabase) {
      const updatePayload = {
        status: 'approved',
        code: params.code,
        expiresAt: params.expiresAt.toISOString(),
      };
      let { data, error } = await supabase
        .from('password_reset_requests')
        .update(updatePayload)
        .eq('id', params.requestId)
        .eq('partnerId', params.partnerId)
        .eq('status', 'pending')
        .select('id');

      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('password_reset_requests')
          .update(toLowerKeys(updatePayload))
          .eq('id', params.requestId)
          .eq('partnerid', params.partnerId)
          .eq('status', 'pending')
          .select('id');
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return Array.isArray(data) && data.length > 0;
    }

    const [res] = await pool.query(
      "UPDATE password_reset_requests SET status = 'approved', code = ?, expiresAt = ? WHERE id = ? AND partnerId = ? AND status = 'pending'",
      [params.code, params.expiresAt, params.requestId, params.partnerId],
      env
    );
    return (res?.affectedRows ?? 0) > 0;
  },

  async rejectPasswordResetRequest(
    params: { requestId: string; partnerId: string },
    env?: any
  ): Promise<boolean> {
    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('password_reset_requests')
        .update({ status: 'used' })
        .eq('id', params.requestId)
        .eq('partnerId', params.partnerId)
        .eq('status', 'pending')
        .select('id');
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('password_reset_requests')
          .update({ status: 'used' })
          .eq('id', params.requestId)
          .eq('partnerid', params.partnerId)
          .eq('status', 'pending')
          .select('id');
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return Array.isArray(data) && data.length > 0;
    }

    const [res] = await pool.query(
      "UPDATE password_reset_requests SET status = 'used' WHERE id = ? AND partnerId = ? AND status = 'pending'",
      [params.requestId, params.partnerId],
      env
    );
    return (res?.affectedRows ?? 0) > 0;
  },

  async getLatestApprovedResetRequest(userId: string, env?: any): Promise<any | null> {
    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('password_reset_requests')
        .select('*')
        .eq('userId', userId)
        .eq('status', 'approved')
        .order('expiresAt', { ascending: false })
        .limit(1);

      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('password_reset_requests')
          .select('*')
          .eq('userid', userId)
          .eq('status', 'approved')
          .order('expiresat', { ascending: false })
          .limit(1);
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return data && data.length > 0 ? normalizeRow(data[0]) : null;
    }

    const [rows] = await pool.query(
      "SELECT id, partnerId, code, expiresAt FROM password_reset_requests WHERE userId = ? AND status = 'approved' ORDER BY expiresAt DESC LIMIT 1",
      [userId],
      env
    );
    return rows[0] || null;
  },

  async consumeApprovedResetRequest(id: string, env?: any): Promise<boolean> {
    const supabase = getSupabase(env);
    if (supabase) {
      const { data, error } = await supabase
        .from('password_reset_requests')
        .update({ status: 'used' })
        .eq('id', id)
        .eq('status', 'approved')
        .select('id');
      if (error) throw new Error(error.message);
      return Array.isArray(data) && data.length > 0;
    }
    const [res] = await pool.query(
      "UPDATE password_reset_requests SET status = 'used' WHERE id = ? AND status = 'approved'",
      [id],
      env
    );
    return (res?.affectedRows ?? 0) > 0;
  },

  async markResetRequestUsed(id: string, env?: any): Promise<void> {
    await this.consumeApprovedResetRequest(id, env);
  },

  async getWishesForUsers(userIds: string[], env?: any): Promise<any[]> {
    const validIds = userIds.filter(Boolean);
    if (validIds.length === 0) return [];

    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('wishes')
        .select('*')
        .in('creatorId', validIds)
        .order('createdAt', { ascending: false });

      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('wishes')
          .select('*')
          .in('creatorid', validIds)
          .order('createdat', { ascending: false });
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return normalizeRows(data || []);
    }

    if (validIds.length === 1) {
      const [rows] = await pool.query(
        'SELECT * FROM wishes WHERE creatorId = ? ORDER BY createdAt DESC',
        [validIds[0]],
        env
      );
      return rows;
    }
    const [rows] = await pool.query(
      'SELECT * FROM wishes WHERE creatorId = ? OR creatorId = ? ORDER BY createdAt DESC',
      [validIds[0], validIds[1]],
      env
    );
    return rows;
  },

  async getMemoriesForUsers(userIds: string[], env?: any): Promise<any[]> {
    const validIds = userIds.filter(Boolean);
    if (validIds.length === 0) return [];

    const supabase = getSupabase(env);
    if (supabase) {
      let { data: logsData, error } = await supabase
        .from('fulfillment_logs')
        .select('*')
        .in('authorId', validIds)
        .in('type', ['image', 'video'])
        .order('createdAt', { ascending: false });

      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('fulfillment_logs')
          .select('*')
          .in('authorid', validIds)
          .in('type', ['image', 'video'])
          .order('createdat', { ascending: false });
        logsData = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);

      const logs = normalizeRows(logsData || []);
      if (logs.length === 0) return [];

      const wishIds = Array.from(new Set(logs.map((l) => l.wishId).filter(Boolean)));
      const { data: wishesData, error: wErr } = await supabase
        .from('wishes')
        .select('*')
        .in('id', wishIds);
      if (wErr) throw new Error(wErr.message);

      const wishMap = new Map<string, any>();
      for (const w of normalizeRows(wishesData || [])) {
        wishMap.set(w.id, w);
      }

      return logs
        .filter((l) => wishMap.has(l.wishId))
        .map((l) => {
          const w = wishMap.get(l.wishId)!;
          return {
            ...l,
            wishStatus: w.status,
            wishCreatedAt: w.createdAt,
          };
        });
    }

    if (validIds.length === 1) {
      const [rows] = await pool.query(
        `SELECT l.*, w.status as wishStatus, w.createdAt as wishCreatedAt
         FROM fulfillment_logs l
         JOIN wishes w ON w.id = l.wishId
         WHERE l.authorId = ? AND l.type IN ('image', 'video')
         ORDER BY l.createdAt DESC`,
        [validIds[0]],
        env
      );
      return rows;
    }

    const [rows] = await pool.query(
      `SELECT l.*, w.status as wishStatus, w.createdAt as wishCreatedAt
       FROM fulfillment_logs l
       JOIN wishes w ON w.id = l.wishId
       WHERE (l.authorId = ? OR l.authorId = ?) AND l.type IN ('image', 'video')
       ORDER BY l.createdAt DESC`,
      [validIds[0], validIds[1]],
      env
    );
    return rows;
  },

  async createWish(
    wish: {
      id: string;
      creatorId: string;
      title: string;
      description?: string;
      category?: string;
      priority?: string;
      tags?: any[];
      estimatedTime?: number;
      estimatedCost?: number;
      status?: string;
    },
    env?: any
  ): Promise<void> {
    const supabase = getSupabase(env);
    if (supabase) {
      const payload = {
        id: wish.id,
        creatorId: wish.creatorId,
        title: wish.title,
        description: wish.description ?? '',
        category: wish.category ?? '',
        priority: wish.priority ?? 'medium',
        tags: Array.isArray(wish.tags) ? wish.tags : [],
        estimatedTime: wish.estimatedTime || 0,
        estimatedCost: wish.estimatedCost || 0,
        status: wish.status || 'pending',
      };
      let { error } = await supabase.from('wishes').insert(payload);
      if (error && isColumnError(error)) {
        const retry = await supabase.from('wishes').insert(toLowerKeys(payload));
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return;
    }

    await pool.query(
      'INSERT INTO wishes (id, creatorId, title, description, category, priority, tags, estimatedTime, estimatedCost, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        wish.id,
        wish.creatorId,
        wish.title,
        wish.description ?? '',
        wish.category ?? '',
        wish.priority ?? 'medium',
        JSON.stringify(wish.tags || []),
        wish.estimatedTime || 0,
        wish.estimatedCost || 0,
        wish.status || 'pending',
      ],
      env
    );
  },

  async getWishById(id: string, env?: any): Promise<any | null> {
    const supabase = getSupabase(env);
    if (supabase) {
      const { data, error } = await supabase.from('wishes').select('*').eq('id', id).limit(1);
      if (error) throw new Error(error.message);
      return data && data.length > 0 ? normalizeRow(data[0]) : null;
    }
    const [rows] = await pool.query('SELECT * FROM wishes WHERE id = ?', [id], env);
    return rows[0] || null;
  },

  async updateWishStatus(
    id: string,
    fields: { status: string; actualTime?: number; actualCost?: number },
    env?: any
  ): Promise<void> {
    const supabase = getSupabase(env);
    if (supabase) {
      const updatePayload: Record<string, any> = { status: fields.status };
      if (fields.actualTime !== undefined) updatePayload.actualTime = fields.actualTime;
      if (fields.actualCost !== undefined) updatePayload.actualCost = fields.actualCost;

      let { error } = await supabase.from('wishes').update(updatePayload).eq('id', id);
      if (error && isColumnError(error)) {
        const retry = await supabase.from('wishes').update(toLowerKeys(updatePayload)).eq('id', id);
        error = retry.error;
      }
      if (error) throw new Error(error.message);

      if (fields.status === 'fulfilled') {
        let { error: logErr } = await supabase
          .from('fulfillment_logs')
          .update({ isPublic: true })
          .eq('wishId', id);
        if (logErr && isColumnError(logErr)) {
          const retryLog = await supabase
            .from('fulfillment_logs')
            .update({ ispublic: true })
            .eq('wishid', id);
          logErr = retryLog.error;
        }
        if (logErr) throw new Error(logErr.message);
      }
      return;
    }

    let query = 'UPDATE wishes SET status = ?';
    const params: any[] = [fields.status];
    if (fields.actualTime !== undefined) {
      query += ', actualTime = ?';
      params.push(fields.actualTime);
    }
    if (fields.actualCost !== undefined) {
      query += ', actualCost = ?';
      params.push(fields.actualCost);
    }
    query += ' WHERE id = ?';
    params.push(id);

    await pool.query(query, params, env);

    if (fields.status === 'fulfilled') {
      await pool.query('UPDATE fulfillment_logs SET isPublic = TRUE WHERE wishId = ?', [id], env);
    }
  },

  async deleteWish(id: string, env?: any): Promise<void> {
    const supabase = getSupabase(env);
    if (supabase) {
      let { error: logErr } = await supabase.from('fulfillment_logs').delete().eq('wishId', id);
      if (logErr && isColumnError(logErr)) {
        await supabase.from('fulfillment_logs').delete().eq('wishid', id);
      }
      const { error } = await supabase.from('wishes').delete().eq('id', id);
      if (error) throw new Error(error.message);
      return;
    }
    await pool.query('DELETE FROM fulfillment_logs WHERE wishId = ?', [id], env);
    await pool.query('DELETE FROM wishes WHERE id = ?', [id], env);
  },

  async getLogsByWishId(wishId: string, env?: any): Promise<any[]> {
    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('fulfillment_logs')
        .select('*')
        .eq('wishId', wishId)
        .order('createdAt', { ascending: true });
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('fulfillment_logs')
          .select('*')
          .eq('wishid', wishId)
          .order('createdat', { ascending: true });
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return normalizeRows(data || []);
    }
    const [rows] = await pool.query(
      'SELECT * FROM fulfillment_logs WHERE wishId = ? ORDER BY createdAt ASC',
      [wishId],
      env
    );
    return rows;
  },

  async getLogsForUsers(userIds: string[], env?: any): Promise<any[]> {
    const validIds = userIds.filter(Boolean);
    if (validIds.length === 0) return [];

    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('fulfillment_logs')
        .select('*')
        .in('authorId', validIds);
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('fulfillment_logs')
          .select('*')
          .in('authorid', validIds);
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return normalizeRows(data || []);
    }

    const [rows] = await pool.query(
      'SELECT * FROM fulfillment_logs WHERE authorId = ? OR authorId = ?',
      [validIds[0], validIds[1] || ''],
      env
    );
    return rows;
  },

  async getLogById(logId: string, env?: any): Promise<any | null> {
    const supabase = getSupabase(env);
    if (supabase) {
      const { data, error } = await supabase
        .from('fulfillment_logs')
        .select('*')
        .eq('id', logId)
        .limit(1);
      if (error) throw new Error(error.message);
      return data && data.length > 0 ? normalizeRow(data[0]) : null;
    }
    const [rows] = await pool.query('SELECT * FROM fulfillment_logs WHERE id = ?', [logId], env);
    return rows[0] || null;
  },

  async createLog(
    log: { id: string; wishId: string; authorId: string; type: string; content: string },
    env?: any
  ): Promise<void> {
    const supabase = getSupabase(env);
    if (supabase) {
      const payload = {
        id: log.id,
        wishId: log.wishId,
        authorId: log.authorId,
        type: log.type,
        content: log.content,
        isPublic: false,
        showInMemories: true,
      };
      let { error } = await supabase.from('fulfillment_logs').insert(payload);
      if (error && isColumnError(error)) {
        const retry = await supabase.from('fulfillment_logs').insert(toLowerKeys(payload));
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return;
    }
    await pool.query(
      'INSERT INTO fulfillment_logs (id, wishId, authorId, type, content, isPublic, showInMemories) VALUES (?, ?, ?, ?, ?, FALSE, TRUE)',
      [log.id, log.wishId, log.authorId, log.type, log.content],
      env
    );
  },

  async updateLog(
    logId: string,
    fields: { isPublic?: boolean; showInMemories?: boolean },
    env?: any
  ): Promise<void> {
    const updatePayload: Record<string, any> = {};
    if (fields.isPublic !== undefined) updatePayload.isPublic = fields.isPublic;
    if (fields.showInMemories !== undefined) updatePayload.showInMemories = fields.showInMemories;
    if (Object.keys(updatePayload).length === 0) return;

    const supabase = getSupabase(env);
    if (supabase) {
      let { error } = await supabase
        .from('fulfillment_logs')
        .update(updatePayload)
        .eq('id', logId);
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('fulfillment_logs')
          .update(toLowerKeys(updatePayload))
          .eq('id', logId);
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return;
    }

    const updates: string[] = [];
    const params: any[] = [];
    if (fields.isPublic !== undefined) {
      updates.push('isPublic = ?');
      params.push(fields.isPublic);
    }
    if (fields.showInMemories !== undefined) {
      updates.push('showInMemories = ?');
      params.push(fields.showInMemories);
    }
    params.push(logId);
    await pool.query(`UPDATE fulfillment_logs SET ${updates.join(', ')} WHERE id = ?`, params, env);
  },

  async getSecretsBetweenCouple(userId: string, partnerId: string, env?: any): Promise<any[]> {
    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('secrets')
        .select('*')
        .in('authorId', [userId, partnerId])
        .in('targetId', [userId, partnerId])
        .order('createdAt', { ascending: false });

      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('secrets')
          .select('*')
          .in('authorid', [userId, partnerId])
          .in('targetid', [userId, partnerId])
          .order('createdat', { ascending: false });
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);

      const rows = normalizeRows(data || []);
      return rows.filter(
        (s) =>
          (s.authorId === userId && s.targetId === partnerId) ||
          (s.authorId === partnerId && s.targetId === userId)
      );
    }

    const [rows] = await pool.query(
      `SELECT * FROM secrets WHERE
       (authorId = ? AND targetId = ?) OR
       (authorId = ? AND targetId = ?)
       ORDER BY createdAt DESC`,
      [userId, partnerId, partnerId, userId],
      env
    );
    return rows;
  },

  async getSecretsForUsers(userIds: string[], env?: any): Promise<any[]> {
    const validIds = userIds.filter(Boolean);
    if (validIds.length === 0) return [];

    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('secrets')
        .select('*')
        .in('authorId', validIds);
      if (error && isColumnError(error)) {
        const retry = await supabase.from('secrets').select('*').in('authorid', validIds);
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return normalizeRows(data || []);
    }

    const [rows] = await pool.query(
      'SELECT * FROM secrets WHERE authorId = ? OR authorId = ?',
      [validIds[0], validIds[1] || ''],
      env
    );
    return rows;
  },

  async createSecret(
    secret: {
      id: string;
      authorId: string;
      targetId: string;
      type: string;
      content: string;
      requirementTime: number;
    },
    env?: any
  ): Promise<any> {
    const supabase = getSupabase(env);
    if (supabase) {
      const payload = {
        id: secret.id,
        authorId: secret.authorId,
        targetId: secret.targetId,
        type: secret.type,
        content: secret.content,
        requirementTime: Number(secret.requirementTime) || 0,
      };
      let { data, error } = await supabase.from('secrets').insert(payload).select('*').single();
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('secrets')
          .insert(toLowerKeys(payload))
          .select('*')
          .single();
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return normalizeRow(data);
    }

    await pool.query(
      `INSERT INTO secrets (id, authorId, targetId, type, content, requirementTime)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        secret.id,
        secret.authorId,
        secret.targetId,
        secret.type,
        secret.content,
        secret.requirementTime,
      ],
      env
    );
    const [rows] = await pool.query('SELECT * FROM secrets WHERE id = ?', [secret.id], env);
    return rows[0];
  },

  async getSecretById(id: string, env?: any): Promise<any | null> {
    const supabase = getSupabase(env);
    if (supabase) {
      const { data, error } = await supabase.from('secrets').select('*').eq('id', id).limit(1);
      if (error) throw new Error(error.message);
      return data && data.length > 0 ? normalizeRow(data[0]) : null;
    }
    const [rows] = await pool.query('SELECT * FROM secrets WHERE id = ?', [id], env);
    return rows[0] || null;
  },

  async deleteSecret(id: string, env?: any): Promise<void> {
    const supabase = getSupabase(env);
    if (supabase) {
      const { error } = await supabase.from('secrets').delete().eq('id', id);
      if (error) throw new Error(error.message);
      return;
    }
    await pool.query('DELETE FROM secrets WHERE id = ?', [id], env);
  },

  // ---------------------------------------------------------------------------
  // Pairing requests (consent based pairing handshake)
  // ---------------------------------------------------------------------------

  async createPairingRequest(
    req: { id: string; requesterId: string; codeHash: string; expiresAt: Date },
    env?: any
  ): Promise<void> {
    const supabase = getSupabase(env);
    if (supabase) {
      const payload = {
        id: req.id,
        requesterId: req.requesterId,
        codeHash: req.codeHash,
        status: 'pending',
        expiresAt: req.expiresAt.toISOString(),
        createdAt: new Date().toISOString(),
      };
      let { error } = await supabase.from('pairing_requests').insert(payload);
      if (error && isColumnError(error)) {
        const retry = await supabase.from('pairing_requests').insert(toLowerKeys(payload));
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return;
    }
    await pool.query(
      'INSERT INTO pairing_requests (id, requesterId, codeHash, status, expiresAt, createdAt) VALUES (?, ?, ?, ?, ?, ?)',
      [req.id, req.requesterId, req.codeHash, 'pending', req.expiresAt, new Date()],
      env
    );
  },

  async getPendingPairingRequestByCodeHash(codeHash: string, env?: any): Promise<any | null> {
    if (!codeHash) return null;
    const nowMs = Date.now();

    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('pairing_requests')
        .select('*')
        .eq('codeHash', codeHash)
        .eq('status', 'pending')
        .limit(5);
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('pairing_requests')
          .select('*')
          .eq('codehash', codeHash)
          .eq('status', 'pending')
          .limit(5);
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);

      for (const row of normalizeRows(data || [])) {
        const expiresAt = row.expiresAt ? new Date(row.expiresAt).getTime() : NaN;
        if (row.status === 'pending' && Number.isFinite(expiresAt) && expiresAt > nowMs) {
          return row;
        }
      }
      return null;
    }

    const [rows] = await pool.query(
      "SELECT * FROM pairing_requests WHERE codeHash = ? AND status = 'pending' ORDER BY createdAt DESC",
      [codeHash],
      env
    );
    for (const row of rows || []) {
      const expiresAt = row.expiresAt ? new Date(row.expiresAt).getTime() : NaN;
      if (row.status === 'pending' && Number.isFinite(expiresAt) && expiresAt > nowMs) {
        return normalizeRow(row);
      }
    }
    return null;
  },

  async cancelPairingRequestsForUser(requesterId: string, env?: any): Promise<void> {
    const supabase = getSupabase(env);
    if (supabase) {
      let { error } = await supabase
        .from('pairing_requests')
        .update({ status: 'cancelled' })
        .eq('requesterId', requesterId)
        .eq('status', 'pending');
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('pairing_requests')
          .update({ status: 'cancelled' })
          .eq('requesterid', requesterId)
          .eq('status', 'pending');
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return;
    }
    await pool.query(
      "UPDATE pairing_requests SET status = 'cancelled' WHERE requesterId = ? AND status = 'pending'",
      [requesterId],
      env
    );
  },

  /**
   * Atomically consumes a pairing request.
   *
   * Only a request that is still `pending` is transitioned to `accepted`, so
   * two users can never accept the same pairing code in parallel: the loser
   * of the race gets `false` and must not link anybody.
   */
  async markPairingRequestAccepted(id: string, env?: any): Promise<boolean> {
    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('pairing_requests')
        .update({ status: 'accepted' })
        .eq('id', id)
        .eq('status', 'pending')
        .select('id');
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('pairing_requests')
          .update(toLowerKeys({ status: 'accepted' }))
          .eq('id', id)
          .eq('status', 'pending')
          .select('id');
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return Array.isArray(data) && data.length > 0;
    }
    const [res] = await pool.query(
      "UPDATE pairing_requests SET status = 'accepted' WHERE id = ? AND status = 'pending'",
      [id],
      env
    );
    return (res?.affectedRows ?? 0) > 0;
  },

  /**
   * Links two accounts, but only while both of them are still unpaired.
   *
   * Returns `true` only when the row was really changed - a caller can use
   * the result to detect that the account was paired in the meantime.
   */
  async setPartnerIfUnset(
    userId: string,
    partnerId: string,
    env?: any
  ): Promise<boolean> {
    return setPartnerIfUnsetInternal(userId, partnerId, env);
  },

  /** Removes the partner of a user (roll back of a half finished pairing). */
  async clearPartnerId(userId: string, env?: any): Promise<boolean> {
    return clearPartnerIdInternal(userId, env);
  },

  /**
   * Returns the stored token version nonce of a user.
   *
   * The method degrades gracefully: on a database that does not know the
   * column yet it returns `null` instead of throwing, so an un-migrated
   * installation keeps working.
   */
  async getUserTokenVersion(id: string, env?: any): Promise<string | null> {
    const supabase = getSupabase(env);
    if (supabase) {
      let data: any[] | null = null;
      let error: any = null;

      const first = await supabase
        .from('users')
        .select('id, tokenVersion')
        .eq('id', id)
        .limit(1);
      data = first.data;
      error = first.error;

      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('users')
          .select('id, tokenversion')
          .eq('id', id)
          .limit(1);
        data = retry.data;
        error = retry.error;
      }
      if (error) {
        if (isColumnError(error)) return null;
        throw new Error(error.message);
      }
      const row = data && data[0];
      if (!row) return null;
      return readOwnerValue(row, 'tokenVersion') || null;
    }

    try {
      const [rows] = await pool.query('SELECT tokenVersion FROM users WHERE id = ?', [id], env);
      const row = rows && rows[0];
      if (!row) return null;
      return readOwnerValue(row, 'tokenVersion') || null;
    } catch (error: any) {
      if (isColumnError(error)) return null;
      throw error;
    }
  },

  /**
   * Generates a new random token version nonce, stores it and returns it.
   *
   * Rotating the nonce invalidates every JWT that was issued before the
   * rotation (the nonce is copied into the `tv` claim of every token).
   * Returns `null` when the column does not exist yet.
   */
  async rotateUserTokenVersion(id: string, env?: any): Promise<string | null> {
    const tokenVersion = generateTokenVersion();
    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('users')
        .update({ tokenVersion })
        .eq('id', id)
        .select('id');
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('users')
          .update(toLowerKeys({ tokenVersion }))
          .eq('id', id)
          .select('id');
        data = retry.data;
        error = retry.error;
      }
      if (error) {
        if (isColumnError(error)) return null;
        throw new Error(error.message);
      }
      if (!Array.isArray(data) || data.length === 0) return null;
      return tokenVersion;
    }

    try {
      const [res] = await pool.query(
        'UPDATE users SET tokenVersion = ? WHERE id = ?',
        [tokenVersion, id],
        env
      );
      return (res?.affectedRows ?? 0) > 0 ? tokenVersion : null;
    } catch (error: any) {
      if (isColumnError(error)) return null;
      throw error;
    }
  },

  async createUserSession(
    session: {
      id: string;
      userId: string;
      tokenHash: string;
      deviceId: string;
      deviceName?: string | null;
      expiresAt: Date;
    },
    env?: any
  ): Promise<boolean> {
    const nowIso = new Date().toISOString();
    const expiresIso = session.expiresAt.toISOString();
    const supabase = getSupabase(env);
    if (supabase) {
      const payload = {
        id: session.id,
        userId: session.userId,
        tokenHash: session.tokenHash,
        deviceId: session.deviceId,
        deviceName: session.deviceName || null,
        expiresAt: expiresIso,
        lastUsedAt: nowIso,
      };
      let { error } = await supabase.from('user_sessions').insert(payload);
      if (error && isColumnError(error)) {
        const retry = await supabase.from('user_sessions').insert(toLowerKeys(payload));
        error = retry.error;
      }
      if (error) {
        if (isMissingTableError(error)) return false;
        throw new Error(error.message);
      }
      return true;
    }

    try {
      await pool.query(
        `INSERT INTO user_sessions (id, userId, tokenHash, deviceId, deviceName, expiresAt, lastUsedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          session.id,
          session.userId,
          session.tokenHash,
          session.deviceId,
          session.deviceName || null,
          session.expiresAt,
          new Date(),
        ],
        env
      );
      return true;
    } catch (error: any) {
      if (isMissingTableError(error)) return false;
      throw error;
    }
  },

  async getUserSessionByTokenHash(tokenHash: string, env?: any): Promise<any | null> {
    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('user_sessions')
        .select('*')
        .eq('tokenHash', tokenHash)
        .limit(1);
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('user_sessions')
          .select('*')
          .eq('tokenhash', tokenHash)
          .limit(1);
        data = retry.data;
        error = retry.error;
      }
      if (error) {
        if (isMissingTableError(error)) return null;
        throw new Error(error.message);
      }
      return data && data.length > 0 ? normalizeRow(data[0]) : null;
    }

    try {
      const [rows] = await pool.query(
        'SELECT * FROM user_sessions WHERE tokenHash = ? LIMIT 1',
        [tokenHash],
        env
      );
      return rows && rows.length > 0 ? normalizeRow(rows[0]) : null;
    } catch (error: any) {
      if (isMissingTableError(error)) return null;
      throw error;
    }
  },

  async rotateUserSession(
    params: {
      id: string;
      expectedTokenHash: string;
      newTokenHash: string;
      expiresAt: Date;
      deviceName?: string | null;
    },
    env?: any
  ): Promise<boolean> {
    const now = new Date();
    const updateFields: Record<string, any> = {
      tokenHash: params.newTokenHash,
      expiresAt: params.expiresAt.toISOString(),
      lastUsedAt: now.toISOString(),
    };
    if (params.deviceName) {
      updateFields.deviceName = params.deviceName;
    }

    const supabase = getSupabase(env);
    if (supabase) {
      let { data, error } = await supabase
        .from('user_sessions')
        .update(updateFields)
        .eq('id', params.id)
        .eq('tokenHash', params.expectedTokenHash)
        .is('revokedAt', null)
        .select('id');
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('user_sessions')
          .update(toLowerKeys(updateFields))
          .eq('id', params.id)
          .eq('tokenhash', params.expectedTokenHash)
          .is('revokedat', null)
          .select('id');
        data = retry.data;
        error = retry.error;
      }
      if (error) {
        if (isMissingTableError(error)) return false;
        throw new Error(error.message);
      }
      return Array.isArray(data) && data.length > 0;
    }

    try {
      const setSql = params.deviceName
        ? 'tokenHash = ?, expiresAt = ?, lastUsedAt = ?, deviceName = ?'
        : 'tokenHash = ?, expiresAt = ?, lastUsedAt = ?';
      const values = params.deviceName
        ? [params.newTokenHash, params.expiresAt, now, params.deviceName, params.id, params.expectedTokenHash]
        : [params.newTokenHash, params.expiresAt, now, params.id, params.expectedTokenHash];
      const [res] = await pool.query(
        `UPDATE user_sessions SET ${setSql} WHERE id = ? AND tokenHash = ? AND revokedAt IS NULL`,
        values,
        env
      );
      return (res?.affectedRows ?? 0) > 0;
    } catch (error: any) {
      if (isMissingTableError(error)) return false;
      throw error;
    }
  },

  async revokeUserSessionById(id: string, env?: any): Promise<void> {
    const revokedAt = new Date();
    const supabase = getSupabase(env);
    if (supabase) {
      let { error } = await supabase
        .from('user_sessions')
        .update({ revokedAt: revokedAt.toISOString() })
        .eq('id', id)
        .is('revokedAt', null);
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('user_sessions')
          .update({ revokedat: revokedAt.toISOString() })
          .eq('id', id)
          .is('revokedat', null);
        error = retry.error;
      }
      if (error && !isMissingTableError(error)) {
        throw new Error(error.message);
      }
      return;
    }

    try {
      await pool.query(
        'UPDATE user_sessions SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL',
        [revokedAt, id],
        env
      );
    } catch (error: any) {
      if (!isMissingTableError(error)) throw error;
    }
  },

  async revokeUserSessionsByDevice(userId: string, deviceId: string, env?: any): Promise<void> {
    const revokedAt = new Date();
    const supabase = getSupabase(env);
    if (supabase) {
      let { error } = await supabase
        .from('user_sessions')
        .update({ revokedAt: revokedAt.toISOString() })
        .eq('userId', userId)
        .eq('deviceId', deviceId)
        .is('revokedAt', null);
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('user_sessions')
          .update({ revokedat: revokedAt.toISOString() })
          .eq('userid', userId)
          .eq('deviceid', deviceId)
          .is('revokedat', null);
        error = retry.error;
      }
      if (error && !isMissingTableError(error)) {
        throw new Error(error.message);
      }
      return;
    }

    try {
      await pool.query(
        'UPDATE user_sessions SET revokedAt = ? WHERE userId = ? AND deviceId = ? AND revokedAt IS NULL',
        [revokedAt, userId, deviceId],
        env
      );
    } catch (error: any) {
      if (!isMissingTableError(error)) throw error;
    }
  },

  async revokeAllUserSessions(userId: string, env?: any): Promise<void> {
    const revokedAt = new Date();
    const supabase = getSupabase(env);
    if (supabase) {
      let { error } = await supabase
        .from('user_sessions')
        .update({ revokedAt: revokedAt.toISOString() })
        .eq('userId', userId)
        .is('revokedAt', null);
      if (error && isColumnError(error)) {
        const retry = await supabase
          .from('user_sessions')
          .update({ revokedat: revokedAt.toISOString() })
          .eq('userid', userId)
          .is('revokedat', null);
        error = retry.error;
      }
      if (error && !isMissingTableError(error)) {
        throw new Error(error.message);
      }
      return;
    }

    try {
      await pool.query(
        'UPDATE user_sessions SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL',
        [revokedAt, userId],
        env
      );
    } catch (error: any) {
      if (!isMissingTableError(error)) throw error;
    }
  },

  async getPairingRequestById(id: string, env?: any): Promise<any | null> {
    const supabase = getSupabase(env);
    if (supabase) {
      const { data, error } = await supabase
        .from('pairing_requests')
        .select('*')
        .eq('id', id)
        .limit(1);
      if (error) throw new Error(error.message);
      return data && data.length > 0 ? normalizeRow(data[0]) : null;
    }
    const [rows] = await pool.query('SELECT * FROM pairing_requests WHERE id = ?', [id], env);
    return rows && rows.length > 0 ? normalizeRow(rows[0]) : null;
  },

  /**
   * Imports a backup archive.
   *
   * When `allowedUserIds` is provided the import is restricted to the given
   * accounts: every row that belongs to a foreign account is DROPPED (it is
   * neither rewritten nor upserted) and existing rows of foreign accounts are
   * never overwritten. The method returns the number of dropped rows.
   *
   * Independently of `allowedUserIds` an imported row never changes the owner
   * of an already existing row: an archive row whose primary key collides
   * with an existing row of a different owner is DROPPED instead of being
   * written. Fulfillment logs may only reference a wish that is part of the
   * import itself.
   */
  async importBackupData(
    data: { wishes: any[]; logs: any[]; secrets: any[] },
    env?: any,
    allowedUserIds?: string[]
  ): Promise<number> {
    const rawWishes = Array.isArray(data?.wishes) ? data.wishes : [];
    const rawLogs = Array.isArray(data?.logs) ? data.logs : [];
    const rawSecrets = Array.isArray(data?.secrets) ? data.secrets : [];

    let wishes = rawWishes;
    let logs = rawLogs;
    let secrets = rawSecrets;

    if (Array.isArray(allowedUserIds)) {
      const allowed = new Set(allowedUserIds.filter(Boolean).map((id) => String(id)));

      // Ownership filter - single source of truth, shared with the HTTP layer.
      wishes = filterBackupWishes(rawWishes, allowedUserIds);
      secrets = filterBackupSecrets(rawSecrets, allowedUserIds);

      // An imported row must never take over an existing row of a foreign
      // account (the archive controls the primary key of every row).
      const foreignWishIds = await findForeignOwnedIds(
        'wishes',
        wishes.map((wish: any) => (wish && wish.id ? String(wish.id) : '')),
        ['creatorId'],
        allowed,
        env
      );
      wishes = wishes.filter((wish: any) => !foreignWishIds.has(String(wish?.id)));

      // The allowed wish ids MUST be derived from the FINAL wish list (i.e.
      // after the rows whose primary key already belongs to a foreign account
      // have been dropped). Deriving them earlier would let a crafted archive
      // insert a fulfillment log into a wish of a foreign account.
      const allowedWishIds = wishes
        .map((wish: any) => (wish && wish.id ? String(wish.id) : ''))
        .filter(Boolean);
      logs = filterBackupLogs(rawLogs, allowedUserIds, allowedWishIds);

      const [foreignLogIds, foreignSecretIds] = await Promise.all([
        findForeignOwnedIds(
          'fulfillment_logs',
          logs.map((log: any) => (log && log.id ? String(log.id) : '')),
          ['authorId'],
          allowed,
          env
        ),
        findForeignOwnedIds(
          'secrets',
          secrets.map((secret: any) => (secret && secret.id ? String(secret.id) : '')),
          ['authorId', 'targetId'],
          allowed,
          env
        ),
      ]);

      logs = logs.filter((log: any) => !foreignLogIds.has(String(log?.id)));
      secrets = secrets.filter((secret: any) => !foreignSecretIds.has(String(secret?.id)));
    }

    // An imported row must never change the owner of an existing row: the
    // archive controls the primary key of every row, so a crafted archive
    // could otherwise rewrite (and steal) a row of another account - even
    // when that account is part of the allowed set (e.g. the partner).
    //
    // The PostgreSQL branch enforces this with an
    // `WHERE <owner> = EXCLUDED.<owner>` clause; the Supabase branch upserts
    // the whole row, so the conflicting rows are dropped here for BOTH
    // runtimes.
    const [mismatchedWishIds, mismatchedLogIds, mismatchedSecretIds] = await Promise.all([
      findOwnerMismatchIds('wishes', wishes, ['creatorId'], env),
      findOwnerMismatchIds('fulfillment_logs', logs, ['authorId'], env),
      findOwnerMismatchIds('secrets', secrets, ['authorId', 'targetId'], env),
    ]);

    wishes = wishes.filter((wish: any) => !mismatchedWishIds.has(String(wish?.id)));
    logs = logs.filter((log: any) => !mismatchedLogIds.has(String(log?.id)));
    secrets = secrets.filter((secret: any) => !mismatchedSecretIds.has(String(secret?.id)));

    const dropped =
      rawWishes.length -
      wishes.length +
      (rawLogs.length - logs.length) +
      (rawSecrets.length - secrets.length);

    const supabase = getSupabase(env);
    if (supabase) {
      for (const rawWish of wishes) {
        const w = normalizeRow(rawWish);
        const wishPayload = {
          id: w.id,
          creatorId: w.creatorId,
          title: w.title,
          description: w.description ?? '',
          category: w.category ?? '',
          priority: w.priority ?? 'medium',
          tags: Array.isArray(w.tags) ? w.tags : [],
          estimatedTime: w.estimatedTime ?? 0,
          estimatedCost: w.estimatedCost ?? 0,
          status: w.status || 'pending',
          createdAt: w.createdAt ? new Date(w.createdAt).toISOString() : new Date().toISOString(),
          actualTime: w.actualTime ?? null,
          actualCost: w.actualCost ?? null,
        };
        let { error } = await supabase.from('wishes').upsert(wishPayload, { onConflict: 'id' });
        if (error && isColumnError(error)) {
          const retry = await supabase
            .from('wishes')
            .upsert(toLowerKeys(wishPayload), { onConflict: 'id' });
          error = retry.error;
        }
        if (error) throw new Error(error.message);
      }

      for (const rawLog of logs) {
        const l = normalizeRow(rawLog);
        const logPayload = {
          id: l.id,
          wishId: l.wishId,
          authorId: l.authorId,
          type: l.type,
          content: l.content,
          isPublic: Boolean(l.isPublic),
          showInMemories: l.showInMemories !== undefined ? Boolean(l.showInMemories) : true,
          createdAt: l.createdAt ? new Date(l.createdAt).toISOString() : new Date().toISOString(),
        };
        let { error } = await supabase
          .from('fulfillment_logs')
          .upsert(logPayload, { onConflict: 'id' });
        if (error && isColumnError(error)) {
          const retry = await supabase
            .from('fulfillment_logs')
            .upsert(toLowerKeys(logPayload), { onConflict: 'id' });
          error = retry.error;
        }
        if (error) throw new Error(error.message);
      }

      for (const rawSecret of secrets) {
        const s = normalizeRow(rawSecret);
        const secretPayload = {
          id: s.id,
          authorId: s.authorId,
          targetId: s.targetId,
          type: s.type,
          content: s.content,
          requirementTime: Number(s.requirementTime) || 0,
          createdAt: s.createdAt ? new Date(s.createdAt).toISOString() : new Date().toISOString(),
        };
        let { error } = await supabase.from('secrets').upsert(secretPayload, { onConflict: 'id' });
        if (error && isColumnError(error)) {
          const retry = await supabase
            .from('secrets')
            .upsert(toLowerKeys(secretPayload), { onConflict: 'id' });
          error = retry.error;
        }
        if (error) throw new Error(error.message);
      }
      return dropped;
    }

    const connection = await pool.getConnection(env);
    try {
      await connection.beginTransaction();

      for (const rawWish of wishes) {
        const w = normalizeRow(rawWish);
        await connection.query(
          `INSERT INTO wishes (id, creatorId, title, description, category, priority, tags, estimatedTime, estimatedCost, status, createdAt, actualTime, actualCost)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             title = EXCLUDED.title,
             description = EXCLUDED.description,
             category = EXCLUDED.category,
             priority = EXCLUDED.priority,
             tags = EXCLUDED.tags,
             estimatedTime = EXCLUDED.estimatedTime,
             estimatedCost = EXCLUDED.estimatedCost,
             status = EXCLUDED.status,
             actualTime = EXCLUDED.actualTime,
             actualCost = EXCLUDED.actualCost
           WHERE wishes.creatorId = EXCLUDED.creatorId`,
          [
            w.id,
            w.creatorId,
            w.title,
            w.description,
            w.category,
            w.priority,
            JSON.stringify(Array.isArray(w.tags) ? w.tags : []),
            w.estimatedTime ?? 0,
            w.estimatedCost ?? 0,
            w.status || 'pending',
            w.createdAt ? new Date(w.createdAt) : new Date(),
            w.actualTime ?? null,
            w.actualCost ?? null,
          ]
        );
      }

      for (const rawLog of logs) {
        const l = normalizeRow(rawLog);
        await connection.query(
          `INSERT INTO fulfillment_logs (id, wishId, authorId, type, content, isPublic, showInMemories, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             content = EXCLUDED.content,
             isPublic = EXCLUDED.isPublic,
             showInMemories = EXCLUDED.showInMemories
           WHERE fulfillment_logs.authorId = EXCLUDED.authorId`,
          [
            l.id,
            l.wishId,
            l.authorId,
            l.type,
            l.content,
            Boolean(l.isPublic),
            l.showInMemories !== undefined ? Boolean(l.showInMemories) : true,
            l.createdAt ? new Date(l.createdAt) : new Date(),
          ]
        );
      }

      for (const rawSecret of secrets) {
        const s = normalizeRow(rawSecret);
        await connection.query(
          `INSERT INTO secrets (id, authorId, targetId, type, content, requirementTime, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             content = EXCLUDED.content,
             requirementTime = EXCLUDED.requirementTime
           WHERE secrets.authorId = EXCLUDED.authorId AND secrets.targetId = EXCLUDED.targetId`,
          [
            s.id,
            s.authorId,
            s.targetId,
            s.type,
            s.content,
            Number(s.requirementTime) || 0,
            s.createdAt ? new Date(s.createdAt) : new Date(),
          ]
        );
      }

      await connection.commit();
    } catch (dbErr) {
      await connection.rollback();
      throw dbErr;
    } finally {
      connection.release();
    }

    return dropped;
  },
};

export async function initDb(env?: any): Promise<void> {
  const supabase = getSupabase(env);
  if (supabase) {
    console.log('Supabase client configured and ready.');
    return;
  }

  const hasPgConfig =
    getEnvVar(env, 'DATABASE_URL') ||
    getEnvVar(env, 'SUPABASE_DB_URL') ||
    getEnvVar(env, 'POSTGRES_URL') ||
    getEnvVar(env, 'DB_HOST');

  if (!hasPgConfig) {
    console.log('No DATABASE_URL or SUPABASE_URL configured yet; skipping auto DDL init.');
    return;
  }

  const pgExecutor = await getPgExecutor(env);
  const client = await pgExecutor.getConnection();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(255) PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        nickname VARCHAR(255),
        "partnerId" VARCHAR(255) REFERENCES users(id) ON DELETE SET NULL,
        "recoveryKey" VARCHAR(255) DEFAULT NULL,
        "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS wishes (
        id VARCHAR(255) PRIMARY KEY,
        "creatorId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title VARCHAR(255) NOT NULL,
        description TEXT,
        category VARCHAR(255),
        priority VARCHAR(255),
        tags JSONB DEFAULT '[]'::jsonb,
        "estimatedTime" DOUBLE PRECISION DEFAULT 0,
        "estimatedCost" DECIMAL(10, 2) DEFAULT 0,
        "actualTime" DOUBLE PRECISION DEFAULT NULL,
        "actualCost" DECIMAL(10, 2) DEFAULT NULL,
        status VARCHAR(50) CHECK (status IN ('pending', 'in_progress', 'fulfilled')) DEFAULT 'pending',
        "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS fulfillment_logs (
        id VARCHAR(255) PRIMARY KEY,
        "wishId" VARCHAR(255) NOT NULL REFERENCES wishes(id) ON DELETE CASCADE,
        "authorId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type VARCHAR(50) CHECK (type IN ('text', 'image', 'video')) NOT NULL,
        content TEXT NOT NULL,
        "isPublic" BOOLEAN DEFAULT FALSE,
        "showInMemories" BOOLEAN DEFAULT TRUE,
        "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS secrets (
        id VARCHAR(255) PRIMARY KEY,
        "authorId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        "targetId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type VARCHAR(50) CHECK (type IN ('text', 'image', 'video')) NOT NULL,
        content TEXT NOT NULL,
        "requirementTime" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS password_reset_requests (
        id VARCHAR(255) PRIMARY KEY,
        "userId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        "partnerId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code VARCHAR(255),
        status VARCHAR(50) CHECK (status IN ('pending', 'approved', 'used')) DEFAULT 'pending',
        "expiresAt" TIMESTAMPTZ NULL,
        "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS pairing_requests (
        id VARCHAR(255) PRIMARY KEY,
        "requesterId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        "codeHash" VARCHAR(255) NOT NULL,
        status VARCHAR(50) CHECK (status IN ('pending', 'accepted', 'cancelled')) DEFAULT 'pending',
        "expiresAt" TIMESTAMPTZ NOT NULL,
        "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_pairing_requests_requester_id ON pairing_requests("requesterId");
      CREATE INDEX IF NOT EXISTS idx_pairing_requests_code_hash ON pairing_requests("codeHash");

      -- Token version: a random nonce that is copied into every issued JWT.
      -- Rotating it invalidates all previously issued tokens.
      ALTER TABLE users ADD COLUMN IF NOT EXISTS "tokenVersion" VARCHAR(64) DEFAULT NULL;

      -- User sessions: revocable, device-bound refresh tokens for native mobile apps.
      CREATE TABLE IF NOT EXISTS user_sessions (
        id VARCHAR(255) PRIMARY KEY,
        "userId" VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        "tokenHash" VARCHAR(128) NOT NULL UNIQUE,
        "deviceId" VARCHAR(128) NOT NULL,
        "deviceName" VARCHAR(128) DEFAULT NULL,
        "expiresAt" TIMESTAMPTZ NOT NULL,
        "lastUsedAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        "revokedAt" TIMESTAMPTZ DEFAULT NULL,
        "createdAt" TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions("userId");
      CREATE INDEX IF NOT EXISTS idx_user_sessions_user_device ON user_sessions("userId", "deviceId");
      CREATE INDEX IF NOT EXISTS idx_user_sessions_token_hash ON user_sessions("tokenHash");
    `);
    console.log('PostgreSQL tables initialized successfully.');
  } finally {
    client.release();
  }
}

export default pool;
