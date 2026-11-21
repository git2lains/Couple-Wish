/**
 * Shared authentication / security helpers.
 *
 * This module is intentionally dependency-free and uses WebCrypto only, so it
 * can be bundled into Cloudflare Workers as well as the Node/Express server.
 *
 * Design rules enforced here:
 *  - No hardcoded secret fallbacks: a missing `JWT_SECRET` is a fatal
 *    misconfiguration and the caller must fail closed.
 *  - Every value that protects an account (reset codes, recovery keys, JWT
 *    ids) is generated with `crypto.getRandomValues` and uniform sampling
 *    (rejection sampling, never modulo bias, never `Math.random`).
 */

import { ConfigError } from './config';

/** Minimum accepted length (in characters) for a user password. */
export const MIN_PASSWORD_LENGTH = 8;

/**
 * bcrypt silently truncates passwords longer than 72 bytes, so anything
 * beyond that is ignored. We reject such passwords instead of pretending
 * the extra characters add strength.
 */
export const MAX_PASSWORD_BYTES = 72;

/** `iss` claim embedded in every token issued by this service. */
export const JWT_ISSUER = 'couple-wish';

/** `aud` claim embedded in every token issued by this service. */
export const JWT_AUDIENCE = 'couple-wish-app';

/** Default token lifetime: 7 days. */
export const DEFAULT_JWT_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Lower/upper bounds for a configurable token lifetime. */
export const MIN_JWT_TTL_SECONDS = 300;
export const MAX_JWT_TTL_SECONDS = 30 * 24 * 60 * 60;

/** Default refresh token lifetime for native mobile apps: 90 days (sliding). */
export const DEFAULT_REFRESH_TTL_SECONDS = 90 * 24 * 60 * 60;
export const MIN_REFRESH_TTL_SECONDS = 24 * 60 * 60;
export const MAX_REFRESH_TTL_SECONDS = 365 * 24 * 60 * 60;

/** Minimum length of the JWT HMAC secret. */
export const MIN_JWT_SECRET_LENGTH = 32;

/** Alphabet used for account recovery keys (no I/O/0/1 look-alikes). */
export const RECOVERY_KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Conservative email shape check.
 * Deliberately simple: it rejects obviously malformed input without trying to
 * implement RFC 5322 (and without rejecting valid but exotic addresses).
 */
const EMAIL_PATTERN = /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/;

const MAX_EMAIL_LENGTH = 254;

const textEncoder = new TextEncoder();

/**
 * Reads a configuration value.
 *
 * Mirrors the `getEnv` helper of `worker-app.ts`: the Cloudflare `env`
 * binding wins over `process.env`, values are trimmed and blank values are
 * treated as "not configured".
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
 * Like {@link readEnv} but throws when the value is missing or blank.
 * Never returns a default: callers must handle the failure explicitly.
 */
export function requireEnv(env: any, key: string): string {
  const value = readEnv(env, key);
  if (!value) {
    throw new Error(`Missing required configuration: ${key}`);
  }
  return value;
}

/**
 * Resolves the JWT signing secret. Fails closed - there is deliberately no
 * fallback constant, because a known secret allows forging tokens for any
 * account.
 *
 * The thrown {@link ConfigError} carries a message that is safe to show to
 * the operator: it names the variable and the rule, never the value.
 */
export function resolveJwtSecret(env?: any): string {
  const secret = readEnv(env, 'JWT_SECRET');
  if (!secret) {
    throw new ConfigError(
      'JWT_SECRET',
      'JWT_SECRET is not configured. Generate one with `openssl rand -base64 48` and add it to the environment.'
    );
  }
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new ConfigError(
      'JWT_SECRET',
      `JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters long (it is ${secret.length}). Generate one with \`openssl rand -base64 48\`.`
    );
  }
  return secret;
}

/**
 * Resolves the token lifetime in seconds.
 * Reads `JWT_TTL_SECONDS`, defaults to {@link DEFAULT_JWT_TTL_SECONDS} and
 * clamps the result to a sane range. Non numeric values fall back to the
 * default instead of disabling expiry.
 */
export function getJwtTtlSeconds(env?: any): number {
  const raw = readEnv(env, 'JWT_TTL_SECONDS');
  if (!raw) {
    return DEFAULT_JWT_TTL_SECONDS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_JWT_TTL_SECONDS;
  }
  const seconds = Math.floor(parsed);
  if (seconds < MIN_JWT_TTL_SECONDS) {
    return MIN_JWT_TTL_SECONDS;
  }
  if (seconds > MAX_JWT_TTL_SECONDS) {
    return MAX_JWT_TTL_SECONDS;
  }
  return seconds;
}

/**
 * Resolves the sliding refresh-token lifetime in seconds (native mobile apps).
 * Reads `REFRESH_TOKEN_TTL_SECONDS`, defaults to 90 days and clamps to [1d, 365d].
 */
export function getRefreshTokenTtlSeconds(env?: any): number {
  const raw = readEnv(env, 'REFRESH_TOKEN_TTL_SECONDS');
  if (!raw) {
    return DEFAULT_REFRESH_TTL_SECONDS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_REFRESH_TTL_SECONDS;
  }
  const seconds = Math.floor(parsed);
  if (seconds < MIN_REFRESH_TTL_SECONDS) {
    return MIN_REFRESH_TTL_SECONDS;
  }
  if (seconds > MAX_REFRESH_TTL_SECONDS) {
    return MAX_REFRESH_TTL_SECONDS;
  }
  return seconds;
}

