/**
 * Minimal in-memory fixed-window rate limiter.
 *
 * IMPORTANT (Cloudflare Workers): the `buckets` Map below lives inside a
 * single Worker *isolate*. It is therefore a best-effort defence only - a
 * large scale attacker is distributed over many isolates and each isolate
 * keeps its own counters. The same is true for the Node.js entrypoint when
 * it runs behind more than one process/instance.
 *
 * A complete deployment MUST additionally configure upstream rate limiting
 * (Cloudflare WAF / "Rate limiting rules" / API Shield) on the routes below.
 * This module is the in-application second layer that also works for the
 * self-hosted Node.js deployment.
 *
 * The client IP is derived from the socket address on Node.js (see
 * {@link getClientIp}); the proxy headers are only honoured when `TRUST_PROXY`
 * is enabled. The limiters that target a single account additionally keep a
 * per-account budget, so rotating the source address does not reset it.
 */

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimitOptions {
  windowMs: number;
  max: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/** Module level store shared by every limiter instance. */
const buckets = new Map<string, Bucket>();

/** Number of buckets after which expired entries are swept out. */
const CLEANUP_THRESHOLD = 500;

/** Hard cap so a flood of unique keys cannot exhaust the isolate memory. */
const MAX_BUCKETS = 10000;

let namespaceCounter = 0;

function now(): number {
  return Date.now();
}

/** Removes expired buckets; called whenever the map grew past the threshold. */
function sweepExpiredBuckets(reference: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= reference) {
      buckets.delete(key);
    }
  }
  if (buckets.size > MAX_BUCKETS) {
    const excess = buckets.size - MAX_BUCKETS;
    let removed = 0;
    for (const key of buckets.keys()) {
      buckets.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

/**
 * Creates a fixed-window limiter. Each limiter instance owns its own key
 * namespace, so two limiters with different budgets never share a counter.
 */
export function createRateLimiter(
  options: RateLimitOptions
): (key: string) => RateLimitResult {
  const windowMs = Math.max(1, options.windowMs);
  const max = Math.max(1, options.max);
  namespaceCounter += 1;
  const namespace = `l${namespaceCounter}`;

  return (key: string): RateLimitResult => {
    const timestamp = now();

    if (buckets.size > CLEANUP_THRESHOLD) {
      sweepExpiredBuckets(timestamp);
    }

    const bucketKey = `${namespace}:${key}`;
    const existing = buckets.get(bucketKey);

    if (!existing || existing.resetAt <= timestamp) {
      buckets.set(bucketKey, { count: 1, resetAt: timestamp + windowMs });
      return { ok: true, remaining: Math.max(0, max - 1), retryAfterSeconds: 0 };
    }

    existing.count += 1;

    if (existing.count > max) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((existing.resetAt - timestamp) / 1000)
      );
      return { ok: false, remaining: 0, retryAfterSeconds };
    }

    return {
      ok: true,
      remaining: Math.max(0, max - existing.count),
      retryAfterSeconds: 0,
    };
  };
}

