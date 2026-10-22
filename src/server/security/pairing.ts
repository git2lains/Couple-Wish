/**
 * Consent based pairing handshake.
 *
 * The old flow let any authenticated user claim any other user as partner by
 * simply knowing their UID - which meant that learning somebody's UID was
 * enough to read their wishes, logs and secrets. The handshake below replaces
 * the UID with a short lived, single use pairing CODE:
 *
 *   1. `handlePairRequest` - the requester creates a pending request and
 *      receives a plaintext code (the only time the code is ever revealed).
 *   2. `handlePairAccept`  - the partner enters the code. Only then are both
 *      accounts linked to each other.
 *   3. `handlePairCancel`  - the requester can invalidate a pending request.
 *
 * The module is runtime agnostic on purpose: every handler takes an optional
 * `env` and returns `{ status, body }`, so the Express router and the
 * Cloudflare Worker can share the exact same logic.
 */

import { v4 as uuidv4 } from 'uuid';
import { db } from '../db';

/** Lifetime of a pairing code: 15 minutes. */
export const PAIRING_CODE_TTL_MS = 15 * 60 * 1000;

/** Length of the generated pairing code. */
export const PAIRING_CODE_LENGTH = 8;

/**
 * Uppercase alphanumeric alphabet without visually ambiguous characters
 * (no `0`/`O` and no `1`/`I`). 32 characters -> every byte maps to exactly
 * one character, so no modulo bias exists.
 */
const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function getCrypto(): Crypto {
  const globalCrypto = (globalThis as any)?.crypto;
  if (!globalCrypto || typeof globalCrypto.getRandomValues !== 'function') {
    throw new Error('Secure random number generator is not available');
  }
  return globalCrypto as Crypto;
}

/** Normalises a user supplied code: trimmed and uppercased. */
function normalizePairingCode(code: string): string {
  return String(code ?? '')
    .trim()
    .toUpperCase();
}

/**
 * Generates a cryptographically secure pairing code.
 * Never uses `Math.random`.
 */
export function generatePairingCode(): string {
  const cryptoApi = getCrypto();
  const alphabet = PAIRING_CODE_ALPHABET;
  const limit = Math.floor(256 / alphabet.length) * alphabet.length;

  let code = '';
  const buffer = new Uint8Array(PAIRING_CODE_LENGTH * 2);
  while (code.length < PAIRING_CODE_LENGTH) {
    cryptoApi.getRandomValues(buffer);
    for (let i = 0; i < buffer.length && code.length < PAIRING_CODE_LENGTH; i++) {
      const value = buffer[i];
      if (value < limit) {
        code += alphabet.charAt(value % alphabet.length);
      }
    }
  }
  return code;
}

/**
 * SHA-256 (lowercase hex) of the normalised code. Only the hash is stored,
 * so a leaked database row cannot be turned back into a usable code.
 */
export async function hashPairingCode(code: string): Promise<string> {
  const cryptoApi = getCrypto();
  const normalized = normalizePairingCode(code);
  const data = new TextEncoder().encode(normalized);
  const digest = await cryptoApi.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Step 1: the requester asks for a pairing code.
 * The plaintext code is returned to its owner only.
 */
export async function handlePairRequest(
  userId: string,
  env?: any
): Promise<{ status: number; body: any }> {
  try {
    const user = await db.getUserById(userId, env);
    if (!user) {
      return { status: 404, body: { error: 'User not found' } };
    }
    if (user.partnerId) {
      return { status: 409, body: { error: 'You are already paired' } };
    }

    // Any previous pending request of this user is invalidated.
    await db.cancelPairingRequestsForUser(userId, env);

    const code = generatePairingCode();
    const codeHash = await hashPairingCode(code);
    const expiresAt = new Date(Date.now() + PAIRING_CODE_TTL_MS);

    await db.createPairingRequest(
      {
        id: uuidv4(),
        requesterId: userId,
        codeHash,
        expiresAt,
      },
      env
    );

    return {
      status: 200,
      body: {
        code,
        expiresAt: expiresAt.toISOString(),
      },
    };
  } catch (error: any) {
    return {
      status: 500,
      body: { error: error?.message || 'Failed to create pairing request' },
    };
  }
}

/**
 * Step 2: the partner accepts a pairing code. Both accounts are linked to
 * each other and the request is marked as accepted.
 */
export async function handlePairAccept(
  userId: string,
  code: string,
  env?: any
): Promise<{ status: number; body: any }> {
  try {
    if (typeof code !== 'string' || code.trim() === '') {
      return { status: 400, body: { error: 'Pairing code is required' } };
    }

    const acceptor = await db.getUserById(userId, env);
    if (!acceptor) {
      return { status: 404, body: { error: 'User not found' } };
    }
    if (acceptor.partnerId) {
      return { status: 409, body: { error: 'You are already paired' } };
    }

    const codeHash = await hashPairingCode(code);
    const request = await db.getPendingPairingRequestByCodeHash(codeHash, env);
    if (!request) {
      return { status: 404, body: { error: 'Invalid or expired pairing code' } };
    }

    const requesterId = request.requesterId ? String(request.requesterId) : '';
    if (!requesterId) {
      return { status: 404, body: { error: 'Invalid or expired pairing code' } };
    }
    if (requesterId === String(userId)) {
      return { status: 400, body: { error: 'Cannot pair with yourself' } };
    }

    const requester = await db.getUserById(requesterId, env);
    if (!requester) {
      return { status: 404, body: { error: 'Invalid or expired pairing code' } };
    }
    if (requester.partnerId) {
      return { status: 409, body: { error: 'This pairing request is no longer valid' } };
    }

    // Consume the code atomically: only the request that actually moves the
    // row from `pending` to `accepted` may link the two accounts. A second
    // (parallel) acceptor of the same code loses the race and must not link
    // anybody.
    const accepted = await db.markPairingRequestAccepted(request.id, env);
    if (!accepted) {
      return { status: 409, body: { error: 'This pairing code has already been used' } };
    }

    // Both accounts are linked with a compare-and-set: the link is only
    // written while the account is still unpaired.
    const acceptorLinked = await db.setPartnerIfUnset(userId, requesterId, env);
    if (!acceptorLinked) {
      return { status: 409, body: { error: 'This pairing request is no longer valid' } };
    }

    const requesterLinked = await db.setPartnerIfUnset(requesterId, userId, env);
    if (!requesterLinked) {
      // Roll the half finished pairing back - the requester must not end up
      // with a partner that does not know about the pairing.
      try {
        await db.clearPartnerId(userId, env);
      } catch (rollbackError: any) {
        console.error('[pairing] failed to roll back the half finished pairing:', rollbackError);
      }
      return { status: 409, body: { error: 'This pairing request is no longer valid' } };
    }

    return { status: 200, body: { success: true, partnerId: requesterId } };
  } catch (error: any) {
    return {
      status: 500,
      body: { error: error?.message || 'Failed to accept pairing request' },
    };
  }
}

/**
 * Step 3: the requester cancels a pending request.
 */
export async function handlePairCancel(
  userId: string,
  env?: any
): Promise<{ status: number; body: any }> {
  try {
    await db.cancelPairingRequestsForUser(userId, env);
    return { status: 200, body: { success: true } };
  } catch (error: any) {
    return {
      status: 500,
      body: { error: error?.message || 'Failed to cancel pairing request' },
    };
  }
}
