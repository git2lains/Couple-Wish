import bcrypt from 'bcryptjs';
import { signJwt, verifyJwt } from './jwt';
import { v4 as uuidv4 } from 'uuid';
import uzipPkg from 'uzip';
import { db, getSupabase } from './db';
import { uploadToR2, getFromR2, guessContentType } from './r2';
import {
  encryptBackupFiles,
  decryptBackupFiles,
  hasBackupManifest,
  hasBackupManifestMac,
  resolveBackupIterations,
} from './backup-crypto';
import { canModifyWish, canViewWish, canViewWishLogs } from './security/access';
import {
  generateRecoveryKey as authUtilsGenerateRecoveryKey,
  getJwtTtlSeconds,
  isValidEmail,
  MIN_JWT_SECRET_LENGTH,
  normalizeEmail,
  randomNumericCode,
  resolveJwtSecret,
  validatePassword,
} from './security/auth-utils';
import {
  buildCorsHeaders,
  buildPreflightResponse,
  resolveRequestOrigin,
} from './security/cors';
import {
  getEnvFlag,
  isConfigError,
  isRegistrationAllowed,
  MissingConfigError,
  readEnv as readConfigEnv,
} from './security/config';
import {
  getClientIp,
  limitAuthAttempt,
  limitCodeAttempt,
  limitGenericRequest,
  limitPairAttempt,
  limitUploadAttempt,
} from './security/rate-limit';
import {
  handlePairAccept,
  handlePairCancel,
  handlePairRequest,
} from './security/pairing';
import {
  issueMobileSession,
  logoutMobileSession,
  refreshMobileSession,
  revokeAllMobileSessions,
} from './security/sessions';
import {
  MAX_UPLOAD_BYTES,
  resolveUploadExtension,
  safeContentTypeFor,
  sanitizeUpload,
} from './security/upload-policy';

const uzip: any = (uzipPkg as any).default || uzipPkg;

const LOG_TYPES = ['text', 'image', 'video'];
const WISH_STATUSES = ['pending', 'in_progress', 'fulfilled'];

/**
 * Origin independent CORS defaults.
 *
 * `Access-Control-Allow-Origin` is deliberately NOT part of this constant:
 * the API uses the `Authorization: Bearer` scheme and must never answer with
 * `*`. The allow-listed origin is computed per request in `handleApiRequest`.
 */
export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Platform',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Max-Age': '86400',
  'Vary': 'Origin',
};

function getEnv(env: any, key: string): string | undefined {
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

function getJwtSecret(env?: any): string {
  // Fail closed: there is no built-in fallback secret. A missing or too short
  // JWT_SECRET must stop the request instead of silently accepting (or
  // issuing) tokens signed with a publicly known constant.
  return resolveJwtSecret(env);
}

function readHeader(headers: Headers | Record<string, any>, name: string): string {
  if (headers && typeof (headers as Headers).get === 'function') {
    return ((headers as Headers).get(name) || '').trim();
  }
  const lower = name.toLowerCase();
  const val = (headers as Record<string, any>)?.[lower] ?? (headers as Record<string, any>)?.[name];
  return Array.isArray(val) ? String(val[0] || '').trim() : String(val || '').trim();
}

/**
 * Origins a native (Capacitor) WebView can legitimately send.
 * `http://localhost` is intentionally excluded: only the real WebView
 * origins may claim the native exemption.
 */
const NATIVE_APP_REQUEST_ORIGINS = ['capacitor://localhost', 'https://localhost'];

/**
 * Detects a request issued by the native (Capacitor) app.
 *
 * The decision is based on the `Origin` header - which a browser cannot forge
 * (a hostile web page can never make the browser send `capacitor://localhost`
 * or `https://localhost`) - combined with the informational client platform
 * header. Client supplied body fields and the User-Agent are NOT trusted:
 * they used to let any caller skip the CAPTCHA entirely.
 *
 * A non-browser client can still spoof both headers, so this is a
 * defence-in-depth signal; the rate limiter is the real backstop.
 */
export function isMobileRequest(
  headers: Headers | Record<string, any>,
  body?: any
): boolean {
  const origin = readHeader(headers, 'origin').toLowerCase();
  if (!origin) return false;
  if (!NATIVE_APP_REQUEST_ORIGINS.includes(origin)) return false;
  return readHeader(headers, 'x-client-platform').toLowerCase() === 'mobile';
}

/**
 * Result of a Turnstile verification.
 *
 * `reason` is SAFE to return to the client: it describes which of the two
 * sides is misconfigured (a missing token vs. a rejected one) without
 * revealing any secret. The Cloudflare `error-codes` are the authoritative
 * hint for the operator - `invalid-input-secret` for example means the
 * `TURNSTILE_SECRET_KEY` does not belong to the configured site key.
 */
export interface TurnstileResult {
  ok: boolean;
  reason: string;
  errorCodes?: string[];
}

export async function verifyTurnstileTokenDetailed(
  token?: string,
  env?: any,
  headers?: Headers | Record<string, any>,
  body?: any
): Promise<TurnstileResult> {
  const secretKey = getEnv(env, 'TURNSTILE_SECRET_KEY');

  // A token is the strongest proof: always verify it when one is present.
  if (token) {
    if (!secretKey) {
      return { ok: true, reason: 'CAPTCHA disabled (no TURNSTILE_SECRET_KEY configured)' };
    }
    try {
      const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: `secret=${encodeURIComponent(secretKey)}&response=${encodeURIComponent(token)}`,
      });

      const data: any = await response.json();
      if (data?.success) {
        return { ok: true, reason: 'CAPTCHA verified' };
      }

      const errorCodes: string[] = Array.isArray(data?.['error-codes'])
        ? data['error-codes'].map((c: any) => String(c))
        : [];

      console.error('[turnstile] verification failed:', errorCodes.join(', ') || 'unknown');

      return {
        ok: false,
        reason: describeTurnstileFailure(errorCodes),
        errorCodes,
      };
    } catch (error: any) {
      console.error('[turnstile] siteverify request failed:', error?.message || error);
      return {
        ok: false,
        reason: 'CAPTCHA verification could not be completed. Please try again.',
      };
    }
  }

  // No token: only the native app may skip the CAPTCHA, and only when the
  // operator explicitly allows it.
  const allowNativeExemption = getEnvFlag(env, 'ALLOW_NATIVE_CAPTCHA_EXEMPTION', true);
  if (allowNativeExemption && headers && isMobileRequest(headers, body)) {
    return { ok: true, reason: 'Native app (CAPTCHA exempt)' };
  }

  if (!secretKey) {
    return { ok: true, reason: 'CAPTCHA disabled (no TURNSTILE_SECRET_KEY configured)' };
  }

  return {
    ok: false,
    reason:
      'CAPTCHA verification failed: no CAPTCHA token was sent. The Turnstile widget did not load - check that VITE_TURNSTILE_SITE_KEY is set for the web build.',
  };
}

