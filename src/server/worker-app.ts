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
} from './backup-crypto';

const uzip: any = (uzipPkg as any).default || uzipPkg;

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Platform',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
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
  return getEnv(env, 'JWT_SECRET') || 'supersecret_jwt_key_here';
}

function jsonResponse(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
    },
  });
}

function statusResponse(status: number, message = ''): Response {
  return new Response(message || null, {
    status,
    headers: CORS_HEADERS,
  });
}

export function isMobileRequest(
  headers: Headers | Record<string, any>,
  body?: any
): boolean {
  const getHeader = (name: string): string => {
    if (headers && typeof (headers as Headers).get === 'function') {
      return ((headers as Headers).get(name) || '').trim();
    }
    const lower = name.toLowerCase();
    const val = (headers as Record<string, any>)?.[lower] ?? (headers as Record<string, any>)?.[name];
    return Array.isArray(val) ? String(val[0] || '').trim() : String(val || '').trim();
  };

  const clientPlatform = getHeader('x-client-platform').toLowerCase();
  if (clientPlatform === 'mobile') return true;

  if (body && body.isMobile === true) return true;

  const origin = getHeader('origin').toLowerCase();
  if (
    origin === 'capacitor://localhost' ||
    origin === 'http://localhost' ||
    origin === 'https://localhost' ||
    origin.startsWith('capacitor://')
  ) {
    return true;
  }

  const userAgent = getHeader('user-agent');
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|wv/i.test(userAgent)) {
    return true;
  }

  return false;
}

export async function verifyTurnstileToken(
  token?: string,
  env?: any,
  headers?: Headers | Record<string, any>,
  body?: any
): Promise<boolean> {
  if (headers && isMobileRequest(headers, body)) {
    return true;
  }
  if (body && body.isMobile === true) {
    return true;
  }

  const secretKey = getEnv(env, 'TURNSTILE_SECRET_KEY');
  if (!secretKey) return true; // Disabled when secret key is not configured
  if (!token) return false;

  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `secret=${encodeURIComponent(secretKey)}&response=${encodeURIComponent(token)}`,
    });

    const data: any = await response.json();
    return Boolean(data.success);
  } catch {
    return false;
  }
}

