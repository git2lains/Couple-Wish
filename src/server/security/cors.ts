/**
 * Cross-Origin Resource Sharing hardening.
 *
 * The API used to answer every request with `Access-Control-Allow-Origin: *`
 * while also allowing the `Authorization` header. That combination lets any
 * website on the internet talk to the API from a victim's browser and read
 * the responses (including the responses of an authenticated session).
 *
 * The fix is an explicit allowlist:
 *   - `ALLOWED_ORIGINS`   : comma separated list of web origins that may call
 *                            the API (e.g. "https://couple-wish.pages.dev").
 *   - native app origins  : always allowed (Capacitor WebView + local dev).
 *
 * When the request carries an `Origin` that is not allowlisted we deliberately
 * return NO `Access-Control-Allow-Origin` header at all, so the browser blocks
 * the cross-origin read (instead of us echoing `*`).
 */

/**
 * Origins that are always allowed:
 *  - `capacitor://localhost`  : Capacitor Android WebView (the native app).
 *  - `http(s)://localhost`    : local development / native fetch.
 */
export const NATIVE_APP_ORIGINS = [
  'capacitor://localhost',
  'https://localhost',
  'http://localhost',
];

const ALLOW_HEADERS = 'Content-Type, Authorization, X-Client-Platform';
const ALLOW_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const MAX_AGE = '86400';

/**
 * Reads a configuration value from a runtime env binding (Cloudflare Workers)
 * and falls back to `process.env` (Node.js entrypoint).
 */
export function readEnv(env: any, key: string): string | undefined {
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

/**
 * The full allowlist: `ALLOWED_ORIGINS` (comma separated) + native app origins.
 * Trimmed, de-duplicated and lower-cased.
 *
 * A literal `*` inside `ALLOWED_ORIGINS` is an explicit opt-in to "allow
 * every origin". It is handled separately (see {@link isOriginAllowed}) and
 * never ends up in this list, because the response must echo the concrete
 * origin instead of the literal `*` (the API uses credentials).
 */
export function getAllowedOrigins(env?: any): string[] {
  const configured = (readEnv(env, 'ALLOWED_ORIGINS') || '')
    .split(',')
    .map((origin) => origin.trim().toLowerCase())
    .filter((origin) => origin !== '' && origin !== '*');

  const all = configured.concat(NATIVE_APP_ORIGINS.map((origin) => origin.toLowerCase()));
  return Array.from(new Set(all));
}

/** `true` when `ALLOWED_ORIGINS` contains the explicit `*` wildcard. */
export function isWildcardOrigin(env?: any): boolean {
  return (readEnv(env, 'ALLOWED_ORIGINS') || '')
    .split(',')
    .map((origin) => origin.trim().toLowerCase())
    .includes('*');
}

/**
 * A request without an `Origin` header is same-origin, a native fetch or a
 * server-to-server call - those are not subject to CORS, so they are allowed.
 * A request WITH an `Origin` is only allowed when the origin is on the list.
 */
export function isOriginAllowed(
  origin: string | null | undefined,
  env?: any
): boolean {
  if (origin === null || origin === undefined) return true;
  const normalized = String(origin).trim().toLowerCase();
  if (normalized === '') return true;
  if (isWildcardOrigin(env)) return true;
  return getAllowedOrigins(env).indexOf(normalized) !== -1;
}

/**
 * Builds the CORS headers for a response.
 *
 *  - disallowed origin  -> `{}` (no `Access-Control-Allow-Origin` at all)
 *  - allowed origin     -> the exact origin is echoed, credentials allowed
 *  - no origin header   -> the "safe defaults" without `Allow-Origin`
 */
export function buildCorsHeaders(
  origin: string | null | undefined,
  env?: any
): Record<string, string> {
  const trimmed =
    origin === null || origin === undefined ? '' : String(origin).trim();

  if (trimmed === '') {
    // No Origin header: same-origin / native fetch / server-to-server.
    // Browsers do not need `Access-Control-Allow-Origin` in that case.
    return {
      'Access-Control-Allow-Headers': ALLOW_HEADERS,
      'Access-Control-Allow-Methods': ALLOW_METHODS,
      'Access-Control-Max-Age': MAX_AGE,
      'Vary': 'Origin',
    };
  }

  if (!isOriginAllowed(trimmed, env)) {
    // No `Access-Control-Allow-Origin` -> the browser refuses the read.
    return {};
  }

  return {
    'Access-Control-Allow-Headers': ALLOW_HEADERS,
    'Access-Control-Allow-Methods': ALLOW_METHODS,
    'Access-Control-Max-Age': MAX_AGE,
    'Vary': 'Origin',
    // Echo the exact origin the client sent - never `*`, because the API uses
    // the `Authorization: Bearer` scheme and therefore needs credentials.
    'Access-Control-Allow-Origin': trimmed,
    'Access-Control-Allow-Credentials': 'true',
  };
}

/**
 * `OPTIONS` preflight response.
 *  - allowed origin -> 204 + CORS headers
 *  - denied origin  -> 403 without any CORS headers
 */
export function buildPreflightResponse(
  origin: string | null | undefined,
  env?: any
): Response {
  if (!isOriginAllowed(origin, env)) {
    return new Response(null, { status: 403, headers: {} });
  }
  return new Response(null, {
    status: 204,
    headers: buildCorsHeaders(origin, env),
  });
}

/**
 * Extracts the `Origin` header from a `Headers` object (Workers/undici) or a
 * plain header record (Node.js / Express). Returns `null` when absent.
 */
export function resolveRequestOrigin(
  headers: Headers | Record<string, any>
): string | null {
  if (!headers) return null;

  if (typeof (headers as Headers).get === 'function') {
    const value = (headers as Headers).get('origin');
    const trimmed = value ? String(value).trim() : '';
    return trimmed === '' ? null : trimmed;
  }

  const record = headers as Record<string, any>;
  let raw: any = record['origin'] ?? record['Origin'] ?? record['ORIGIN'];
  if (raw === undefined) {
    for (const key of Object.keys(record)) {
      if (key.toLowerCase() === 'origin') {
        raw = record[key];
        break;
      }
    }
  }
  if (Array.isArray(raw)) raw = raw[0];
  const trimmed = raw === undefined || raw === null ? '' : String(raw).trim();
  return trimmed === '' ? null : trimmed;
}