/** Turns the Cloudflare error codes into an actionable message. */
function describeTurnstileFailure(errorCodes: string[]): string {
  if (errorCodes.includes('invalid-input-secret')) {
    return 'CAPTCHA verification failed: TURNSTILE_SECRET_KEY is not valid for the configured site key. Copy both keys from the same Turnstile widget.';
  }
  if (errorCodes.includes('invalid-input-response')) {
    return 'CAPTCHA verification failed: the CAPTCHA token was rejected. It may be expired or belong to a different site key.';
  }
  if (errorCodes.includes('missing-input-response')) {
    return 'CAPTCHA verification failed: no CAPTCHA token was sent. The Turnstile widget did not load - check that VITE_TURNSTILE_SITE_KEY is set for the web build.';
  }
  if (errorCodes.includes('timeout-or-duplicate')) {
    return 'CAPTCHA verification failed: the CAPTCHA token was already used or timed out. Please try again.';
  }
  if (errorCodes.includes('hostname-mismatch')) {
    return 'CAPTCHA verification failed: the CAPTCHA was issued for a different domain.';
  }
  return 'CAPTCHA verification failed. Please try again.';
}

export async function verifyTurnstileToken(
  token?: string,
  env?: any,
  headers?: Headers | Record<string, any>,
  body?: any
): Promise<boolean> {
  const result = await verifyTurnstileTokenDetailed(token, env, headers, body);
  return result.ok;
}

export function generateRecoveryKey(): string {
  // Re-exported from ./security/auth-utils (CSPRNG). The previous
  // implementation used Math.random(), which is not a secure PRNG.
  return authUtilsGenerateRecoveryKey();
}

/**
 * Resolves the token version nonce that is copied into every issued JWT.
 *
 * Rotating the nonce invalidates all previously issued tokens, which is what
 * happens on a password change / reset. Returns `undefined` when the database
 * does not know the column yet (the check is then skipped).
 */
async function resolveTokenVersion(userId: string, env?: any): Promise<string | undefined> {
  try {
    const current = await db.getUserTokenVersion(userId, env);
    if (current) return current;
    const rotated = await db.rotateUserTokenVersion(userId, env);
    return rotated ?? undefined;
  } catch (error: any) {
    console.error('[auth] token version lookup failed:', error?.message || error);
    return undefined;
  }
}

async function authenticateRequest(
  request: Request,
  env?: any
): Promise<{ user?: any; errorStatus?: number; error?: string }> {
  const authHeader = request.headers.get('authorization') || request.headers.get('Authorization');
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return { errorStatus: 401 };
  }

  let jwtSecret: string;
  try {
    jwtSecret = getJwtSecret(env);
  } catch (error: any) {
    // A misconfigured server must not be reported as "invalid token".
    console.error('[auth] JWT secret is not configured correctly:', error?.message || error);
    return { errorStatus: 500, error: isConfigError(error) ? error.message : 'Server misconfiguration' };
  }

  try {
    const decoded = await verifyJwt(token, jwtSecret);
    if (!decoded || typeof decoded.uid !== 'string' || decoded.uid.trim() === '') {
      return { errorStatus: 403 };
    }

    // A password change / reset rotates the stored token version nonce. A
    // token whose `tv` claim differs from the stored nonce was issued before
    // that rotation (or the claim was stripped) and must be rejected.
    // `getUserTokenVersion` returns null on a database that does not know the
    // column yet - the check is then skipped (graceful degradation).
    const storedTokenVersion = await db.getUserTokenVersion(decoded.uid, env);
    if (storedTokenVersion && storedTokenVersion !== String(decoded.tv ?? '')) {
      return { errorStatus: 403 };
    }

    return { user: decoded };
  } catch {
    return { errorStatus: 403 };
  }
}

function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function buildBackupZipBuffer(userId: string, env?: any): Promise<Uint8Array> {
  const user = await db.getUserById(userId, env);
  const userEmail = user?.email || '';
  const partnerId = user?.partnerId || '';

  let partnerEmail = '';
  if (partnerId) {
    const partner = await db.getUserById(partnerId, env);
    partnerEmail = partner?.email || '';
  }

  const wishes = await db.getWishesForUsers([userId, partnerId], env);
  const logs = await db.getLogsForUsers([userId, partnerId], env);
  const secretsRows = await db.getSecretsForUsers([userId, partnerId], env);

  const filesMap: Record<string, Uint8Array> = {};
  const encoder = new TextEncoder();

  const extractMedia = async (items: any[], prefix: string) => {
    const result: any[] = [];
    for (const item of items) {
      if ((item.type === 'image' || item.type === 'video') && item.content) {
        if (item.content.startsWith('data:')) {
          const matches = item.content.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.+)$/);
          if (matches) {
            const mimeType = matches[1];
            const ext = mimeType.split('/')[1] || 'bin';
            const fileName = `media/${prefix}_${item.id}.${ext}`;
            filesMap[fileName] = base64ToUint8Array(matches[2]);
            result.push({ ...item, content: fileName });
            continue;
          }
        } else if (
          item.content.startsWith('/uploads/') ||
          item.content.startsWith('http://') ||
          item.content.startsWith('https://')
        ) {
          const r2Obj = await getFromR2(env, item.content);
          if (r2Obj) {
            const rawName =
              item.content.split('/').pop()?.split('?')[0] || `${prefix}_${item.id}.bin`;
            const fileName = `media/${rawName}`;
            filesMap[fileName] = r2Obj.data;
            result.push({ ...item, content: fileName });
            continue;
          }
        }
      }
      result.push(item);
    }
    return result;
  };

  const sanitizedLogs = await extractMedia(logs, 'log');
  const sanitizedSecrets = await extractMedia(secretsRows, 'secret');

  filesMap['emails.json'] = encoder.encode(
    JSON.stringify({ emails: [userEmail, partnerEmail].filter(Boolean) })
  );
  filesMap['wishes.json'] = encoder.encode(JSON.stringify(wishes, null, 2));
  filesMap['logs.json'] = encoder.encode(JSON.stringify(sanitizedLogs, null, 2));
  filesMap['secrets.json'] = encoder.encode(JSON.stringify(sanitizedSecrets, null, 2));

  // Encrypt the payload with BACKUP_PASSWORD (AES-256-GCM via WebCrypto).
  // Already-encrypted payloads are stored uncompressed inside the ZIP.
  // FAIL CLOSED: without BACKUP_PASSWORD the archive would be "encrypted"
  // with a publicly known password, so the export is refused.
  const password = readConfigEnv(env, 'BACKUP_PASSWORD');
  if (!password) {
    throw new MissingConfigError('BACKUP_PASSWORD');
  }
  const encryptedFiles = await encryptBackupFiles(filesMap, password, {
    iterations: resolveBackupIterations(env),
  });

  const encodedZip = uzip.encode(encryptedFiles, true);
  return encodedZip instanceof Uint8Array ? encodedZip : new Uint8Array(encodedZip);
}

async function parseZipEntries(
  zipBytes: Uint8Array,
  password: string,
  legacyParser?: (bytes: Uint8Array, pwd: string) => Promise<Record<string, Uint8Array>>
): Promise<Record<string, Uint8Array>> {
  // Try uzip first (pure JS, works in all Edge/Worker environments)
  try {
    const ab = zipBytes.buffer.slice(
      zipBytes.byteOffset,
      zipBytes.byteOffset + zipBytes.byteLength
    );
    let parsed: Record<string, Uint8Array> = uzip.parse(ab);
    const keys = Object.keys(parsed);
    if (keys.length === 1 && keys[0] === 'backup_data.zip') {
      const inner = parsed['backup_data.zip'];
      const innerAb = inner.buffer.slice(inner.byteOffset, inner.byteOffset + inner.byteLength);
      parsed = uzip.parse(innerAb);
    }
    if (parsed['emails.json'] && parsed['wishes.json'] && parsed['logs.json']) {
      return parsed;
    }
  } catch {
    // Fall through to the legacy parser
  }

  // Legacy archives (ZipCrypto encrypted) require the Node.js `unzipper`
  // package, which cannot be bundled into Cloudflare Workers. The parser is
  // injected by the Node.js entrypoint (`server.ts`).
  if (legacyParser) {
    return await legacyParser(zipBytes, password);
  }

  throw new Error('Invalid or corrupted backup file');
}

