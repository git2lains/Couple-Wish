/**
 * Password based encryption for backup archives.
 *
 * The legacy (MySQL era) implementation relied on `archiver-zip-encrypted`
 * (ZipCrypto) which cannot run inside Cloudflare Workers. This module provides
 * an edge-compatible equivalent built on WebCrypto:
 *
 *   - Key derivation: PBKDF2 / SHA-256 with a random per-archive salt
 *   - Payload cipher: AES-256-GCM with a random 96-bit IV per entry
 *   - Manifest: authenticated with HMAC-SHA256 (key derived from the password)
 *
 * The manifest is the only *plaintext* part of an archive: it carries the KDF
 * parameters (salt, iteration count) and the per-entry IVs. Without an
 * authentication tag an attacker could swap the salt/IVs or inflate the
 * iteration count (denial of service / key confusion) and the import path
 * would trust those values blindly. Every manifest written by this module
 * therefore carries a `mac` field (hex encoded HMAC-SHA256 over the canonical
 * manifest bytes) which is verified *before* any of the manifest fields are
 * used.
 *
 * A manifest *without* a `mac` field is unauthenticated: deleting the field
 * would downgrade an archive to attacker controlled KDF parameters. Such a
 * manifest is therefore rejected by default - the legacy path has to be
 * enabled explicitly via
 * `decryptBackupFiles(entries, password, { allowLegacyUnauthenticatedManifest: true })`.
 *
 * Archives produced here stay importable by the legacy `unzipper` fallback
 * path, and legacy (unencrypted / ZipCrypto) archives can still be imported.
 */

import { getEnvNumber } from './security/config';

/**
 * OWASP recommends 600,000 iterations for PBKDF2-HMAC-SHA256 (2023+).
 */
export const DEFAULT_PBKDF2_ITERATIONS = 600000;

/**
 * Lower bound for the iteration count. Archives with a lower count are only
 * accepted for legacy (unauthenticated) manifests, never for new ones.
 */
export const MIN_PBKDF2_ITERATIONS = 210000;

/**
 * Upper bound for the iteration count. A tampered manifest must never be able
 * to turn the import into a CPU exhaustion attack.
 */
export const MAX_PBKDF2_ITERATIONS = 5000000;

/** Name of the environment variable that overrides the iteration count. */
export const BACKUP_KDF_ITERATIONS_ENV = 'BACKUP_KDF_ITERATIONS';

const SALT_BYTES = 16;
const IV_BYTES = 12;

/**
 * Byte used to derive the manifest MAC salt from the payload salt.
 * The MAC key must never be derived from the exact same PBKDF2 salt as the
 * payload key.
 */
const MAC_SALT_MASK = 0xa5;

export const MANIFEST_NAME = 'manifest.json';

export interface BackupManifest {
  version: number;
  algorithm: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  entries: Record<string, { iv: string }>;
  /**
   * Hex encoded HMAC-SHA256 over the canonical manifest bytes (the manifest
   * *without* this field). Absent for legacy v2 archives - those are imported
   * without a manifest check (but their iteration count is still clamped).
   */
  mac?: string;
}

/** Options accepted by {@link encryptBackupFiles}. */
export interface EncryptBackupOptions {
  /** PBKDF2 iteration count; clamped into [MIN, MAX]. */
  iterations?: number;
}

/** Options accepted by {@link decryptBackupFiles}. */
export interface DecryptBackupOptions {
  /**
   * Allows importing a legacy archive whose manifest carries NO `mac` field.
   *
   * A manifest without a MAC is *unauthenticated*: its `salt`, `iterations`
   * and `entries` fields are attacker controlled. Deleting the `mac` field
   * would therefore downgrade an authenticated archive to an unauthenticated
   * one, so the legacy path is disabled by default and has to be enabled
   * explicitly (e.g. via an operator supplied environment flag).
   */
  allowLegacyUnauthenticatedManifest?: boolean;
}

