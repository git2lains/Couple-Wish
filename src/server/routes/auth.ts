import express from 'express';
import bcrypt from 'bcryptjs';
import { signJwt } from '../jwt';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db';
import { authenticateToken, AuthRequest } from '../middleware/auth.middleware';
import { isMobileRequest, verifyTurnstileTokenDetailed } from '../worker-app';
import {
  issueMobileSession,
  logoutMobileSession,
  refreshMobileSession,
  revokeAllMobileSessions,
} from '../security/sessions';
import {
  generateRecoveryKey,
  getJwtTtlSeconds,
  isValidEmail,
  normalizeEmail,
  randomNumericCode,
  resolveJwtSecret,
  validatePassword,
} from '../security/auth-utils';
import { getClientIp, limitAuthAttempt, limitCodeAttempt, limitGenericRequest } from '../security/rate-limit';
import { isConfigError, isRegistrationAllowed } from '../security/config';

const router = express.Router();

/**
 * Applies a rate limit and answers with 429 when the budget is exhausted.
 * Returns `true` when the request may continue.
 */
function allowRequest(
  res: express.Response,
  result: { ok: boolean; retryAfterSeconds: number },
  message = 'Too many attempts. Please try again later.'
): boolean {
  if (result.ok) return true;
  res.setHeader('Retry-After', String(result.retryAfterSeconds));
  res.status(429).json({ error: message, retryAfter: result.retryAfterSeconds });
  return false;
}

/** Maximum length of a stored/displayed nickname. */
const MAX_NICKNAME_LENGTH = 64;

/**
 * Resolves the JWT secret or `null` when the server is misconfigured.
 * Never falls back to a default secret: the caller must answer with a 500.
 *
 * `lastConfigError` keeps the (safe) message of the failure so the caller
 * can tell the operator exactly which variable is wrong.
 */
let lastConfigError: string | null = null;

function resolveSecretOrNull(): string | null {
  try {
    const secret = resolveJwtSecret(process.env);
    lastConfigError = null;
    return secret;
  } catch (error: any) {
    console.error(
      '[auth] JWT secret is not configured correctly:',
      error?.message || error
    );
    lastConfigError = isConfigError(error) ? error.message : null;
    return null;
  }
}

/**
 * Resolves the token version nonce that is copied into every issued JWT.
 * Rotating it invalidates all previously issued tokens (password change).
 * Returns `undefined` when the database does not know the column yet.
 */
async function resolveTokenVersion(userId: string): Promise<string | undefined> {
  try {
    const current = await db.getUserTokenVersion(userId, process.env);
    if (current) return current;
    const rotated = await db.rotateUserTokenVersion(userId, process.env);
    return rotated ?? undefined;
  } catch (error: any) {
    console.error('[auth] token version lookup failed:', error?.message || error);
    return undefined;
  }
}

/** Coerces a nickname to a trimmed, length-capped string. */
function normalizeNickname(nickname: unknown): string {
  if (nickname === null || nickname === undefined) {
    return 'User';
  }
  const trimmed = String(nickname).trim();
  if (!trimmed) {
    return 'User';
  }
  return trimmed.slice(0, MAX_NICKNAME_LENGTH);
}

/**
 * Looks a user up by the raw email first and falls back to the normalized
 * (lowercased) address, so accounts registered with a mixed-case email keep
 * working.
 */
async function findUserByEmail(email: unknown): Promise<any | null> {
  const raw = typeof email === 'string' ? email.trim() : '';
  if (raw) {
    const byRaw = await db.getUserByEmail(raw);
    if (byRaw) return byRaw;
  }
  const normalized = normalizeEmail(email);
  if (normalized && normalized !== raw) {
    return await db.getUserByEmail(normalized);
  }
  return null;
}

router.get('/registration-status', (req, res) => {
  if (!allowRequest(res, limitGenericRequest(getClientIp(req.headers, req.ip)))) {
    return;
  }
  res.json({ allowRegistration: isRegistrationAllowed(process.env) });
});

