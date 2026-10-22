/**
 * Edge-native HS256 JSON Web Tokens.
 *
 * `jsonwebtoken` pulls in Node.js `crypto`/`stream`/`util` which cannot be
 * bundled into Cloudflare Workers without the `nodejs_compat` flag. This
 * implementation uses WebCrypto only, so the Worker bundle stays portable.
 * The produced tokens are byte-compatible with `jsonwebtoken` HS256 output.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const DEFAULT_JWT_TTL_SECONDS = 7 * 24 * 60 * 60;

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

  const body = {
    ...payload,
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

  const payload = JSON.parse(decoder.decode(base64UrlDecode(parts[1])));

  if (payload.exp && Math.floor(Date.now() / 1000) >= payload.exp) {
    throw new Error('Token expired');
  }

  return payload;
}