/** Normalizes an email address: trims and lowercases it. */
export function normalizeEmail(email: unknown): string {
  if (email === null || email === undefined) {
    return '';
  }
  return String(email).trim().toLowerCase();
}

/** Returns true when the value looks like a usable email address. */
export function isValidEmail(email: unknown): boolean {
  if (typeof email !== 'string') {
    return false;
  }
  const candidate = email.trim();
  if (!candidate || candidate.length > MAX_EMAIL_LENGTH) {
    return false;
  }
  return EMAIL_PATTERN.test(candidate);
}

/**
 * Validates a plain-text password.
 * Rules: must be a string, at least {@link MIN_PASSWORD_LENGTH} characters,
 * at most {@link MAX_PASSWORD_BYTES} UTF-8 bytes and not blank.
 */
export function validatePassword(password: unknown): { ok: boolean; error?: string } {
  if (typeof password !== 'string') {
    return { ok: false, error: 'Password is required' };
  }
  if (password.trim().length === 0) {
    return { ok: false, error: 'Password cannot be empty' };
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long`,
    };
  }
  if (textEncoder.encode(password).length > MAX_PASSWORD_BYTES) {
    return {
      ok: false,
      error: `Password must be at most ${MAX_PASSWORD_BYTES} bytes long`,
    };
  }
  return { ok: true };
}

/**
 * Cryptographically secure random bytes.
 * Chunked because `crypto.getRandomValues` accepts at most 65536 bytes.
 */
export function randomBytes(length: number): Uint8Array {
  if (!Number.isFinite(length) || length <= 0) {
    throw new Error('randomBytes: length must be a positive number');
  }
  const size = Math.floor(length);
  const out = new Uint8Array(size);
  const chunkSize = 65536;
  for (let offset = 0; offset < size; offset += chunkSize) {
    const chunk = out.subarray(offset, Math.min(offset + chunkSize, size));
    crypto.getRandomValues(chunk);
  }
  return out;
}

/**
 * Uniform random integer in `[0, maxExclusive)` using rejection sampling so
 * there is no modulo bias.
 */
export function randomInt(maxExclusive: number): number {
  if (!Number.isFinite(maxExclusive) || maxExclusive <= 0) {
    throw new Error('randomInt: maxExclusive must be a positive number');
  }
  const max = Math.floor(maxExclusive);
  if (max <= 0) {
    throw new Error('randomInt: maxExclusive must be a positive number');
  }
  if (max === 1) {
    return 0;
  }

  // Largest multiple of `max` that fits in a uint32 - values at or above it
  // are rejected to keep the distribution perfectly uniform.
  const limit = Math.floor(0x100000000 / max) * max;

  const buffer = new Uint8Array(4);
  for (;;) {
    crypto.getRandomValues(buffer);
    const value =
      (buffer[0] | (buffer[1] << 8) | (buffer[2] << 16) | (buffer[3] << 24)) >>> 0;
    if (value < limit) {
      return value % max;
    }
  }
}

/** Uniform decimal string of exactly `digits` characters. */
export function randomNumericCode(digits: number): string {
  if (!Number.isFinite(digits) || digits <= 0) {
    throw new Error('randomNumericCode: digits must be a positive number');
  }
  const count = Math.floor(digits);
  let code = '';
  for (let i = 0; i < count; i++) {
    code += String(randomInt(10));
  }
  return code;
}

/**
 * Generates an account recovery key: 25 characters drawn from
 * {@link RECOVERY_KEY_ALPHABET}, formatted as 5 groups of 5 joined by `-`
 * (e.g. `A2B3C-D4E5F-...`). Uses a CSPRNG only.
 */
export function generateRecoveryKey(): string {
  const groupSize = 5;
  const groupCount = 5;
  const alphabet = RECOVERY_KEY_ALPHABET;
  const groups: string[] = [];
  for (let g = 0; g < groupCount; g++) {
    let group = '';
    for (let i = 0; i < groupSize; i++) {
      group += alphabet.charAt(randomInt(alphabet.length));
    }
    groups.push(group);
  }
  return groups.join('-');
}

const DEVICE_ID_PATTERN = /^[a-zA-Z0-9_-]{16,128}$/;

/**
 * Validates and normalizes a client-supplied device identifier.
 * Returns `null` when missing or malformed.
 */
export function normalizeDeviceId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!DEVICE_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

/**
 * Normalizes an optional human-readable device name (e.g. "Pixel 8 (Android 14)").
 */
export function normalizeDeviceName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/[\r\n\t]+/g, ' ');
  if (!trimmed) return null;
  return trimmed.slice(0, 128);
}

/**
 * Generates a 256-bit cryptographically random refresh token encoded as base64url.
 */
export function generateRefreshToken(): string {
  const bytes = randomBytes(32);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Computes the SHA-256 hex digest of a refresh token using WebCrypto.
 * Only this hash is persisted in the database.
 */
export async function hashRefreshToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(token));
  const bytes = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}