export function base64Encode(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64Decode(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Lowercase hex encoding. */
function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Constant-time comparison of two hex strings.
 *
 * The length check is not secret (the MAC length is fixed and public), but
 * the character comparison itself must not short-circuit, otherwise an
 * attacker can recover the expected MAC byte by byte.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Clamps an iteration count into the allowed range. */
export function clampIterations(iterations: number): number {
  if (!Number.isFinite(iterations)) {
    return DEFAULT_PBKDF2_ITERATIONS;
  }
  const rounded = Math.floor(iterations);
  if (rounded < MIN_PBKDF2_ITERATIONS) {
    return MIN_PBKDF2_ITERATIONS;
  }
  if (rounded > MAX_PBKDF2_ITERATIONS) {
    return MAX_PBKDF2_ITERATIONS;
  }
  return rounded;
}

/**
 * Resolves the PBKDF2 iteration count from the environment.
 * `BACKUP_KDF_ITERATIONS` overrides the default; the result is always clamped
 * into [MIN, MAX].
 */
export function resolveBackupIterations(env?: any): number {
  return clampIterations(
    getEnvNumber(
      env,
      BACKUP_KDF_ITERATIONS_ENV,
      DEFAULT_PBKDF2_ITERATIONS,
      MIN_PBKDF2_ITERATIONS,
      MAX_PBKDF2_ITERATIONS
    )
  );
}

/** Imports the raw password as a PBKDF2 base key. */
async function importPbkdf2BaseKey(
  password: string,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(password) as unknown as BufferSource,
    'PBKDF2',
    false,
    usages
  );
}

export async function deriveBackupKey(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const baseKey = await importPbkdf2BaseKey(password, ['deriveKey']);

  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Derives the salt used for the manifest MAC key.
 * It is derived from the payload salt so that both keys stay reproducible
 * from the (stored) salt alone, but they never share the same PBKDF2 salt.
 */
function deriveMacSalt(salt: Uint8Array): Uint8Array {
  const macSalt = new Uint8Array(salt.length);
  for (let i = 0; i < salt.length; i++) {
    macSalt[i] = salt[i] ^ MAC_SALT_MASK;
  }
  return macSalt;
}

/**
 * Derives the HMAC-SHA256 key used to authenticate the manifest.
 * PBKDF2 has no `info` parameter in WebCrypto, so the key is separated by
 * using a different salt (see {@link deriveMacSalt}).
 */
async function deriveManifestMacKey(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const baseKey = await importPbkdf2BaseKey(password, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: deriveMacSalt(salt) as unknown as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return crypto.subtle.importKey(
    'raw',
    bits,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/**
 * Deterministic serialisation of the manifest.
 *
 * The key order is fixed (`version, algorithm, kdf, iterations, salt,
 * entries`), the entry names are sorted and no whitespace is emitted, so both
 * the writer and the verifier produce byte identical input for the MAC.
 * The `mac` field itself is never part of the canonical form.
 */
export function canonicalizeManifest(manifest: BackupManifest): string {
  const names = Object.keys(manifest.entries || {}).sort();
  const entries: Record<string, { iv: string }> = {};
  for (const name of names) {
    const meta = manifest.entries[name];
    if (!meta) continue;
    entries[name] = { iv: String(meta.iv ?? '') };
  }

  return JSON.stringify({
    version: manifest.version,
    algorithm: manifest.algorithm,
    kdf: manifest.kdf,
    iterations: manifest.iterations,
    salt: manifest.salt,
    entries,
  });
}

/** Computes the hex encoded HMAC-SHA256 of the canonical manifest bytes. */
export async function computeManifestMac(
  manifest: BackupManifest,
  macKey: CryptoKey
): Promise<string> {
  const canonical = canonicalizeManifest(manifest);
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      'HMAC',
      macKey,
      new TextEncoder().encode(canonical) as unknown as BufferSource
    )
  );
  return toHex(signature);
}

async function encryptBytes(
  key: CryptoKey,
  data: Uint8Array
): Promise<{ iv: Uint8Array; ciphertext: Uint8Array }> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    data as unknown as BufferSource
  );
  return { iv, ciphertext: new Uint8Array(ciphertext) };
}

async function decryptBytes(
  key: CryptoKey,
  iv: Uint8Array,
  ciphertext: Uint8Array
): Promise<Uint8Array> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    ciphertext as unknown as BufferSource
  );
  return new Uint8Array(plain);
}

/**
 * Encrypts every entry of a backup archive and returns the resulting
 * (still ZIP-packable) file map including the authenticated manifest.
 */
export async function encryptBackupFiles(
  files: Record<string, Uint8Array>,
  password: string,
  options: EncryptBackupOptions = {}
): Promise<Record<string, Uint8Array>> {
  if (!password) {
    throw new Error('A backup password is required');
  }

  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iterations = clampIterations(
    options.iterations ?? DEFAULT_PBKDF2_ITERATIONS
  );
  const key = await deriveBackupKey(password, salt, iterations);
  const macKey = await deriveManifestMacKey(password, salt, iterations);

  const manifest: BackupManifest = {
    version: 2,
    algorithm: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: base64Encode(salt),
    entries: {},
  };

  const result: Record<string, Uint8Array> = {};

  for (const [name, data] of Object.entries(files)) {
    const { iv, ciphertext } = await encryptBytes(key, data);
    manifest.entries[name] = { iv: base64Encode(iv) };
    result[name] = ciphertext;
  }

  // The MAC covers the manifest *without* the mac field itself.
  manifest.mac = await computeManifestMac(manifest, macKey);

  result[MANIFEST_NAME] = new TextEncoder().encode(JSON.stringify(manifest, null, 2));

  return result;
}

