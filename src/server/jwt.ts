/**
 * Edge-native HS256 JSON Web Tokens.
 *
 * `jsonwebtoken` pulls in Node.js `crypto`/`stream`/`util` which cannot be
 * bundled into Cloudflare Workers without the `nodejs_compat` flag. This
 * implementation uses WebCrypto only, so the Worker bundle stays portable.
 * The produced tokens are byte-compatible with `jsonwebtoken` HS256 output.
 */

import {
  DEFAULT_JWT_TTL_SECONDS,
  JWT_AUDIENCE,
  JWT_ISSUER,
  randomBytes,
} from './security/auth-utils';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export { DEFAULT_JWT_TTL_SECONDS };

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signJwt(
  payload: Record<string, any>,
  secret: string,
  expiresInSeconds: number = DEFAULT_JWT_TTL_SECONDS
): Promise<string> {
  if (!secret) {
    throw new Error('JWT secret is not configured');
  }

  const header = { alg: 'HS256', typ: 'JWT' };
  const issuedAt = Math.floor(Date.now() / 1000);

  // `iss`, `aud`, `jti` and the time claims are always overwritten by this
  // implementation so a caller cannot smuggle in its own values.
  const body = {
    ...payload,
    iss: JWT_ISSUER,
    aud: JWT_AUDIENCE,
    jti: toHex(randomBytes(16)),
    iat: issuedAt,
    exp: issuedAt + expiresInSeconds,
  };

  const signingInput = `${base64UrlEncode(encoder.encode(JSON.stringify(header)))}.${base64UrlEncode(
    encoder.encode(JSON.stringify(body))
  )}`;

  const key = await importHmacKey(secret);
  const signature = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput))
  );

  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export async function verifyJwt(token: string, secret: string): Promise<any> {
  if (!token || !secret) {
    throw new Error('Invalid token');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid token');
  }

  let header: any;
  let payload: any;
  try {
    header = JSON.parse(decoder.decode(base64UrlDecode(parts[0])));
    payload = JSON.parse(decoder.decode(base64UrlDecode(parts[1])));
  } catch {
    throw new Error('Invalid token');
  }

  if (!header || typeof header !== 'object' || Array.isArray(header)) {
    throw new Error('Invalid token header');
  }

  // Pin the algorithm: never trust the header to pick the verification
  // method (rejects `none`, `RS256`, ...).
  if (header.alg !== 'HS256') {
    throw new Error('Invalid token algorithm');
  }
  if (header.typ !== undefined && header.typ !== null) {
    if (typeof header.typ !== 'string' || header.typ.toUpperCase() !== 'JWT') {
      throw new Error('Invalid token type');
    }
  }

  const key = await importHmacKey(secret);
  const signature = base64UrlDecode(parts[2]);

  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    signature as unknown as BufferSource,
    encoder.encode(`${parts[0]}.${parts[1]}`) as unknown as BufferSource
  );

  if (!valid) {
    throw new Error('Invalid token signature');
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid token payload');
  }

  // The application identifies users by `uid`; a token without it is useless
  // and must never be accepted.
  if (typeof payload.uid !== 'string' || payload.uid.trim() === '') {
    throw new Error('Invalid token payload');
  }

  const now = Math.floor(Date.now() / 1000);

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new Error('Invalid token expiration');
  }
  if (now >= payload.exp) {
    throw new Error('Token expired');
  }

  if (payload.nbf !== undefined && payload.nbf !== null) {
    if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf)) {
      throw new Error('Invalid token not-before');
    }
    if (now < payload.nbf) {
      throw new Error('Token not active yet');
    }
  }

  if (payload.iss !== JWT_ISSUER) {
    throw new Error('Invalid token issuer');
  }

  const audience = payload.aud;
  const audienceMatches =
    audience === JWT_AUDIENCE ||
    (Array.isArray(audience) && audience.indexOf(JWT_AUDIENCE) !== -1);
  if (!audienceMatches) {
    throw new Error('Invalid token audience');
  }

  return payload;
}