function readHeader(
  headers: Headers | Record<string, any>,
  name: string
): string {
  if (!headers) return '';
  const lower = name.toLowerCase();

  if (typeof (headers as Headers).get === 'function') {
    return ((headers as Headers).get(name) || '').trim();
  }

  const record = headers as Record<string, any>;
  let value: any = record[lower];
  if (value === undefined) {
    for (const key of Object.keys(record)) {
      if (key.toLowerCase() === lower) {
        value = record[key];
        break;
      }
    }
  }
  if (Array.isArray(value)) value = value[0];
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

/**
 * Trust configuration for the proxy headers.
 *
 * `TRUST_PROXY` must only be enabled when the app really runs behind a
 * reverse proxy that *overwrites* `CF-Connecting-IP` / `X-Forwarded-For` /
 * `X-Real-IP`. On a directly exposed Node.js server every one of those
 * headers is attacker controlled, so honouring them unconditionally would let
 * a client rotate its "IP" and receive a fresh rate limit bucket for every
 * single request.
 *
 * Accepted values: `true` / `1` / `yes` / `on` (case insensitive).
 */
export function isTrustProxyEnabled(): boolean {
  if (typeof process === 'undefined' || !process.env) return false;
  const raw = String(process.env.TRUST_PROXY ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on';
}

/**
 * Reads the client IP from the proxy headers. Only call this when the
 * headers are known to be set by a trusted proxy.
 * Order: `CF-Connecting-IP` -> `X-Forwarded-For` (first entry) -> `X-Real-IP`.
 */
function readProxyIp(headers: Headers | Record<string, any>): string {
  const cf = readHeader(headers, 'CF-Connecting-IP');
  if (cf) return cf;

  const forwarded = readHeader(headers, 'X-Forwarded-For');
  if (forwarded) {
    const first = forwarded.split(',')[0];
    const trimmed = first ? first.trim() : '';
    if (trimmed) return trimmed;
  }

  const realIp = readHeader(headers, 'X-Real-IP');
  if (realIp) return realIp;

  return '';
}

/**
 * Client IP resolution.
 *
 * - `socketIp` (the Node.js / Express runtime): the socket address is the
 *   only value the client cannot forge, so it is the TRUSTED source. The
 *   proxy headers are only consulted when proxy trust is explicitly enabled
 *   via `TRUST_PROXY`.
 * - no `socketIp` (the Cloudflare Workers runtime): there is no socket
 *   address, but Cloudflare itself sets `CF-Connecting-IP` and the client
 *   cannot forge it, so it may be used. `X-Forwarded-For` / `X-Real-IP` are
 *   only consulted when proxy trust is explicitly enabled.
 *
 * Falls back to `'unknown'` (all clients share one bucket in that case).
 */
export function getClientIp(
  headers: Headers | Record<string, any>,
  socketIp?: string
): string {
  const socket = typeof socketIp === 'string' ? socketIp.trim() : '';

  if (socket) {
    if (isTrustProxyEnabled()) {
      const proxied = readProxyIp(headers);
      if (proxied) return proxied;
    }
    return socket;
  }

  const cf = readHeader(headers, 'CF-Connecting-IP');
  if (cf) return cf;

  if (isTrustProxyEnabled()) {
    const proxied = readProxyIp(headers);
    if (proxied) return proxied;
  }

  return 'unknown';
}

/**
 * Reads a positive number from the environment (Node.js only - the Workers
 * bundle has no `process.env`). Returns `null` for missing or invalid values.
 */
function readEnvNumber(key: string): number | null {
  if (typeof process === 'undefined' || !process.env) return null;
  const raw = process.env[key];
  if (raw === undefined || raw === null) return null;
  const parsed = Number(String(raw).trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

/**
 * Documented global overrides (`.env.example`): `RATE_LIMIT_WINDOW_MS` and
 * `RATE_LIMIT_MAX`. A positive value wins over the per endpoint default.
 */
const ENV_WINDOW_MS = readEnvNumber('RATE_LIMIT_WINDOW_MS');
const ENV_MAX = readEnvNumber('RATE_LIMIT_MAX');

/** Applies the global overrides to a per endpoint budget. */
function withEnvOverrides(options: RateLimitOptions): RateLimitOptions {
  return {
    windowMs: ENV_WINDOW_MS !== null ? ENV_WINDOW_MS : options.windowMs,
    max: ENV_MAX !== null ? ENV_MAX : options.max,
  };
}

/** login / register / forgot-password request */
export const AUTH_RATE_LIMIT: RateLimitOptions = withEnvOverrides({
  windowMs: 15 * 60 * 1000,
  max: 10,
});

/** reset-with-code / recovery key verification */
export const CODE_RATE_LIMIT: RateLimitOptions = withEnvOverrides({
  windowMs: 15 * 60 * 1000,
  max: 5,
});

/** pairing two accounts */
export const PAIR_RATE_LIMIT: RateLimitOptions = withEnvOverrides({
  windowMs: 15 * 60 * 1000,
  max: 20,
});

/** media uploads */
export const UPLOAD_RATE_LIMIT: RateLimitOptions = withEnvOverrides({
  windowMs: 60 * 1000,
  max: 30,
});

/** generic API traffic */
export const GENERIC_RATE_LIMIT: RateLimitOptions = withEnvOverrides({
  windowMs: 60 * 1000,
  max: 120,
});

/**
 * The per-account counter is intentionally more generous than the per-IP one:
 * it stops an attacker from rotating source addresses, but it must not make it
 * trivial to lock a victim out of their own account.
 */
const ACCOUNT_LIMIT_MULTIPLIER = 4;

const authLimiter = createRateLimiter(AUTH_RATE_LIMIT);
const codeLimiter = createRateLimiter(CODE_RATE_LIMIT);
const pairLimiter = createRateLimiter(PAIR_RATE_LIMIT);
const uploadLimiter = createRateLimiter(UPLOAD_RATE_LIMIT);
const genericLimiter = createRateLimiter(GENERIC_RATE_LIMIT);

const accountAuthLimiter = createRateLimiter({
  windowMs: AUTH_RATE_LIMIT.windowMs,
  max: AUTH_RATE_LIMIT.max * ACCOUNT_LIMIT_MULTIPLIER,
});

const accountCodeLimiter = createRateLimiter({
  windowMs: CODE_RATE_LIMIT.windowMs,
  max: CODE_RATE_LIMIT.max * ACCOUNT_LIMIT_MULTIPLIER,
});

const accountPairLimiter = createRateLimiter({
  windowMs: PAIR_RATE_LIMIT.windowMs,
  max: PAIR_RATE_LIMIT.max * ACCOUNT_LIMIT_MULTIPLIER,
});

const accountUploadLimiter = createRateLimiter({
  windowMs: UPLOAD_RATE_LIMIT.windowMs,
  max: UPLOAD_RATE_LIMIT.max * ACCOUNT_LIMIT_MULTIPLIER,
});

const accountGenericLimiter = createRateLimiter({
  windowMs: GENERIC_RATE_LIMIT.windowMs,
  max: GENERIC_RATE_LIMIT.max * ACCOUNT_LIMIT_MULTIPLIER,
});

function normalizeIdentifier(identifier?: string): string {
  return String(identifier ?? '').trim().toLowerCase();
}

/**
 * `ip` alone, or `ip|identifier` when an identifier (e.g. the e-mail address)
 * is supplied, so that one attacker cannot lock out every user of the app.
 */
function buildKey(ip: string, identifier?: string): string {
  const normalizedIp = String(ip ?? '').trim() || 'unknown';
  if (identifier === undefined || identifier === null) return normalizedIp;
  const normalizedIdentifier = normalizeIdentifier(identifier);
  if (normalizedIdentifier === '') return normalizedIp;
  return `${normalizedIp}|${normalizedIdentifier}`;
}

/**
 * Consumes one attempt of the account scoped budget (identifier only), so that
 * rotating the source address does not reset the per-account counter.
 */
function consumeAccountBudget(
  limiter: (key: string) => RateLimitResult,
  identifier?: string
): RateLimitResult | null {
  const normalizedIdentifier = normalizeIdentifier(identifier);
  if (normalizedIdentifier === '') return null;
  return limiter(`acct:${normalizedIdentifier}`);
}

/** Rate limit for `/api/auth/login`, `/register` and `/forgot-password/request`. */
export function limitAuthAttempt(
  ip: string,
  identifier?: string
): RateLimitResult {
  const account = consumeAccountBudget(accountAuthLimiter, identifier);
  if (account && !account.ok) return account;
  return authLimiter(buildKey(ip, identifier));
}

/** Rate limit for `/api/auth/forgot-password/reset-with-code` and recovery keys. */
export function limitCodeAttempt(
  ip: string,
  identifier?: string
): RateLimitResult {
  const account = consumeAccountBudget(accountCodeLimiter, identifier);
  if (account && !account.ok) return account;
  return codeLimiter(buildKey(ip, identifier));
}

/**
 * Rate limit for `/api/users/pair`.
 *
 * The per-IP budget is shared by every account, and the optional identifier
 * (the user id) additionally consumes a per-account budget. Rotating the
 * source address therefore does not reset the budget.
 */
export function limitPairAttempt(
  ip: string,
  identifier?: string
): RateLimitResult {
  const account = consumeAccountBudget(accountPairLimiter, identifier);
  if (account && !account.ok) return account;
  return pairLimiter(buildKey(ip));
}

/**
 * Rate limit for `/api/upload`.
 *
 * Same as above: a shared per-IP budget plus an optional per-account budget
 * keyed by the user id.
 */
export function limitUploadAttempt(
  ip: string,
  identifier?: string
): RateLimitResult {
  const account = consumeAccountBudget(accountUploadLimiter, identifier);
  if (account && !account.ok) return account;
  return uploadLimiter(buildKey(ip));
}

/**
 * Rate limit for generic API traffic.
 *
 * The per-IP budget is shared by every account; the optional identifier (the
 * user id) additionally consumes a per-account budget, so rotating the source
 * address does not reset the counter.
 */
export function limitGenericRequest(
  ip: string,
  identifier?: string
): RateLimitResult {
  const account = consumeAccountBudget(accountGenericLimiter, identifier);
  if (account && !account.ok) return account;
  return genericLimiter(buildKey(ip));
}

/** Drops every counter (used by the test suite). */
export function resetRateLimiters(): void {
  buckets.clear();
}