router.post('/register', async (req, res) => {
  const { email, password, nickname, turnstileToken, deviceId, deviceName } = req.body || {};
  try {
    if (!isRegistrationAllowed(process.env)) {
      return res.status(403).json({
        error: 'Registration is currently disabled',
        code: 'REGISTRATION_DISABLED',
      });
    }

    if (
      !allowRequest(
        res,
        limitAuthAttempt(getClientIp(req.headers, req.ip), typeof email === 'string' ? email : '')
      )
    ) {
      return;
    }

    const jwtSecret = resolveSecretOrNull();
    if (!jwtSecret) {
      return res.status(500).json({ error: lastConfigError || 'Server misconfiguration' });
    }

    const captcha = await verifyTurnstileTokenDetailed(
      turnstileToken,
      process.env,
      req.headers,
      req.body
    );
    if (!captcha.ok) {
      return res.status(400).json({ error: captcha.reason });
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Invalid email address' });
    }

    const passwordCheck = validatePassword(password);
    if (!passwordCheck.ok) {
      return res.status(400).json({ error: passwordCheck.error });
    }

    const normalizedEmail = normalizeEmail(email);
    const safeNickname = normalizeNickname(nickname);

    const existing = await findUserByEmail(email);
    if (existing) return res.status(400).json({ error: 'Email already exists' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const id = uuidv4();

    await db.createUser({
      id,
      email: normalizedEmail,
      password: hashedPassword,
      nickname: safeNickname,
    });

    const token = await signJwt(
      { uid: id, email: normalizedEmail, tv: await resolveTokenVersion(id) },
      jwtSecret,
      getJwtTtlSeconds(process.env)
    );
    const refreshToken = await issueMobileSession({
      userId: id,
      isNativeMobile: isMobileRequest(req.headers, req.body),
      deviceId,
      deviceName,
      env: process.env,
    });
    res.json({
      token,
      ...(refreshToken ? { refreshToken } : {}),
      user: { uid: id, email: normalizedEmail, nickname: safeNickname },
    });
  } catch (error: any) {
    console.error('[auth] register failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/login', async (req, res) => {
  const { email, password, turnstileToken, deviceId, deviceName } = req.body || {};
  try {
    if (
      !allowRequest(
        res,
        limitAuthAttempt(getClientIp(req.headers, req.ip), typeof email === 'string' ? email : '')
      )
    ) {
      return;
    }

    const jwtSecret = resolveSecretOrNull();
    if (!jwtSecret) {
      return res.status(500).json({ error: lastConfigError || 'Server misconfiguration' });
    }

    const captcha = await verifyTurnstileTokenDetailed(
      turnstileToken,
      process.env,
      req.headers,
      req.body
    );
    if (!captcha.ok) {
      return res.status(400).json({ error: captcha.reason });
    }

    // Generic message for every failure so the response never reveals
    // whether the address exists or which field was wrong.
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }
    if (typeof password !== 'string' || password.length === 0) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }

    const user = await findUserByEmail(email);
    if (!user) return res.status(400).json({ error: 'Invalid credentials' });

    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) return res.status(400).json({ error: 'Invalid credentials' });

    const token = await signJwt(
      { uid: user.id, email: user.email, tv: await resolveTokenVersion(user.id) },
      jwtSecret,
      getJwtTtlSeconds(process.env)
    );
    const refreshToken = await issueMobileSession({
      userId: user.id,
      isNativeMobile: isMobileRequest(req.headers, req.body),
      deviceId,
      deviceName,
      env: process.env,
    });
    res.json({
      token,
      ...(refreshToken ? { refreshToken } : {}),
      user: {
        uid: user.id,
        email: user.email,
        nickname: user.nickname,
        partnerId: user.partnerId,
      },
    });
  } catch (error: any) {
    console.error('[auth] login failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/refresh', async (req, res) => {
  const { refreshToken, deviceId, deviceName } = req.body || {};
  try {
    if (
      !allowRequest(
        res,
        limitAuthAttempt(
          getClientIp(req.headers, req.ip),
          typeof deviceId === 'string' ? deviceId : ''
        )
      )
    ) {
      return;
    }

    const jwtSecret = resolveSecretOrNull();
    if (!jwtSecret) {
      return res.status(500).json({ error: lastConfigError || 'Server misconfiguration' });
    }

    const result = await refreshMobileSession({
      isNativeMobile: isMobileRequest(req.headers, req.body),
      refreshToken,
      deviceId,
      deviceName,
      jwtSecret,
      env: process.env,
    });

    if (!result.ok) {
      return res.status(result.status || 401).json({ error: result.error || 'Invalid refresh session' });
    }

    res.json({
      token: result.token,
      refreshToken: result.refreshToken,
      user: result.user,
    });
  } catch (error: any) {
    console.error('[auth] refresh failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/logout', async (req, res) => {
  const { refreshToken, deviceId } = req.body || {};
  try {
    if (!allowRequest(res, limitGenericRequest(getClientIp(req.headers, req.ip)))) {
      return;
    }
    await logoutMobileSession({ refreshToken, deviceId, env: process.env });
    res.json({ success: true });
  } catch (error: any) {
    console.error('[auth] logout failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/me', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const userId = req.user.uid;
    const user = await db.getUserById(userId);
    if (!user) return res.sendStatus(404);
    res.json({
      uid: user.id,
      email: user.email,
      nickname: user.nickname,
      partnerId: user.partnerId,
      createdAt: user.createdAt,
    });
  } catch (error: any) {
    console.error('[auth] /me failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/password', authenticateToken, async (req: AuthRequest, res) => {
  const { oldPassword, newPassword, deviceId, deviceName } = req.body || {};
  if (!oldPassword || !newPassword) return res.status(400).json({ error: 'Missing fields' });
  try {
    const passwordCheck = validatePassword(newPassword);
    if (!passwordCheck.ok) {
      return res.status(400).json({ error: passwordCheck.error });
    }

    const user = await db.getUserById(req.user.uid);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const validPassword = await bcrypt.compare(oldPassword, user.password);
    if (!validPassword) return res.status(401).json({ error: 'Invalid old password' });

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    const updated = await db.updateUser(req.user.uid, { password: hashedPassword });
    if (!updated) {
      return res.status(400).json({ error: 'Failed to update password in database' });
    }
    // Invalidate every token and mobile refresh session issued before the password change.
    const rotated = await db.rotateUserTokenVersion(req.user.uid, process.env);
    await revokeAllMobileSessions(req.user.uid, process.env);
    let newToken: string | undefined;
    try {
      const secret = resolveJwtSecret(process.env);
      newToken = await signJwt(
        { uid: req.user.uid, email: req.user.email, tv: rotated ?? undefined },
        secret,
        getJwtTtlSeconds(process.env)
      );
    } catch (e) {
      console.error('[auth] failed to sign replacement token on password change:', e);
    }
    const newRefreshToken = await issueMobileSession({
      userId: req.user.uid,
      isNativeMobile: isMobileRequest(req.headers, req.body),
      deviceId,
      deviceName,
      env: process.env,
    });
    res.json({
      success: true,
      token: newToken,
      ...(newRefreshToken ? { refreshToken: newRefreshToken } : {}),
    });
  } catch (error: any) {
    console.error('[auth] password update failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/forgot-password/request', async (req, res) => {
  const { email, turnstileToken } = req.body || {};
  try {
    if (
      !allowRequest(
        res,
        limitAuthAttempt(getClientIp(req.headers, req.ip), typeof email === 'string' ? email : '')
      )
    ) {
      return;
    }

    const captcha = await verifyTurnstileTokenDetailed(
      turnstileToken,
      process.env,
      req.headers,
      req.body
    );
    if (!captcha.ok) return res.status(400).json({ error: captcha.reason });

    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Invalid email address' });
    }

    const user = await findUserByEmail(email);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (!user.partnerId) {
      return res.status(400).json({ error: 'No partner associated with this account' });
    }

    const partner = await db.getUserById(user.partnerId);
    if (!partner || String(partner.partnerId || '') !== String(user.id)) {
      return res.status(400).json({ error: 'No partner associated with this account' });
    }

    const reqId = uuidv4();
    await db.createPasswordResetRequest({
      id: reqId,
      userId: user.id,
      partnerId: user.partnerId,
    });
    res.json({ success: true });
  } catch (error: any) {
    console.error('[auth] forgot-password request failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/forgot-password/pending', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const requests = await db.getPendingPasswordResetRequests(req.user.uid);
    res.json(requests);
  } catch (error: any) {
    console.error('[auth] forgot-password pending failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/forgot-password/approve', authenticateToken, async (req: AuthRequest, res) => {
  const { requestId } = req.body || {};
  try {
    if (
      !allowRequest(
        res,
        limitCodeAttempt(getClientIp(req.headers, req.ip), req.user?.uid || '')
      )
    ) {
      return;
    }

    if (typeof requestId !== 'string' || requestId.trim() === '') {
      return res.status(400).json({ error: 'Request ID is required' });
    }

    // Cryptographically secure code (8 digits, uniform distribution).
    const code = randomNumericCode(8);
    const hashedCode = await bcrypt.hash(code, 10);
    const expiresAt = new Date(Date.now() + 30 * 60000);

    const approved = await db.approvePasswordResetRequest({
      requestId: requestId.trim(),
      partnerId: req.user.uid,
      code: hashedCode,
      expiresAt,
    });

    if (!approved) {
      return res.status(400).json({ error: 'Request not found or already processed' });
    }

    res.json({ code });
  } catch (error: any) {
    console.error('[auth] forgot-password approve failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/forgot-password/reject', authenticateToken, async (req: AuthRequest, res) => {
  const { requestId } = req.body || {};
  try {
    if (!allowRequest(res, limitGenericRequest(getClientIp(req.headers, req.ip), req.user?.uid))) {
      return;
    }

    if (typeof requestId !== 'string' || requestId.trim() === '') {
      return res.status(400).json({ error: 'Request ID is required' });
    }

    await db.rejectPasswordResetRequest({
      requestId: requestId.trim(),
      partnerId: req.user.uid,
    });
    res.json({ success: true });
  } catch (error: any) {
    console.error('[auth] forgot-password reject failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/forgot-password/reset-with-code', async (req, res) => {
  const { email, code, newPassword } = req.body || {};
  try {
    if (
      !allowRequest(
        res,
        limitCodeAttempt(getClientIp(req.headers, req.ip), typeof email === 'string' ? email : '')
      )
    ) {
      return;
    }

    const passwordCheck = validatePassword(newPassword);
    if (!passwordCheck.ok) {
      return res.status(400).json({ error: passwordCheck.error });
    }

    const user = await findUserByEmail(email);
    if (!user) return res.status(400).json({ error: 'Invalid request' });

    const resetReq = await db.getLatestApprovedResetRequest(user.id);
    if (!resetReq) return res.status(400).json({ error: 'No approved request found' });

    // Ensure the approving partner is still mutually paired with the user.
    if (
      !user.partnerId ||
      (resetReq.partnerId && String(resetReq.partnerId) !== String(user.partnerId))
    ) {
      return res.status(400).json({ error: 'No approved request found' });
    }
    const partner = await db.getUserById(user.partnerId);
    if (!partner || String(partner.partnerId || '') !== String(user.id)) {
      return res.status(400).json({ error: 'No approved request found' });
    }

    if (new Date() > new Date(resetReq.expiresAt)) {
      await db.consumeApprovedResetRequest(resetReq.id);
      return res.status(400).json({ error: 'Code expired' });
    }

    const normalizedCode = typeof code === 'string' ? code.trim() : '';
    if (!normalizedCode) {
      return res.status(400).json({ error: 'Invalid code' });
    }

    const validCode = await bcrypt.compare(normalizedCode, resetReq.code);
    if (!validCode) return res.status(400).json({ error: 'Invalid code' });

    // Atomically consume the approved request before changing the password
    // to prevent concurrent replay (TOCTOU).
    const consumed = await db.consumeApprovedResetRequest(resetReq.id);
    if (!consumed) {
      return res.status(400).json({ error: 'Code already used' });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await db.updateUser(user.id, { password: hashedPassword });
    // Invalidate every token and mobile refresh session issued before the reset.
    await db.rotateUserTokenVersion(user.id, process.env);
    await revokeAllMobileSessions(user.id, process.env);

    res.json({ success: true });
  } catch (error: any) {
    console.error('[auth] reset-with-code failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/forgot-password/reset-with-key', async (req, res) => {
  const { email, recoveryKey, newPassword } = req.body || {};
  try {
    if (
      !allowRequest(
        res,
        limitCodeAttempt(getClientIp(req.headers, req.ip), typeof email === 'string' ? email : '')
      )
    ) {
      return;
    }

    const passwordCheck = validatePassword(newPassword);
    if (!passwordCheck.ok) {
      return res.status(400).json({ error: passwordCheck.error });
    }

    const user = await findUserByEmail(email);
    if (!user || !user.recoveryKey) {
      return res.status(400).json({ error: 'Invalid recovery key' });
    }

    if (typeof recoveryKey !== 'string' || recoveryKey.length === 0) {
      return res.status(400).json({ error: 'Invalid recovery key' });
    }

    const validKey = await bcrypt.compare(recoveryKey, user.recoveryKey);
    if (!validKey) return res.status(400).json({ error: 'Invalid recovery key' });

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await db.updateUser(user.id, { password: hashedPassword, recoveryKey: null });
    // Invalidate every token and mobile refresh session issued before the reset.
    await db.rotateUserTokenVersion(user.id, process.env);
    await revokeAllMobileSessions(user.id, process.env);

    res.json({ success: true });
  } catch (error: any) {
    console.error('[auth] reset-with-key failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/recovery-key/check', authenticateToken, async (req: AuthRequest, res) => {
  try {
    if (!allowRequest(res, limitGenericRequest(getClientIp(req.headers, req.ip)))) {
      return;
    }
    const user = await db.getUserById(req.user.uid);
    if (!user) return res.sendStatus(404);
    res.json({ hasKey: !!user.recoveryKey });
  } catch (error: any) {
    console.error('[auth] recovery-key check failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/recovery-key/generate', authenticateToken, async (req: AuthRequest, res) => {
  try {
    if (
      !allowRequest(
        res,
        limitCodeAttempt(getClientIp(req.headers, req.ip), req.user?.email || '')
      )
    ) {
      return;
    }
    const currentUser = await db.getUserById(req.user.uid, process.env);
    const isFirstKey = !currentUser?.recoveryKey;

    // CSPRNG backed recovery key (no Math.random).
    const key = generateRecoveryKey();
    const hashedKey = await bcrypt.hash(key, 10);
    await db.updateUser(req.user.uid, { recoveryKey: hashedKey });

    const { deviceId, deviceName } = req.body || {};
    let newToken: string | undefined;
    let newRefreshToken: string | undefined;
    if (!isFirstKey) {
      const rotated = await db.rotateUserTokenVersion(req.user.uid, process.env);
      await revokeAllMobileSessions(req.user.uid, process.env);
      try {
        const secret = resolveJwtSecret(process.env);
        newToken = await signJwt(
          { uid: req.user.uid, email: req.user.email, tv: rotated ?? undefined },
          secret,
          getJwtTtlSeconds(process.env)
        );
      } catch (e) {
        console.error('[auth] failed to sign replacement token on recovery key reset:', e);
      }
      newRefreshToken = await issueMobileSession({
        userId: req.user.uid,
        isNativeMobile: isMobileRequest(req.headers, req.body),
        deviceId,
        deviceName,
        env: process.env,
      });
    }
    res.json({
      key,
      token: newToken,
      ...(newRefreshToken ? { refreshToken: newRefreshToken } : {}),
    });
  } catch (error: any) {
    console.error('[auth] recovery-key generate failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