/**
 * Decrypts an archive produced by {@link encryptBackupFiles}.
 * Throws when the password is wrong or the payload/manifest was tampered with.
 *
 * A manifest without a `mac` field is an *unauthenticated* legacy manifest:
 * it is only accepted when `options.allowLegacyUnauthenticatedManifest` is
 * explicitly enabled. Otherwise the archive is rejected, so that removing the
 * `mac` field can never downgrade an authenticated archive.
 */
export async function decryptBackupFiles(
  entries: Record<string, Uint8Array>,
  password: string,
  options: DecryptBackupOptions = {}
): Promise<Record<string, Uint8Array>> {
  const manifestRaw = entries[MANIFEST_NAME];
  if (!manifestRaw) {
    throw new Error('Backup manifest missing');
  }

  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestRaw));
  } catch {
    throw new Error('Backup manifest is not valid JSON');
  }

  if (!manifest || typeof manifest !== 'object') {
    throw new Error('Backup manifest is invalid');
  }
  if (!manifest.salt || !manifest.entries) {
    throw new Error('Backup manifest is invalid');
  }

  const salt = base64Decode(manifest.salt);
  const iterations = clampIterations(manifest.iterations);
  const hasMac = typeof manifest.mac === 'string' && manifest.mac.trim() !== '';
  const isLegacy = !hasMac;

  if (hasMac) {
    // Authenticate the manifest *before* any of its fields are trusted.
    const macKey = await deriveManifestMacKey(password, salt, iterations);
    const expected = await computeManifestMac(manifest, macKey);
    if (!timingSafeEqualHex(expected, String(manifest.mac).toLowerCase())) {
      throw new Error('Backup manifest authentication failed');
    }
  } else if (options?.allowLegacyUnauthenticatedManifest !== true) {
    // The manifest carries no MAC: its salt / iterations / entries are not
    // authenticated and must not be trusted. Stripping the `mac` field must
    // not downgrade an archive, so it is rejected unless the caller opted
    // into the legacy (unauthenticated) path explicitly.
    throw new Error('Backup manifest authentication failed');
  }

  const entryNames = Object.keys(manifest.entries || {});
  if (entryNames.length === 0) {
    throw new Error('Invalid backup file or password');
  }

  // Legacy archives (v2, written before the manifest was authenticated) may
  // use an iteration count below MIN_PBKDF2_ITERATIONS. They are still bounded
  // by MAX_PBKDF2_ITERATIONS so that a tampered manifest cannot be used for a
  // CPU exhaustion attack, but the original count is tried as a fallback so
  // that already exported backups stay importable.
  const candidates = [iterations];
  if (isLegacy) {
    const legacyIterations = Math.floor(manifest.iterations);
    if (
      Number.isFinite(legacyIterations) &&
      legacyIterations > 0 &&
      legacyIterations < iterations &&
      legacyIterations <= MAX_PBKDF2_ITERATIONS
    ) {
      candidates.push(legacyIterations);
    }
  }

  for (const candidate of candidates) {
    try {
      const key = await deriveBackupKey(password, salt, candidate);
      const result: Record<string, Uint8Array> = {};
      for (const name of entryNames) {
        const meta = manifest.entries[name];
        const payload = entries[name];
        if (!payload) {
          throw new Error(`Backup entry missing: ${name}`);
        }
        result[name] = await decryptBytes(key, base64Decode(meta.iv), payload);
      }
      return result;
    } catch {
      // Wrong password, wrong iteration count or tampered payload - try the
      // next candidate and report a generic error if none succeeds.
    }
  }

  throw new Error('Invalid backup file or password');
}

export function hasBackupManifest(entries: Record<string, Uint8Array>): boolean {
  return Boolean(entries && entries[MANIFEST_NAME]);
}

/**
 * True when the archive carries a manifest that is authenticated with a MAC.
 *
 * A manifest without a (non empty) `mac` field is an *unauthenticated* legacy
 * manifest: its `salt` / `iterations` / `entries` fields are not protected
 * and must not be trusted. Callers use this helper to reject such archives
 * before they are decrypted.
 */
export function hasBackupManifestMac(entries: Record<string, Uint8Array>): boolean {
  if (!entries) return false;
  const raw = entries[MANIFEST_NAME];
  if (!raw) return false;
  try {
    const manifest = JSON.parse(new TextDecoder().decode(raw));
    if (!manifest || typeof manifest !== 'object') return false;
    return typeof manifest.mac === 'string' && manifest.mac.trim() !== '';
  } catch {
    return false;
  }
}
