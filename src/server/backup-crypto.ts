/**
 * Password based encryption for backup archives.
 *
 * The legacy (MySQL era) implementation relied on `archiver-zip-encrypted`
 * (ZipCrypto) which cannot run inside Cloudflare Workers. This module provides
 * an edge-compatible equivalent built on WebCrypto:
 *
 *   - Key derivation: PBKDF2 / SHA-256 with a random per-archive salt
 *   - Payload cipher: AES-256-GCM with a random 96-bit IV per entry
 *
 * Archives produced here stay importable by the legacy `unzipper` fallback
 * path, and legacy (unencrypted / ZipCrypto) archives can still be imported.
 */

const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export const MANIFEST_NAME = 'manifest.json';

export interface BackupManifest {
  version: number;
  algorithm: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  entries: Record<string, { iv: string }>;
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

export async function deriveBackupKey(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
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
 * (still ZIP-packable) file map including the plaintext manifest.
 */
export async function encryptBackupFiles(
  files: Record<string, Uint8Array>,
  password: string
): Promise<Record<string, Uint8Array>> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const key = await deriveBackupKey(password, salt, PBKDF2_ITERATIONS);

  const manifest: BackupManifest = {
    version: 2,
    algorithm: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: base64Encode(salt),
    entries: {},
  };

  const result: Record<string, Uint8Array> = {};

  for (const [name, data] of Object.entries(files)) {
    const { iv, ciphertext } = await encryptBytes(key, data);
    manifest.entries[name] = { iv: base64Encode(iv) };
    result[name] = ciphertext;
  }

  result[MANIFEST_NAME] = new TextEncoder().encode(JSON.stringify(manifest, null, 2));

  return result;
}

/**
 * Decrypts an archive produced by {@link encryptBackupFiles}.
 * Throws when the password is wrong or the payload was tampered with.
 */
export async function decryptBackupFiles(
  entries: Record<string, Uint8Array>,
  password: string
): Promise<Record<string, Uint8Array>> {
  const manifestRaw = entries[MANIFEST_NAME];
  if (!manifestRaw) {
    throw new Error('Backup manifest missing');
  }

  const manifest: BackupManifest = JSON.parse(new TextDecoder().decode(manifestRaw));
  const salt = base64Decode(manifest.salt);
  const iterations = manifest.iterations || PBKDF2_ITERATIONS;
  const key = await deriveBackupKey(password, salt, iterations);

  const result: Record<string, Uint8Array> = {};

  for (const [name, meta] of Object.entries(manifest.entries || {})) {
    const payload = entries[name];
    if (!payload) {
      throw new Error(`Backup entry missing: ${name}`);
    }
    result[name] = await decryptBytes(key, base64Decode(meta.iv), payload);
  }

  return result;
}

export function hasBackupManifest(entries: Record<string, Uint8Array>): boolean {
  return Boolean(entries && entries[MANIFEST_NAME]);
}