export function generateRecoveryKey(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let key = '';
  for (let i = 0; i < 25; i++) {
    if (i > 0 && i % 5 === 0) key += '-';
    key += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return key;
}

async function authenticateRequest(
  request: Request,
  env?: any
): Promise<{ user?: any; errorStatus?: number }> {
  const authHeader = request.headers.get('authorization') || request.headers.get('Authorization');
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return { errorStatus: 401 };
  }
  try {
    const decoded = await verifyJwt(token, getJwtSecret(env));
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
  const password = getEnv(env, 'BACKUP_PASSWORD') || 'default_password';
  const encryptedFiles = await encryptBackupFiles(filesMap, password);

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
  const password = getEnv(env, 'BACKUP_PASSWORD') || 'default_password';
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
  // Legacy archives without a manifest are imported as-is.
  if (hasBackupManifest(entries)) {
    try {
      entries = await decryptBackupFiles(entries, password);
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
  const emailsData = JSON.parse(decoder.decode(emailsBuf));
  const requiredEmails: string[] = emailsData.emails || [];

  if (requiredEmails.length > 0) {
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
    if (!requiredEmails.includes(currentUserEmail)) {
      return {
        status: 403,
        body: { error: 'Cannot import. This backup belongs to another account.' },
      };
    }
  }

  const wishes = JSON.parse(decoder.decode(wishesBuf));
  const logs = JSON.parse(decoder.decode(logsBuf));
  const secrets = secretsBuf ? JSON.parse(decoder.decode(secretsBuf)) : [];

  const decodeMedia = async (items: any[]) => {
    for (const item of items) {
      if (item.content && typeof item.content === 'string' && item.content.startsWith('media/')) {
        const mediaBytes = entries[item.content];
        if (mediaBytes) {
          const ext = item.content.split('.').pop() || 'png';
          const newFileName = `${uuidv4()}.${ext}`;
          const contentType = guessContentType(newFileName);
          const uploadedUrl = await uploadToR2(env, newFileName, mediaBytes, contentType);
          item.content = uploadedUrl;
        }
      }
    }
  };

  await decodeMedia(logs);
  await decodeMedia(secrets);

  await db.importBackupData({ wishes, logs, secrets }, env);

  return { status: 200, body: { success: true, message: 'Import successful' } };
}

export async function handleApiRequest(request: Request, env: any = {}): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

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
          ok: Boolean(getEnv(env, 'JWT_SECRET')),
          detail: getEnv(env, 'JWT_SECRET') ? undefined : 'Using the insecure built-in fallback',
        },
        BACKUP_PASSWORD: { ok: Boolean(getEnv(env, 'BACKUP_PASSWORD')) },
        TURNSTILE_SECRET_KEY: { ok: Boolean(getEnv(env, 'TURNSTILE_SECRET_KEY')) },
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
            ? { ok: false, detail: error.message }
            : { ok: true, detail: 'schema reachable' };
        } catch (err: any) {
          database = { ok: false, detail: err?.message || 'connection failed' };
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
    if (pathname === '/api/auth/register' && method === 'POST') {
      const body: any = await request.json();
      const { email, password, nickname, turnstileToken } = body;

      const isTokenValid = await verifyTurnstileToken(turnstileToken, env, request.headers, body);
      if (!isTokenValid) {
        return jsonResponse({ error: 'CAPTCHA verification failed' }, 400);
      }

      const existing = await db.getUserByEmail(email, env);
      if (existing) {
        return jsonResponse({ error: 'Email already exists' }, 400);
      }

      const hashedPassword = await bcrypt.hash(password, 10);
      const id = uuidv4();

      await db.createUser(
        { id, email, password: hashedPassword, nickname: nickname || 'User' },
        env
      );

      const token = await signJwt({ uid: id, email }, getJwtSecret(env));
      return jsonResponse({ token, user: { uid: id, email, nickname } });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body: any = await request.json();
      const { email, password, turnstileToken } = body;

      const isTokenValid = await verifyTurnstileToken(turnstileToken, env, request.headers, body);
      if (!isTokenValid) {
        return jsonResponse({ error: 'CAPTCHA verification failed' }, 400);
      }

      const user = await db.getUserByEmail(email, env);
      if (!user) {
        return jsonResponse({ error: 'Invalid credentials' }, 400);
      }

      const validPassword = await bcrypt.compare(password, user.password);
      if (!validPassword) {
        return jsonResponse({ error: 'Invalid credentials' }, 400);
      }

      const token = await signJwt({ uid: user.id, email: user.email }, getJwtSecret(env));
      return jsonResponse({
        token,
        user: {
          uid: user.id,
          email: user.email,
          nickname: user.nickname,
          partnerId: user.partnerId,
        },
      });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

      const body: any = await request.json();
      const { oldPassword, newPassword } = body;
      if (!oldPassword || !newPassword) {
        return jsonResponse({ error: 'Missing fields' }, 400);
      }

      const user = await db.getUserById(auth.user.uid, env);
      if (!user) return jsonResponse({ error: 'User not found' }, 404);

      const validPassword = await bcrypt.compare(oldPassword, user.password);
      if (!validPassword) return jsonResponse({ error: 'Invalid old password' }, 401);

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      const updated = await db.updateUser(auth.user.uid, { password: hashedPassword }, env);
      if (!updated) {
        return jsonResponse({ error: 'Failed to update password in database' }, 400);
      }
      return jsonResponse({ success: true });
    }

    if (pathname === '/api/auth/forgot-password/request' && method === 'POST') {
      const body: any = await request.json();
      const { email, turnstileToken } = body;

      const isTokenValid = await verifyTurnstileToken(turnstileToken, env, request.headers, body);
      if (!isTokenValid) return jsonResponse({ error: 'CAPTCHA verification failed' }, 400);

      const user = await db.getUserByEmail(email, env);
      if (!user) return jsonResponse({ error: 'User not found' }, 404);
      if (!user.partnerId) {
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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

      const requests = await db.getPendingPasswordResetRequests(auth.user.uid, env);
      return jsonResponse(requests);
    }

    if (pathname === '/api/auth/forgot-password/approve' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

      const body: any = await request.json();
      const { requestId } = body;

      const code = Math.floor(10000000 + Math.random() * 90000000).toString();
      const hashedCode = await bcrypt.hash(code, 10);
      const expiresAt = new Date(Date.now() + 30 * 60000);

      const approved = await db.approvePasswordResetRequest(
        {
          requestId,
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

    if (pathname === '/api/auth/forgot-password/reset-with-code' && method === 'POST') {
      const body: any = await request.json();
      const { email, code, newPassword } = body;

      const user = await db.getUserByEmail(email, env);
      if (!user) return jsonResponse({ error: 'Invalid request' }, 400);

      const resetReq = await db.getLatestApprovedResetRequest(user.id, env);
      if (!resetReq) return jsonResponse({ error: 'No approved request found' }, 400);

      if (new Date() > new Date(resetReq.expiresAt)) {
        return jsonResponse({ error: 'Code expired' }, 400);
      }

      const validCode = await bcrypt.compare(code, resetReq.code);
      if (!validCode) return jsonResponse({ error: 'Invalid code' }, 400);

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      await db.updateUser(user.id, { password: hashedPassword }, env);
      await db.markResetRequestUsed(resetReq.id, env);

      return jsonResponse({ success: true });
    }

    if (pathname === '/api/auth/forgot-password/reset-with-key' && method === 'POST') {
      const body: any = await request.json();
      const { email, recoveryKey, newPassword } = body;

      const user = await db.getUserByEmail(email, env);
      if (!user || !user.recoveryKey) {
        return jsonResponse({ error: 'Invalid recovery key' }, 400);
      }

      const validKey = await bcrypt.compare(recoveryKey, user.recoveryKey);
      if (!validKey) return jsonResponse({ error: 'Invalid recovery key' }, 400);

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      await db.updateUser(user.id, { password: hashedPassword, recoveryKey: null }, env);

      return jsonResponse({ success: true });
    }

    if (pathname === '/api/auth/recovery-key/check' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

      const user = await db.getUserById(auth.user.uid, env);
      if (!user) return statusResponse(404);
      return jsonResponse({ hasKey: !!user.recoveryKey });
    }

    if (pathname === '/api/auth/recovery-key/generate' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

      const key = generateRecoveryKey();
      const hashedKey = await bcrypt.hash(key, 10);
      await db.updateUser(auth.user.uid, { recoveryKey: hashedKey }, env);
      return jsonResponse({ key });
    }

    // =========================================================================
    // WISHES ROUTES (/api/wishes/*)
    // =========================================================================
    if (pathname === '/api/wishes' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

      const wishId = decodeURIComponent(wishStatusMatch[1]);
      const body: any = await request.json();
      const { status, actualTime, actualCost } = body;

      const wish = await db.getWishById(wishId, env);
      if (wish && status === 'fulfilled' && wish.creatorId !== auth.user.uid) {
        return jsonResponse({ error: 'Only creator can mark as fulfilled' }, 403);
      }

      await db.updateWishStatus(wishId, { status, actualTime, actualCost }, env);
      return jsonResponse({ success: true });
    }

    // GET / POST /api/wishes/:id/logs
    const wishLogsMatch = pathname.match(/^\/api\/wishes\/([^/]+)\/logs$/);
    if (wishLogsMatch) {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

      const wishId = decodeURIComponent(wishLogsMatch[1]);

      if (method === 'GET') {
        const wish = await db.getWishById(wishId, env);
        const wishStatus = wish?.status;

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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

      const wishId = decodeURIComponent(wishIdMatch[1]);

      if (method === 'GET') {
        const wish = await db.getWishById(wishId, env);
        if (!wish) return jsonResponse({ error: 'Wish not found' }, 404);
        return jsonResponse(wish);
      }

      if (method === 'DELETE') {
        const wish = await db.getWishById(wishId, env);
        if (!wish) return jsonResponse({ error: 'Wish not found' }, 404);
        if (wish.creatorId !== auth.user.uid) {
          return jsonResponse({ error: 'Only the creator can delete this wish' }, 403);
        }
        await db.deleteWish(wishId, env);
        return jsonResponse({ success: true });
      }
    }

    // =========================================================================
    // USERS ROUTES (/api/users/*)
    // =========================================================================
    if (pathname === '/api/users/pair' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

      const body: any = await request.json();
      const { partnerUid } = body;
      const myUid = auth.user.uid;

      if (myUid === partnerUid) {
        return jsonResponse({ error: 'Cannot pair with yourself' }, 400);
      }

      const partner = await db.getUserById(partnerUid, env);
      if (!partner) {
        return jsonResponse({ error: 'Partner ID not found' }, 404);
      }

      await db.updateUser(myUid, { partnerId: partnerUid }, env);
      await db.updateUser(partnerUid, { partnerId: myUid }, env);

      return jsonResponse({ success: true, partnerId: partnerUid });
    }

    if (pathname === '/api/users/export' && method === 'GET') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

      const zipBytes = await buildBackupZipBuffer(auth.user.uid, env);
      return new Response(zipBytes, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="backup_${Date.now()}.zip"`,
        },
      });
    }

    if (pathname === '/api/users/import' && method === 'POST') {
      const auth = await authenticateRequest(request, env);
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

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
      if (auth.errorStatus) return statusResponse(auth.errorStatus);

      const formData = await request.formData();
      const file = formData.get('file') as File | null;
      if (!file) {
        return jsonResponse({ error: 'No file uploaded' }, 400);
      }

      let username = 'user';
      try {
        const user = await db.getUserById(auth.user.uid, env);
        if (user?.nickname) {
          username = user.nickname.replace(/[^\u4e00-\u9fa5a-zA-Z0-9_]/g, '_');
        }
      } catch {
        // fallback to 'user'
      }

      const originalName = file.name || 'upload.bin';
      const dotIdx = originalName.lastIndexOf('.');
      const ext = dotIdx >= 0 ? originalName.slice(dotIdx) : '';
      const key = `${username}_${Date.now()}${ext}`;

      const ab = await file.arrayBuffer();
      const urlResult = await uploadToR2(
        env,
        key,
        new Uint8Array(ab),
        file.type || guessContentType(key)
      );

      return jsonResponse({ url: urlResult });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  } catch (error: any) {
    return jsonResponse({ error: error?.message || 'Internal server error' }, 500);
  }
}