export async function importBackupZipBuffer(
  userId: string,
  zipBytes: Uint8Array,
  env?: any,
  legacyParser?: (bytes: Uint8Array, pwd: string) => Promise<Record<string, Uint8Array>>
): Promise<{ status: number; body: any }> {
  // FAIL CLOSED: a missing BACKUP_PASSWORD must never silently fall back to
  // a well known default.
  const password = readConfigEnv(env, 'BACKUP_PASSWORD');
  if (!password) {
    return { status: 500, body: { error: 'Backup service is not configured' } };
  }
  let entries: Record<string, Uint8Array>;
  try {
    entries = await parseZipEntries(zipBytes, password, legacyParser);
  } catch (err: any) {
    if (err?.message && (err.message.includes('password') || err.message.includes('signature'))) {
      return { status: 403, body: { error: 'Invalid backup file or password' } };
    }
    return { status: 400, body: { error: 'Invalid or corrupted backup file' } };
  }

  // Decrypt password-protected archives (v2 format produced by this app).
  //
  // An archive is only accepted when its manifest is AUTHENTICATED (i.e. it
  // carries a `mac` field). A manifest without a MAC - and an archive without
  // any manifest at all - is unauthenticated and may only be imported when the
  // operator explicitly enables the legacy path
  // (ALLOW_LEGACY_BACKUP_IMPORT, default: disabled).
  const allowLegacyUnauthenticatedManifest = getEnvFlag(
    env,
    'ALLOW_LEGACY_BACKUP_IMPORT',
    false
  );

  if (!hasBackupManifest(entries)) {
    // Legacy archive (unencrypted / ZipCrypto) without any manifest.
    if (!allowLegacyUnauthenticatedManifest) {
      return { status: 403, body: { error: 'Invalid backup file or password' } };
    }
  } else {
    // A manifest without a MAC is attacker controlled - reject it unless the
    // legacy path was explicitly enabled.
    if (!hasBackupManifestMac(entries) && !allowLegacyUnauthenticatedManifest) {
      return { status: 403, body: { error: 'Invalid backup file or password' } };
    }
    try {
      entries = await decryptBackupFiles(entries, password, {
        allowLegacyUnauthenticatedManifest,
      });
    } catch {
      return { status: 403, body: { error: 'Invalid backup file or password' } };
    }
  }

  const emailsBuf = entries['emails.json'];
  const wishesBuf = entries['wishes.json'];
  const logsBuf = entries['logs.json'];
  const secretsBuf = entries['secrets.json'];

  if (!emailsBuf || !wishesBuf || !logsBuf) {
    return {
      status: 400,
      body: { error: 'Invalid or corrupted backup file (missing JSON files)' },
    };
  }

  const decoder = new TextDecoder();

  // The archive MUST contain the accounts it belongs to. An empty or missing
  // list must never skip the ownership check - otherwise any authenticated
  // user could import (and overwrite) another couple's data.
  let emailsData: any;
  try {
    emailsData = JSON.parse(decoder.decode(emailsBuf));
  } catch {
    return { status: 400, body: { error: 'Invalid backup file: missing emails.json' } };
  }

  const requiredEmails: string[] = Array.isArray(emailsData?.emails)
    ? emailsData.emails.filter((e: any) => typeof e === 'string' && e.trim() !== '')
    : [];

  if (requiredEmails.length === 0) {
    return { status: 400, body: { error: 'Invalid backup file: missing emails.json' } };
  }

  const existingUsers = await db.getUsersByEmails(requiredEmails, env);
  const existingEmails = existingUsers.map((u: any) => u.email);
  const missingEmails = requiredEmails.filter((e: string) => !existingEmails.includes(e));
  if (missingEmails.length > 0) {
    return {
      status: 403,
      body: {
        error: `Cannot import. Missing required emails in system: ${missingEmails.join(', ')}`,
      },
    };
  }

  const currentUser = await db.getUserById(userId, env);
  const currentUserEmail = currentUser?.email;
  if (!currentUserEmail || !requiredEmails.includes(currentUserEmail)) {
    return {
      status: 403,
      body: { error: 'Cannot import. This backup belongs to another account.' },
    };
  }

  // Only the importing account and its partner may be written.
  const allowedUserIds = [userId, currentUser?.partnerId].filter(Boolean).map(String);

  const wishes = JSON.parse(decoder.decode(wishesBuf));
  const logs = JSON.parse(decoder.decode(logsBuf));
  const secrets = secretsBuf ? JSON.parse(decoder.decode(secretsBuf)) : [];

  const decodeMedia = async (items: any[]) => {
    for (const item of items) {
      if (item.content && typeof item.content === 'string' && item.content.startsWith('media/')) {
        const mediaBytes = entries[item.content];
        if (mediaBytes) {
          // The archive is untrusted input: the extension and the content type
          // are derived from the allow list, never from the entry name.
          const rawExt = (item.content.split('.').pop() || '').toLowerCase();
          const contentType = safeContentTypeFor(
            guessContentType(rawExt ? `file.${rawExt}` : 'file.bin')
          );
          const extension = resolveUploadExtension(contentType) || '.bin';
          const newFileName = `${uuidv4()}${extension}`;
          const uploadedUrl = await uploadToR2(env, newFileName, mediaBytes, contentType);
          item.content = uploadedUrl;
        }
      }
    }
  };

  await decodeMedia(logs);
  await decodeMedia(secrets);

  const dropped = await db.importBackupData({ wishes, logs, secrets }, env, allowedUserIds);

  return { status: 200, body: { success: true, message: 'Import successful', dropped } };
}

