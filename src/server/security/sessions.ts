/**
 * Device-bound, revocable sliding refresh-token sessions for native mobile
 * (Capacitor) clients.
 *
 * Web browsers never receive a refresh token and continue to rely solely on
 * short-lived Access JWTs.
 */

import { v4 as uuidv4 } from 'uuid';
import { db } from '../db';
import { signJwt } from '../jwt';
import {
  generateRefreshToken,
  getJwtTtlSeconds,
  getRefreshTokenTtlSeconds,
  hashRefreshToken,
  normalizeDeviceId,
  normalizeDeviceName,
} from './auth-utils';

export interface IssueMobileSessionParams {
  userId: string;
  isNativeMobile: boolean;
  deviceId?: unknown;
  deviceName?: unknown;
  env?: any;
}

export interface RefreshMobileSessionParams {
  isNativeMobile: boolean;
  refreshToken?: unknown;
  deviceId?: unknown;
  deviceName?: unknown;
  jwtSecret: string;
  env?: any;
}

export interface RefreshMobileSessionResult {
  ok: boolean;
  status?: number;
  error?: string;
  token?: string;
  refreshToken?: string;
  user?: {
    uid: string;
    email: string;
    nickname: string;
    partnerId: string | null;
  };
}

async function resolveTokenVersion(userId: string, env?: any): Promise<string | undefined> {
  try {
    const current = await db.getUserTokenVersion(userId, env);
    if (current) return current;
    const rotated = await db.rotateUserTokenVersion(userId, env);
    return rotated ?? undefined;
  } catch (error: any) {
    console.error('[sessions] token version lookup failed:', error?.message || error);
    return undefined;
  }
}

/**
 * Issues a new device-bound refresh token for a native mobile client.
 * Returns `undefined` for non-mobile clients, missing/invalid device IDs, or
 * if the `user_sessions` table has not been migrated yet.
 */
export async function issueMobileSession(
  params: IssueMobileSessionParams
): Promise<string | undefined> {
  if (!params.isNativeMobile) {
    return undefined;
  }

  const deviceId = normalizeDeviceId(params.deviceId);
  if (!deviceId) {
    return undefined;
  }

  const deviceName = normalizeDeviceName(params.deviceName);
  const refreshToken = generateRefreshToken();
  const tokenHash = await hashRefreshToken(refreshToken);
  const ttlSeconds = getRefreshTokenTtlSeconds(params.env);
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

  try {
    // Replace any previous active session for this (user, device) pair so
    // re-logging in on the same phone does not accumulate stale sessions.
    await db.revokeUserSessionsByDevice(params.userId, deviceId, params.env);
    const created = await db.createUserSession(
      {
        id: uuidv4(),
        userId: params.userId,
        tokenHash,
        deviceId,
        deviceName,
        expiresAt,
      },
      params.env
    );
    return created ? refreshToken : undefined;
  } catch (error: any) {
    console.error('[sessions] failed to issue mobile session:', error?.message || error);
    return undefined;
  }
}

/**
 * Exchanges a valid, device-bound refresh token for a fresh Access JWT and a
 * rotated refresh token (sliding expiration).
 */
export async function refreshMobileSession(
  params: RefreshMobileSessionParams
): Promise<RefreshMobileSessionResult> {
  if (!params.isNativeMobile) {
    return { ok: false, status: 403, error: 'Refresh tokens are only supported on native mobile apps' };
  }

  const rawToken = typeof params.refreshToken === 'string' ? params.refreshToken.trim() : '';
  const deviceId = normalizeDeviceId(params.deviceId);
  if (!rawToken || rawToken.length < 32 || rawToken.length > 256 || !deviceId) {
    return { ok: false, status: 401, error: 'Invalid refresh session' };
  }

  const tokenHash = await hashRefreshToken(rawToken);
  const session = await db.getUserSessionByTokenHash(tokenHash, params.env);
  if (!session) {
    return { ok: false, status: 401, error: 'Invalid refresh session' };
  }

  // Reuse detection: a previously revoked token was presented again. Revoke
  // every active session on that device immediately.
  if (session.revokedAt) {
    try {
      await db.revokeUserSessionsByDevice(session.userId, session.deviceId, params.env);
    } catch {
      // Best effort
    }
    return { ok: false, status: 401, error: 'Session revoked' };
  }

  // Device binding check: a token extracted and replayed with another deviceId
  // is rejected and revoked.
  if (String(session.deviceId || '') !== deviceId) {
    try {
      await db.revokeUserSessionById(session.id, params.env);
    } catch {
      // Best effort
    }
    return { ok: false, status: 401, error: 'Invalid refresh session' };
  }

  if (!session.expiresAt || new Date(session.expiresAt).getTime() <= Date.now()) {
    try {
      await db.revokeUserSessionById(session.id, params.env);
    } catch {
      // Best effort
    }
    return { ok: false, status: 401, error: 'Session expired' };
  }

  const user = await db.getUserById(session.userId, params.env);
  if (!user) {
    try {
      await db.revokeUserSessionById(session.id, params.env);
    } catch {
      // Best effort
    }
    return { ok: false, status: 401, error: 'Invalid refresh session' };
  }

  const nextRefreshToken = generateRefreshToken();
  const nextTokenHash = await hashRefreshToken(nextRefreshToken);
  const nextExpiresAt = new Date(Date.now() + getRefreshTokenTtlSeconds(params.env) * 1000);
  const deviceName = normalizeDeviceName(params.deviceName);

  const rotated = await db.rotateUserSession(
    {
      id: session.id,
      expectedTokenHash: tokenHash,
      newTokenHash: nextTokenHash,
      expiresAt: nextExpiresAt,
      deviceName,
    },
    params.env
  );

  if (!rotated) {
    return { ok: false, status: 401, error: 'Invalid refresh session' };
  }

  const token = await signJwt(
    {
      uid: user.id,
      email: user.email,
      tv: await resolveTokenVersion(user.id, params.env),
    },
    params.jwtSecret,
    getJwtTtlSeconds(params.env)
  );

  return {
    ok: true,
    token,
    refreshToken: nextRefreshToken,
    user: {
      uid: user.id,
      email: user.email,
      nickname: user.nickname,
      partnerId: user.partnerId ?? null,
    },
  };
}

/**
 * Revokes a single mobile session on explicit logout.
 */
export async function logoutMobileSession(params: {
  refreshToken?: unknown;
  deviceId?: unknown;
  env?: any;
}): Promise<void> {
  const rawToken = typeof params.refreshToken === 'string' ? params.refreshToken.trim() : '';
  const deviceId = normalizeDeviceId(params.deviceId);
  if (!rawToken || !deviceId) return;

  try {
    const tokenHash = await hashRefreshToken(rawToken);
    const session = await db.getUserSessionByTokenHash(tokenHash, params.env);
    if (session && String(session.deviceId || '') === deviceId && !session.revokedAt) {
      await db.revokeUserSessionById(session.id, params.env);
    }
  } catch (error: any) {
    console.error('[sessions] failed to revoke session on logout:', error?.message || error);
  }
}

/**
 * Revokes every mobile session belonging to a user (password change / reset).
 */
export async function revokeAllMobileSessions(userId: string, env?: any): Promise<void> {
  try {
    await db.revokeAllUserSessions(userId, env);
  } catch (error: any) {
    console.error('[sessions] failed to revoke all user sessions:', error?.message || error);
  }
}