export async function handleApiRequest(request: Request, env: any = {}): Promise<Response> {
  const requestOrigin = resolveRequestOrigin(request.headers);
  const corsHeaders = buildCorsHeaders(requestOrigin, env);

  if (request.method === 'OPTIONS') {
    return buildPreflightResponse(requestOrigin, env);
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();
  const clientIp = getClientIp(request.headers);

  // Request scoped response helpers: the CORS headers depend on the Origin
  // of THIS request, so they must never be shared between requests.
  const jsonResponse = (
    data: any,
    status = 200,
    extraHeaders?: Record<string, string>
  ): Response =>
    new Response(JSON.stringify(data), {
      status,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json',
        ...(extraHeaders || {}),
      },
    });

  const statusResponse = (status: number, message = ''): Response =>
    new Response(message || null, { status, headers: corsHeaders });

  const authErrorResponse = (auth: { errorStatus?: number; error?: string }): Response =>
    jsonResponse(
      { error: auth.error || (auth.errorStatus === 401 ? 'Unauthorized' : 'Forbidden') },
      auth.errorStatus || 401
    );

  const rateLimitResponse = (message: string, retryAfterSeconds: number): Response =>
    jsonResponse(
      { error: message, retryAfter: retryAfterSeconds },
      429,
      { 'Retry-After': String(retryAfterSeconds) }
    );

  try {
    // =========================================================================
    // HEALTH / DIAGNOSTICS (/api/health)
    // =========================================================================
    // Reports whether each required setting is present (never the values).
    if (pathname === '/api/health' && (method === 'GET' || method === 'HEAD')) {
      const supabase = getSupabase(env);
      const hasR2Binding = Boolean(env?.R2_BUCKET && typeof env.R2_BUCKET.get === 'function');
      const hasS3Credentials = Boolean(
        getEnv(env, 'R2_ACCOUNT_ID') &&
          getEnv(env, 'R2_ACCESS_KEY_ID') &&
          getEnv(env, 'R2_SECRET_ACCESS_KEY') &&
          getEnv(env, 'R2_BUCKET_NAME')
      );

      const storage: 'r2-binding' | 'r2-s3' | 'memory-fallback' = hasR2Binding
        ? 'r2-binding'
        : hasS3Credentials
        ? 'r2-s3'
        : 'memory-fallback';

      const jwtSecretValue = getEnv(env, 'JWT_SECRET');
      const turnstileSecret = getEnv(env, 'TURNSTILE_SECRET_KEY');

      const checks: Record<string, { ok: boolean; detail?: string }> = {
        SUPABASE_URL: { ok: Boolean(getEnv(env, 'SUPABASE_URL')) },
        SUPABASE_SECRET_KEY: {
          ok: Boolean(
            getEnv(env, 'SUPABASE_SECRET_KEY') ||
              getEnv(env, 'SUPABASE_SERVICE_ROLE_KEY') ||
              getEnv(env, 'SUPABASE_KEY')
          ),
        },
        JWT_SECRET: {
          ok: Boolean(jwtSecretValue) && jwtSecretValue!.length >= MIN_JWT_SECRET_LENGTH,
          detail: !jwtSecretValue
            ? 'Required - the server refuses to sign or verify tokens without it'
            : jwtSecretValue.length < MIN_JWT_SECRET_LENGTH
            ? `Too short (${jwtSecretValue.length} characters) - at least ${MIN_JWT_SECRET_LENGTH} are required, otherwise every request fails with HTTP 500`
            : undefined,
        },
        BACKUP_PASSWORD: {
          ok: Boolean(getEnv(env, 'BACKUP_PASSWORD')),
          detail: getEnv(env, 'BACKUP_PASSWORD')
            ? undefined
            : 'Required - backup export/import is disabled without it',
        },
        TURNSTILE_SECRET_KEY: {
          ok: Boolean(turnstileSecret),
          detail: turnstileSecret
            ? 'Present - it must belong to the same Turnstile widget as VITE_TURNSTILE_SITE_KEY'
            : 'Optional - without it the CAPTCHA is disabled entirely',
        },
        VITE_TURNSTILE_SITE_KEY: {
          ok: true,
          detail:
            'Build time variable - it is baked into the web bundle, not read at runtime. Check the deployed bundle.',
        },
        ALLOWED_ORIGINS: {
          ok: true,
          detail: getEnv(env, 'ALLOWED_ORIGINS') || '(same-origin only)',
        },
        ALLOW_REGISTRATION: {
          ok: true,
          detail: isRegistrationAllowed(env)
            ? 'enabled'
            : 'disabled (new account registration is blocked)',
        },
        R2_BUCKET_NAME: { ok: Boolean(getEnv(env, 'R2_BUCKET_NAME')) },
        R2_BUCKET_PATH: { ok: true, detail: getEnv(env, 'R2_BUCKET_PATH') || '(bucket root)' },
        R2_PUBLIC_URL: { ok: true, detail: getEnv(env, 'R2_PUBLIC_URL') || '(served via /uploads/*)' },
      };

      // Verify the database schema is actually reachable.
      let database: { ok: boolean; detail?: string } = { ok: false };
      if (supabase) {
        try {
          const { error } = await supabase.from('users').select('id').limit(1);
          database = error
            ? { ok: false, detail: 'database query failed' }
            : { ok: true, detail: 'schema reachable' };
        } catch (err: any) {
          console.error('[health] database check failed:', err);
          database = { ok: false, detail: 'database check failed' };
        }
      } else {
        database = { ok: false, detail: 'Supabase client not configured' };
      }

      const storageStatus = {
        ok: storage !== 'memory-fallback',
        mode: storage,
        detail:
          storage === 'memory-fallback'
            ? 'No R2 binding and no S3 credentials - uploads are stored in memory and are LOST on redeploy'
            : storage === 'r2-binding'
            ? 'Using the R2_BUCKET binding'
            : 'Using the R2 S3-compatible API',
      };

      const allOk =
        database.ok &&
        storageStatus.ok &&
        Object.values(checks).every((c) => c.ok);

      return jsonResponse(
        {
          ok: allOk,
          database,
          storage: storageStatus,
          checks,
          hint: allOk
            ? 'All required settings are present.'
            : 'See the failing entries above. Names are case-sensitive and must use underscores (e.g. SUPABASE_URL, not "SUPABASE URL").',
        },
        allOk ? 200 : 503
      );
    }

    // =========================================================================
    // AUTH ROUTES (/api/auth/*)
    // =========================================================================
    if (pathname === '/api/auth/registration-status' && method === 'GET') {
      const rate = limitGenericRequest(clientIp);
      if (!rate.ok) {
        return rateLimitResponse('Too many requests. Please try again later.', rate.retryAfterSeconds);
      }
      return jsonResponse({ allowRegistration: isRegistrationAllowed(env) });
    }

    if (pathname === '/api/auth/register' && method === 'POST') {
      if (!isRegistrationAllowed(env)) {
        return jsonResponse(
          { error: 'Registration is currently disabled', code: 'REGISTRATION_DISABLED' },
          403
        );
      }

      const body: any = await request.json();
      const { email, password, nickname, turnstileToken, deviceId, deviceName } = body;

      const rate = limitAuthAttempt(clientIp, typeof email === 'string' ? email : '');
      if (!rate.ok) {
        return rateLimitResponse('Too many attempts. Please try again later.', rate.retryAfterSeconds);
      }

      const captcha = await verifyTurnstileTokenDetailed(turnstileToken, env, request.headers, body);
      if (!captcha.ok) {
        return jsonResponse({ error: captcha.reason }, 400);
      }

      if (!isValidEmail(email)) {
        return jsonResponse({ error: 'Invalid email address' }, 400);
      }
      const passwordCheck = validatePassword(password);
      if (!passwordCheck.ok) {
        return jsonResponse({ error: passwordCheck.error }, 400);
      }

      let jwtSecret: string;
      try {
        jwtSecret = getJwtSecret(env);
      } catch (error: any) {
        console.error('[auth] JWT secret is not configured correctly:', error?.message || error);
        // The message names the variable and the rule it has to satisfy - it
        // never contains the value - so the operator can act on it directly.
        return jsonResponse(
          { error: isConfigError(error) ? error.message : 'Server misconfiguration' },
          500
        );
      }

      const normalizedEmail = normalizeEmail(email);
      const safeNickname = String(nickname ?? '').trim().slice(0, 64) || 'User';

      let existing = await db.getUserByEmail(String(email).trim(), env);
      if (!existing) existing = await db.getUserByEmail(normalizedEmail, env);
      if (existing) {
        return jsonResponse({ error: 'Email already exists' }, 400);
      }

      const hashedPassword = await bcrypt.hash(password, 10);
      const id = uuidv4();

      await db.createUser(
        { id, email: normalizedEmail, password: hashedPassword, nickname: safeNickname },
        env
      );

      const token = await signJwt(
        { uid: id, email: normalizedEmail, tv: await resolveTokenVersion(id, env) },
        jwtSecret,
        getJwtTtlSeconds(env)
      );
      const refreshToken = await issueMobileSession({
        userId: id,
        isNativeMobile: isMobileRequest(request.headers, body),
        deviceId,
        deviceName,
        env,
      });
      return jsonResponse({
        token,
        ...(refreshToken ? { refreshToken } : {}),
        user: { uid: id, email: normalizedEmail, nickname: safeNickname },
      });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body: any = await request.json();
      const { email, password, turnstileToken, deviceId, deviceName } = body;

      const rate = limitAuthAttempt(clientIp, typeof email === 'string' ? email : '');
      if (!rate.ok) {
        return rateLimitResponse('Too many attempts. Please try again later.', rate.retryAfterSeconds);
      }

      const captcha = await verifyTurnstileTokenDetailed(turnstileToken, env, request.headers, body);
      if (!captcha.ok) {
        return jsonResponse({ error: captcha.reason }, 400);
      }

      if (!isValidEmail(email) || typeof password !== 'string' || password.length === 0) {
        return jsonResponse({ error: 'Invalid credentials' }, 400);
      }

      let jwtSecret: string;
      try {
        jwtSecret = getJwtSecret(env);
      } catch (error: any) {
        console.error('[auth] JWT secret is not configured correctly:', error?.message || error);
        return jsonResponse(
          { error: isConfigError(error) ? error.message : 'Server misconfiguration' },
          500
        );
      }

      let user = await db.getUserByEmail(String(email).trim(), env);
      if (!user) user = await db.getUserByEmail(normalizeEmail(email), env);
      if (!user) {
        return jsonResponse({ error: 'Invalid credentials' }, 400);
      }

      const validPassword = await bcrypt.compare(password, user.password);
      if (!validPassword) {
        return jsonResponse({ error: 'Invalid credentials' }, 400);
      }

      const token = await signJwt(
        { uid: user.id, email: user.email, tv: await resolveTokenVersion(user.id, env) },
        jwtSecret,
        getJwtTtlSeconds(env)
      );
      const refreshToken = await issueMobileSession({
        userId: user.id,
        isNativeMobile: isMobileRequest(request.headers, body),
        deviceId,
        deviceName,
        env,
      });
      return jsonResponse({
        token,
        ...(refreshToken ? { refreshToken } : {}),
        user: {
          uid: user.id,
          email: user.email,
          nickname: user.nickname,
          partnerId: user.partnerId,
        },
      });
    }

    if (pathname === '/api/auth/refresh' && method === 'POST') {
      const body: any = await request.json().catch(() => ({}));
      const { refreshToken, deviceId, deviceName } = body || {};

      const rate = limitAuthAttempt(clientIp, typeof deviceId === 'string' ? deviceId : '');
      if (!rate.ok) {
        return rateLimitResponse('Too many attempts. Please try again later.', rate.retryAfterSeconds);
      }

      let jwtSecret: string;
      try {
        jwtSecret = getJwtSecret(env);
      } catch (error: any) {
        console.error('[auth] JWT secret is not configured correctly:', error?.message || error);
        return jsonResponse(
          { error: isConfigError(error) ? error.message : 'Server misconfiguration' },
          500
        );
      }

      const result = await refreshMobileSession({
        isNativeMobile: isMobileRequest(request.headers, body),
        refreshToken,
        deviceId,
        deviceName,
        jwtSecret,
        env,
      });

      if (!result.ok) {
        return jsonResponse(
          { error: result.error || 'Invalid refresh session' },
          result.status || 401
        );
      }

      return jsonResponse({
        token: result.token,
        refreshToken: result.refreshToken,
        user: result.user,
      });
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const rate = limitGenericRequest(clientIp);
      if (!rate.ok) {
        return rateLimitResponse('Too many requests. Please try again later.', rate.retryAfterSeconds);
      }
      const body: any = await request.json().catch(() => ({}));
      const { refreshToken, deviceId } = body || {};
      await logoutMobileSession({ refreshToken, deviceId, env });
      return jsonResponse({ success: true });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const user = await db.getUserById(auth.user.uid, env);
      if (!user) return statusResponse(404);

      return jsonResponse({
        uid: user.id,
        email: user.email,
        nickname: user.nickname,
        partnerId: user.partnerId,
        createdAt: user.createdAt,
      });
    }

    if (pathname === '/api/auth/password' && method === 'PUT') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const body: any = await request.json();
      const { oldPassword, newPassword, deviceId, deviceName } = body;
      if (!oldPassword || !newPassword) {
        return jsonResponse({ error: 'Missing fields' }, 400);
      }

      const user = await db.getUserById(auth.user.uid, env);
      if (!user) return jsonResponse({ error: 'User not found' }, 404);

      const validPassword = await bcrypt.compare(oldPassword, user.password);
      if (!validPassword) return jsonResponse({ error: 'Invalid old password' }, 401);

      const passwordCheck = validatePassword(newPassword);
      if (!passwordCheck.ok) {
        return jsonResponse({ error: passwordCheck.error }, 400);
      }

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      const updated = await db.updateUser(auth.user.uid, { password: hashedPassword }, env);
      if (!updated) {
        return jsonResponse({ error: 'Failed to update password in database' }, 400);
      }
      // Invalidate every token and mobile refresh session issued before the password change.
      const rotated = await db.rotateUserTokenVersion(auth.user.uid, env);
      await revokeAllMobileSessions(auth.user.uid, env);
      let newToken: string | undefined;
      try {
        const jwtSecret = getJwtSecret(env);
        newToken = await signJwt(
          { uid: auth.user.uid, email: auth.user.email, tv: rotated ?? undefined },
          jwtSecret,
          getJwtTtlSeconds(env)
        );
      } catch (e) {
        console.error('[auth] failed to sign replacement token on password change:', e);
      }
      const newRefreshToken = await issueMobileSession({
        userId: auth.user.uid,
        isNativeMobile: isMobileRequest(request.headers, body),
        deviceId,
        deviceName,
        env,
      });
      return jsonResponse({
        success: true,
        token: newToken,
        ...(newRefreshToken ? { refreshToken: newRefreshToken } : {}),
      });
    }

    if (pathname === '/api/auth/forgot-password/request' && method === 'POST') {
      const body: any = await request.json();
      const { email, turnstileToken } = body;

      const rate = limitAuthAttempt(clientIp, typeof email === 'string' ? email : '');
      if (!rate.ok) {
        return rateLimitResponse('Too many attempts. Please try again later.', rate.retryAfterSeconds);
      }

      const captcha = await verifyTurnstileTokenDetailed(turnstileToken, env, request.headers, body);
      if (!captcha.ok) return jsonResponse({ error: captcha.reason }, 400);

      if (!isValidEmail(email)) {
        return jsonResponse({ error: 'Invalid email address' }, 400);
      }

      let user = await db.getUserByEmail(String(email).trim(), env);
      if (!user) user = await db.getUserByEmail(normalizeEmail(email), env);
      if (!user) return jsonResponse({ error: 'User not found' }, 404);
      if (!user.partnerId) {
        return jsonResponse({ error: 'No partner associated with this account' }, 400);
      }
      const partner = await db.getUserById(user.partnerId, env);
      if (!partner || String(partner.partnerId || '') !== String(user.id)) {
        return jsonResponse({ error: 'No partner associated with this account' }, 400);
      }

      const reqId = uuidv4();
      await db.createPasswordResetRequest(
        { id: reqId, userId: user.id, partnerId: user.partnerId },
        env
      );
      return jsonResponse({ success: true });
    }

    if (pathname === '/api/auth/forgot-password/pending' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const requests = await db.getPendingPasswordResetRequests(auth.user.uid, env);
      return jsonResponse(requests);
    }

    if (pathname === '/api/auth/forgot-password/approve' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const rate = limitCodeAttempt(clientIp, auth.user.uid);
      if (!rate.ok) {
        return rateLimitResponse('Too many attempts. Please try again later.', rate.retryAfterSeconds);
      }

      const body: any = await request.json().catch(() => ({}));
      const { requestId } = body || {};
      if (typeof requestId !== 'string' || requestId.trim() === '') {
        return jsonResponse({ error: 'Request ID is required' }, 400);
      }

      const code = randomNumericCode(8);
      const hashedCode = await bcrypt.hash(code, 10);
      const expiresAt = new Date(Date.now() + 30 * 60000);

      const approved = await db.approvePasswordResetRequest(
        {
          requestId: requestId.trim(),
          partnerId: auth.user.uid,
          code: hashedCode,
          expiresAt,
        },
        env
      );

      if (!approved) {
        return jsonResponse({ error: 'Request not found or already processed' }, 400);
      }
      return jsonResponse({ code });
    }

    if (pathname === '/api/auth/forgot-password/reject' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const rate = limitGenericRequest(clientIp, auth.user.uid);
      if (!rate.ok) {
        return rateLimitResponse('Too many requests. Please try again later.', rate.retryAfterSeconds);
      }

      const body: any = await request.json().catch(() => ({}));
      const { requestId } = body || {};
      if (typeof requestId !== 'string' || requestId.trim() === '') {
        return jsonResponse({ error: 'Request ID is required' }, 400);
      }

      await db.rejectPasswordResetRequest(
        {
          requestId: requestId.trim(),
          partnerId: auth.user.uid,
        },
        env
      );
      return jsonResponse({ success: true });
    }

    if (pathname === '/api/auth/forgot-password/reset-with-code' && method === 'POST') {
      const body: any = await request.json();
      const { email, code, newPassword } = body;

      const rate = limitCodeAttempt(clientIp, typeof email === 'string' ? email : '');
      if (!rate.ok) {
        return rateLimitResponse('Too many attempts. Please try again later.', rate.retryAfterSeconds);
      }

      const normalizedCode = typeof code === 'string' ? code.trim() : '';
      if (!isValidEmail(email) || normalizedCode.length === 0) {
        return jsonResponse({ error: 'Invalid request' }, 400);
      }

      const passwordCheck = validatePassword(newPassword);
      if (!passwordCheck.ok) {
        return jsonResponse({ error: passwordCheck.error }, 400);
      }

      let user = await db.getUserByEmail(String(email).trim(), env);
      if (!user) user = await db.getUserByEmail(normalizeEmail(email), env);
      if (!user) return jsonResponse({ error: 'Invalid request' }, 400);

      const resetReq = await db.getLatestApprovedResetRequest(user.id, env);
      if (!resetReq) return jsonResponse({ error: 'No approved request found' }, 400);

      // Ensure the approving partner is still mutually paired with the user.
      if (
        !user.partnerId ||
        (resetReq.partnerId && String(resetReq.partnerId) !== String(user.partnerId))
      ) {
        return jsonResponse({ error: 'No approved request found' }, 400);
      }
      const partner = await db.getUserById(user.partnerId, env);
      if (!partner || String(partner.partnerId || '') !== String(user.id)) {
        return jsonResponse({ error: 'No approved request found' }, 400);
      }

      if (new Date() > new Date(resetReq.expiresAt)) {
        await db.consumeApprovedResetRequest(resetReq.id, env);
        return jsonResponse({ error: 'Code expired' }, 400);
      }

      const validCode = await bcrypt.compare(normalizedCode, resetReq.code);
      if (!validCode) return jsonResponse({ error: 'Invalid code' }, 400);

      // Atomically consume the approved request before changing the password.
      const consumed = await db.consumeApprovedResetRequest(resetReq.id, env);
      if (!consumed) {
        return jsonResponse({ error: 'Code already used' }, 400);
      }

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      await db.updateUser(user.id, { password: hashedPassword }, env);
      // Invalidate every token and mobile refresh session issued before the reset.
      await db.rotateUserTokenVersion(user.id, env);
      await revokeAllMobileSessions(user.id, env);

      return jsonResponse({ success: true });
    }

    if (pathname === '/api/auth/forgot-password/reset-with-key' && method === 'POST') {
      const body: any = await request.json();
      const { email, recoveryKey, newPassword } = body;

      const rate = limitCodeAttempt(clientIp, typeof email === 'string' ? email : '');
      if (!rate.ok) {
        return rateLimitResponse('Too many attempts. Please try again later.', rate.retryAfterSeconds);
      }

      if (!isValidEmail(email) || typeof recoveryKey !== 'string' || recoveryKey.length === 0) {
        return jsonResponse({ error: 'Invalid recovery key' }, 400);
      }

      const passwordCheck = validatePassword(newPassword);
      if (!passwordCheck.ok) {
        return jsonResponse({ error: passwordCheck.error }, 400);
      }

      let user = await db.getUserByEmail(String(email).trim(), env);
      if (!user) user = await db.getUserByEmail(normalizeEmail(email), env);
      if (!user || !user.recoveryKey) {
        return jsonResponse({ error: 'Invalid recovery key' }, 400);
      }

      const validKey = await bcrypt.compare(recoveryKey, user.recoveryKey);
      if (!validKey) return jsonResponse({ error: 'Invalid recovery key' }, 400);

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      await db.updateUser(user.id, { password: hashedPassword, recoveryKey: null }, env);
      // Invalidate every token and mobile refresh session issued before the reset.
      await db.rotateUserTokenVersion(user.id, env);
      await revokeAllMobileSessions(user.id, env);

      return jsonResponse({ success: true });
    }

    if (pathname === '/api/auth/recovery-key/check' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const rate = limitGenericRequest(clientIp);
      if (!rate.ok) {
        return rateLimitResponse('Too many requests. Please try again later.', rate.retryAfterSeconds);
      }

      const user = await db.getUserById(auth.user.uid, env);
      if (!user) return statusResponse(404);
      return jsonResponse({ hasKey: !!user.recoveryKey });
    }

    if (pathname === '/api/auth/recovery-key/generate' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const rate = limitCodeAttempt(clientIp, auth.user.email);
      if (!rate.ok) {
        return rateLimitResponse('Too many attempts. Please try again later.', rate.retryAfterSeconds);
      }

      const currentUser = await db.getUserById(auth.user.uid, env);
      const isFirstKey = !currentUser?.recoveryKey;

      const key = generateRecoveryKey();
      const hashedKey = await bcrypt.hash(key, 10);
      await db.updateUser(auth.user.uid, { recoveryKey: hashedKey }, env);

      const body: any = await request.json().catch(() => ({}));
      const { deviceId, deviceName } = body || {};

      let newToken: string | undefined;
      let newRefreshToken: string | undefined;
      // Only rotate token version if this is NOT the initial key generation.
      // An initial key generation happens automatically on first login / registration
      // via GlobalPopups and MUST NOT invalidate the user's freshly issued JWT.
      if (!isFirstKey) {
        const rotated = await db.rotateUserTokenVersion(auth.user.uid, env);
        await revokeAllMobileSessions(auth.user.uid, env);
        try {
          const jwtSecret = getJwtSecret(env);
          newToken = await signJwt(
            { uid: auth.user.uid, email: auth.user.email, tv: rotated ?? undefined },
            jwtSecret,
            getJwtTtlSeconds(env)
          );
        } catch (e) {
          console.error('[auth] failed to sign replacement token on recovery key reset:', e);
        }
        newRefreshToken = await issueMobileSession({
          userId: auth.user.uid,
          isNativeMobile: isMobileRequest(request.headers, body),
          deviceId,
          deviceName,
          env,
        });
      }

      return jsonResponse({
        key,
        token: newToken,
        ...(newRefreshToken ? { refreshToken: newRefreshToken } : {}),
      });
    }

    // =========================================================================
    // WISHES ROUTES (/api/wishes/*)
    // =========================================================================
    if (pathname === '/api/wishes' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const userId = auth.user.uid;
      const user = await db.getUserById(userId, env);
      const partnerId = user?.partnerId;

      const wishes = await db.getWishesForUsers(
        partnerId ? [userId, partnerId] : [userId],
        env
      );
      return jsonResponse(wishes);
    }

    if (pathname === '/api/wishes/timeline/memories' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const userId = auth.user.uid;
      const user = await db.getUserById(userId, env);
      const partnerId = user?.partnerId;

      const logs = await db.getMemoriesForUsers(
        partnerId ? [userId, partnerId] : [userId],
        env
      );

      const visibleLogs = logs.filter((log: any) => {
        if (log.authorId !== userId && !log.isPublic && log.wishStatus !== 'fulfilled') {
          return false;
        }
        return true;
      });
      return jsonResponse(visibleLogs);
    }

    if (pathname === '/api/wishes' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const body: any = await request.json();
      const { title, description, category, priority, tags, estimatedTime, estimatedCost } = body;

      const id = uuidv4();
      await db.createWish(
        {
          id,
          creatorId: auth.user.uid,
          title,
          description,
          category,
          priority,
          tags: tags || [],
          estimatedTime: estimatedTime || 0,
          estimatedCost: estimatedCost || 0,
          status: 'pending',
        },
        env
      );
      return jsonResponse({ id });
    }

    // PATCH /api/wishes/logs/:logId
    const patchLogMatch = pathname.match(/^\/api\/wishes\/logs\/([^/]+)$/);
    if (patchLogMatch && method === 'PATCH') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const logId = decodeURIComponent(patchLogMatch[1]);
      const body: any = await request.json();
      const { isPublic, showInMemories } = body;

      const log = await db.getLogById(logId, env);
      if (!log) return jsonResponse({ error: 'Log not found' }, 404);
      if (log.authorId !== auth.user.uid) {
        return jsonResponse({ error: 'Not authorized' }, 403);
      }

      await db.updateLog(logId, { isPublic, showInMemories }, env);
      return jsonResponse({ success: true });
    }

    // PATCH /api/wishes/:id/status
    const wishStatusMatch = pathname.match(/^\/api\/wishes\/([^/]+)\/status$/);
    if (wishStatusMatch && method === 'PATCH') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const wishId = decodeURIComponent(wishStatusMatch[1]);
      const body: any = await request.json();
      const { status, actualTime, actualCost } = body;

      const wish = await db.getWishById(wishId, env);
      if (!wish) return jsonResponse({ error: 'Wish not found' }, 404);

      // Only the couple may touch a wish at all (the partner is the fulfiller
      // and marks the wish as in progress).
      const currentUser = await db.getUserById(auth.user.uid, env);
      const partnerId = currentUser?.partnerId ? String(currentUser.partnerId) : null;
      if (!canViewWish(wish, auth.user.uid, partnerId)) {
        return jsonResponse({ error: 'Not authorized' }, 403);
      }

      // Marking a wish as fulfilled stays reserved for its creator.
      if (status === 'fulfilled' && !canModifyWish(wish, auth.user.uid)) {
        return jsonResponse({ error: 'Only creator can mark as fulfilled' }, 403);
      }

      if (!WISH_STATUSES.includes(status)) {
        return jsonResponse({ error: 'Invalid status' }, 400);
      }

      await db.updateWishStatus(wishId, { status, actualTime, actualCost }, env);
      return jsonResponse({ success: true });
    }

    // GET / POST /api/wishes/:id/logs
    const wishLogsMatch = pathname.match(/^\/api\/wishes\/([^/]+)\/logs$/);
    if (wishLogsMatch) {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const wishId = decodeURIComponent(wishLogsMatch[1]);
      const currentUser = await db.getUserById(auth.user.uid, env);
      const partnerId = currentUser?.partnerId ? String(currentUser.partnerId) : null;

      if (method === 'GET') {
        const wish = await db.getWishById(wishId, env);
        if (!wish) return jsonResponse({ error: 'Wish not found' }, 404);
        if (!canViewWishLogs(wish, auth.user.uid, partnerId)) {
          return jsonResponse({ error: 'Not authorized' }, 403);
        }

        const wishStatus = wish.status;
        const logs = await db.getLogsByWishId(wishId, env);
        const maskedLogs = logs.map((log: any) => {
          if (!log.isPublic && log.authorId !== auth.user.uid && wishStatus !== 'fulfilled') {
            return {
              ...log,
              content: 'hidden_content_placeholder',
              isHiddenForPartner: true,
            };
          }
          return log;
        });
        return jsonResponse(maskedLogs);
      }

      if (method === 'POST') {
        const body: any = await request.json();
        const { type, content } = body;

        const wish = await db.getWishById(wishId, env);
        if (!wish) return jsonResponse({ error: 'Wish not found' }, 404);
        if (!canViewWishLogs(wish, auth.user.uid, partnerId)) {
          return jsonResponse({ error: 'Not authorized' }, 403);
        }

        if (!LOG_TYPES.includes(type)) {
          return jsonResponse({ error: 'Invalid log type' }, 400);
        }
        if (typeof content !== 'string' || content.trim() === '') {
          return jsonResponse({ error: 'Log content is required' }, 400);
        }

        const id = uuidv4();
        await db.createLog(
          {
            id,
            wishId,
            authorId: auth.user.uid,
            type,
            content,
          },
          env
        );
        return jsonResponse({ id });
      }
    }

    // GET / DELETE /api/wishes/:id
    const wishIdMatch = pathname.match(/^\/api\/wishes\/([^/]+)$/);
    if (wishIdMatch) {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const wishId = decodeURIComponent(wishIdMatch[1]);
      const currentUser = await db.getUserById(auth.user.uid, env);
      const partnerId = currentUser?.partnerId ? String(currentUser.partnerId) : null;

      if (method === 'GET') {
        const wish = await db.getWishById(wishId, env);
        if (!wish) return jsonResponse({ error: 'Wish not found' }, 404);
        if (!canViewWish(wish, auth.user.uid, partnerId)) {
          return jsonResponse({ error: 'Not authorized' }, 403);
        }
        return jsonResponse(wish);
      }

      if (method === 'DELETE') {
        const wish = await db.getWishById(wishId, env);
        if (!wish) return jsonResponse({ error: 'Wish not found' }, 404);
        if (!canModifyWish(wish, auth.user.uid)) {
          return jsonResponse({ error: 'Only the creator can delete this wish' }, 403);
        }
        await db.deleteWish(wishId, env);
        return jsonResponse({ success: true });
      }
    }

    // =========================================================================
    // USERS ROUTES (/api/users/*)
    // =========================================================================
    // -------------------------------------------------------------------------
    // PAIRING (consent based handshake - the code is the consent artifact)
    // -------------------------------------------------------------------------
    // The legacy `POST /api/users/pair` (body: { partnerUid }) is gone: it let
    // anybody who learned a user id unilaterally hijack that account's
    // pairing, and therefore its wishes, logs and secrets.
    if (pathname === '/api/users/pair' && method === 'POST') {
      return jsonResponse(
        {
          error:
            'This endpoint was removed. Use POST /api/users/pair/request to generate a pairing code and POST /api/users/pair/accept to accept your partner\'s code.',
        },
        410
      );
    }

    if (pathname === '/api/users/pair/request' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const rate = limitPairAttempt(clientIp);
      if (!rate.ok) {
        return rateLimitResponse('Too many requests. Please try again later.', rate.retryAfterSeconds);
      }

      const result = await handlePairRequest(auth.user.uid, env);
      return jsonResponse(result.body, result.status);
    }

    if (pathname === '/api/users/pair/accept' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const rate = limitPairAttempt(clientIp);
      if (!rate.ok) {
        return rateLimitResponse('Too many requests. Please try again later.', rate.retryAfterSeconds);
      }

      const body: any = await request.json();
      const { code } = body;
      if (typeof code !== 'string' || code.trim() === '') {
        return jsonResponse({ error: 'Pairing code is required' }, 400);
      }

      const result = await handlePairAccept(auth.user.uid, code, env);
      return jsonResponse(result.body, result.status);
    }

    if (pathname === '/api/users/pair/cancel' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const result = await handlePairCancel(auth.user.uid, env);
      return jsonResponse(result.body, result.status);
    }

    if (pathname === '/api/users/export' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const rate = limitGenericRequest(clientIp);
      if (!rate.ok) {
        return rateLimitResponse('Too many requests. Please try again later.', rate.retryAfterSeconds);
      }

      let zipBytes: Uint8Array;
      try {
        zipBytes = await buildBackupZipBuffer(auth.user.uid, env);
      } catch (error: any) {
        if (error instanceof MissingConfigError) {
          return jsonResponse({ error: 'Backup service is not configured' }, 500);
        }
        throw error;
      }

      return new Response(zipBytes, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="backup_${Date.now()}.zip"`,
        },
      });
    }

    if (pathname === '/api/users/import' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const formData = await request.formData();
      const file = formData.get('file') as File | null;
      if (!file) {
        return jsonResponse({ error: 'No backup file uploaded' }, 400);
      }

      const ab = await file.arrayBuffer();
      const result = await importBackupZipBuffer(auth.user.uid, new Uint8Array(ab), env);
      return jsonResponse(result.body, result.status);
    }

    // =========================================================================
    // STATISTICS ROUTE (/api/statistics)
    // =========================================================================
    if (pathname === '/api/statistics' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const userId = auth.user.uid;
      const user = await db.getUserById(userId, env);
      const partnerId = user?.partnerId;

      const wishes = await db.getWishesForUsers(
        partnerId ? [userId, partnerId] : [userId],
        env
      );

      let partnerTime = 0;
      let partnerCost = 0;
      let fulfilledForMe = 0;

      let myTime = 0;
      let myCost = 0;
      let fulfilledByMe = 0;

      wishes.forEach((w: any) => {
        if (w.status === 'fulfilled') {
          if (w.creatorId === userId) {
            partnerTime += w.actualTime != null ? Number(w.actualTime) : Number(w.estimatedTime || 0);
            partnerCost +=
              w.actualCost != null
                ? parseFloat(String(w.actualCost))
                : parseFloat(String(w.estimatedCost || 0));
            fulfilledForMe += 1;
          } else if (w.creatorId === partnerId) {
            myTime += w.actualTime != null ? Number(w.actualTime) : Number(w.estimatedTime || 0);
            myCost +=
              w.actualCost != null
                ? parseFloat(String(w.actualCost))
                : parseFloat(String(w.estimatedCost || 0));
            fulfilledByMe += 1;
          }
        }
      });

      return jsonResponse({
        partnerTime,
        partnerCost,
        fulfilledForMe,
        myTime,
        myCost,
        fulfilledByMe,
      });
    }

    // =========================================================================
    // SECRETS ROUTES (/api/secrets/*)
    // =========================================================================
    if (pathname === '/api/secrets' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const user = await db.getUserById(auth.user.uid, env);
      if (!user) return jsonResponse({ error: 'User not found' }, 404);
      const partnerId = user.partnerId;

      if (!partnerId) {
        return jsonResponse([]);
      }

      const secrets = await db.getSecretsBetweenCouple(auth.user.uid, partnerId, env);
      return jsonResponse(secrets);
    }

    if (pathname === '/api/secrets' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const body: any = await request.json();
      const { type, content, requirementTime } = body;

      if (!type || !content || requirementTime === undefined) {
        return jsonResponse({ error: 'Missing fields' }, 400);
      }

      const user = await db.getUserById(auth.user.uid, env);
      if (!user) return jsonResponse({ error: 'User not found' }, 404);
      const partnerId = user.partnerId;

      if (!partnerId) {
        return jsonResponse({ error: 'Partner not linked' }, 400);
      }

      const id = uuidv4();
      const newSecret = await db.createSecret(
        {
          id,
          authorId: auth.user.uid,
          targetId: partnerId,
          type,
          content,
          requirementTime: Number(requirementTime),
        },
        env
      );

      return jsonResponse(newSecret);
    }

    const secretDeleteMatch = pathname.match(/^\/api\/secrets\/([^/]+)$/);
    if (secretDeleteMatch && method === 'DELETE') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return authErrorResponse(auth);

      const secretId = decodeURIComponent(secretDeleteMatch[1]);
      const secret = await db.getSecretById(secretId, env);
      if (!secret) {
        return jsonResponse({ error: 'Secret not found' }, 404);
      }

      if (secret.authorId !== auth.user.uid) {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }

      await db.deleteSecret(secretId, env);
      return jsonResponse({ success: true });
    }

    // =========================================================================
    // UPLOAD ROUTE (/api/upload)
    // =========================================================================
    if (pathname === '/api/upload' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return auth.error ? jsonResponse({ error: auth.error }, auth.errorStatus) : statusResponse(auth.errorStatus);

      const rate = limitUploadAttempt(clientIp);
      if (!rate.ok) {
        return rateLimitResponse('Too many requests. Please try again later.', rate.retryAfterSeconds);
      }

      const formData = await request.formData();
      const file = formData.get('file') as File | null;
      if (!file) {
        return jsonResponse({ error: 'No file uploaded' }, 400);
      }

      if (typeof file.size === 'number' && file.size > MAX_UPLOAD_BYTES) {
        return jsonResponse({ error: 'File is too large (max 25 MB).' }, 413);
      }

      const sanitized = sanitizeUpload({
        name: file.name,
        contentType: file.type,
        size: file.size,
      });
      if (!sanitized.ok) {
        return jsonResponse({ error: sanitized.error }, 400);
      }

      // Random key: the nickname must never influence the storage path.
      const key = `${crypto.randomUUID()}${sanitized.extension}`;

      const ab = await file.arrayBuffer();
      const urlResult = await uploadToR2(env, key, new Uint8Array(ab), sanitized.contentType);

      return jsonResponse({ url: urlResult });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  } catch (error: any) {
    // Never leak internal details (SQL, stack traces, file paths) to clients.
    console.error('[worker] unhandled error:', error);
    return jsonResponse({ error: 'Internal server error' }, 500);
  }
}
