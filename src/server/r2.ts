import { AwsClient } from 'aws4fetch';

// In-memory fallback store when neither R2_BUCKET binding nor R2 S3 credentials are configured (e.g. local dev without R2 credentials)
const memoryStore = new Map<string, { data: Uint8Array; contentType: string }>();

function getEnv(env: any, key: string): string | undefined {
  if (env && typeof env[key] === 'string' && env[key].trim() !== '') {
    return env[key].trim();
  }
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string' && process.env[key]!.trim() !== '') {
    return process.env[key]!.trim();
  }
  return undefined;
}

export function guessContentType(key: string): string {
  const ext = (key.split('.').pop() || '').toLowerCase().split('?')[0];
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    case 'bmp':
      return 'image/bmp';
    case 'mp4':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'mov':
      return 'video/quicktime';
    case 'avi':
      return 'video/x-msvideo';
    case 'mkv':
      return 'video/x-matroska';
    default:
      return 'application/octet-stream';
  }
}

/**
 * Optional path (prefix) inside the bucket where media objects are stored,
 * e.g. `R2_BUCKET_PATH=media` stores objects under `media/<key>`.
 */
export function getBucketPath(env: any): string {
  const raw = getEnv(env, 'R2_BUCKET_PATH');
  if (!raw) return '';
  return `${raw.replace(/^\/+/, '').replace(/\/+$/, '')}/`;
}

/**
 * Prefixes an object key with the configured bucket path (idempotent).
 */
export function applyBucketPath(env: any, key: string): string {
  const prefix = getBucketPath(env);
  if (!prefix || !key) return key;
  return key.startsWith(prefix) ? key : `${prefix}${key}`;
}

export function extractR2Key(env: any, keyOrUrl: string): string {
  if (!keyOrUrl) return '';
  let cleaned = keyOrUrl.trim();

  const publicUrl = getEnv(env, 'R2_PUBLIC_URL');
  if (publicUrl) {
    const normalizedPublic = publicUrl.replace(/\/+$/, '');
    if (cleaned.startsWith(normalizedPublic + '/')) {
      cleaned = cleaned.slice(normalizedPublic.length + 1);
    }
  }

  if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
    try {
      const parsed = new URL(cleaned);
      cleaned = decodeURIComponent(parsed.pathname);
    } catch {
      // keep as-is
    }
  }

  cleaned = cleaned.replace(/^\/+/, '');
  if (cleaned.startsWith('uploads/')) {
    cleaned = cleaned.slice('uploads/'.length);
  }

  return cleaned.replace(/^\/+/, '');
}

function getS3Config(env: any) {
  const accountId = getEnv(env, 'R2_ACCOUNT_ID');
  const rawEndpoint = getEnv(env, 'R2_ENDPOINT') || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : undefined);
  const accessKeyId = getEnv(env, 'R2_ACCESS_KEY_ID');
  const secretAccessKey = getEnv(env, 'R2_SECRET_ACCESS_KEY');
  const bucketName = getEnv(env, 'R2_BUCKET_NAME');

  if (!rawEndpoint || !accessKeyId || !secretAccessKey || !bucketName) {
    return null;
  }

  const endpoint = rawEndpoint.replace(/\/+$/, '');
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: 's3',
    region: 'auto',
  });

  const buildObjectUrl = (key: string) => {
    const encodedKey = key
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/');
    if (endpoint.endsWith(`/${bucketName}`)) {
      return `${endpoint}/${encodedKey}`;
    }
    return `${endpoint}/${bucketName}/${encodedKey}`;
  };

  return { client, buildObjectUrl, bucketName, endpoint };
}

export async function uploadToR2(
  env: any,
  key: string,
  data: Uint8Array | ArrayBuffer,
  contentType?: string
): Promise<string> {
  const objectKey = extractR2Key(env, key) || key.replace(/^\/+/, '');
  const storageKey = applyBucketPath(env, objectKey);
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const mimeType = contentType || guessContentType(objectKey);

  // 1. Native Cloudflare R2 Bucket binding
  if (env?.R2_BUCKET && typeof env.R2_BUCKET.put === 'function') {
    await env.R2_BUCKET.put(storageKey, bytes, {
      httpMetadata: { contentType: mimeType },
    });
  } else {
    // 2. S3-compatible REST API via aws4fetch
    const s3 = getS3Config(env);
    if (s3) {
      const objectUrl = s3.buildObjectUrl(storageKey);
      const res = await s3.client.fetch(objectUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': mimeType,
        },
        body: bytes,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Failed to upload to R2 (${res.status}): ${errText}`);
      }
    } else {
      // 3. In-memory fallback if neither binding nor S3 credentials are configured
      memoryStore.set(storageKey, { data: bytes, contentType: mimeType });
    }
  }

  const publicUrl = getEnv(env, 'R2_PUBLIC_URL');
  if (publicUrl) {
    return `${publicUrl.replace(/\/+$/, '')}/${storageKey}`;
  }
  return `/uploads/${objectKey}`;
}

export async function getFromR2(
  env: any,
  keyOrUrl: string
): Promise<{ data: Uint8Array; contentType: string } | null> {
  if (!keyOrUrl) return null;
  const objectKey = extractR2Key(env, keyOrUrl);
  if (!objectKey) return null;
  const storageKey = applyBucketPath(env, objectKey);

  // 1. Native Cloudflare R2 Bucket binding
  if (env?.R2_BUCKET && typeof env.R2_BUCKET.get === 'function') {
    const object = await env.R2_BUCKET.get(storageKey);
    if (object) {
      const ab = await object.arrayBuffer();
      const contentType = object.httpMetadata?.contentType || guessContentType(objectKey);
      return {
        data: new Uint8Array(ab),
        contentType,
      };
    }
  }

  // 2. S3-compatible REST API via aws4fetch
  const s3 = getS3Config(env);
  if (s3) {
    const objectUrl = s3.buildObjectUrl(storageKey);
    const res = await s3.client.fetch(objectUrl, { method: 'GET' });
    if (res.ok) {
      const ab = await res.arrayBuffer();
      const contentType = res.headers.get('content-type') || guessContentType(objectKey);
      return {
        data: new Uint8Array(ab),
        contentType,
      };
    }
  }

  // 3. Check in-memory store
  const mem = memoryStore.get(storageKey);
  if (mem) {
    return mem;
  }

  // 4. Fallback: fetch from public URL if keyOrUrl is a full URL or R2_PUBLIC_URL is set
  const publicUrl = getEnv(env, 'R2_PUBLIC_URL');
  const fetchUrl =
    keyOrUrl.startsWith('http://') || keyOrUrl.startsWith('https://')
      ? keyOrUrl
      : publicUrl
      ? `${publicUrl.replace(/\/+$/, '')}/${storageKey}`
      : null;

  if (fetchUrl) {
    try {
      const res = await fetch(fetchUrl);
      if (res.ok) {
        const ab = await res.arrayBuffer();
        const contentType = res.headers.get('content-type') || guessContentType(objectKey);
        return {
          data: new Uint8Array(ab),
          contentType,
        };
      }
    } catch {
      // ignore fetch error
    }
  }

  return null;
}

export async function deleteFromR2(env: any, keyOrUrl: string): Promise<void> {
  if (!keyOrUrl) return;
  const objectKey = extractR2Key(env, keyOrUrl);
  if (!objectKey) return;
  const storageKey = applyBucketPath(env, objectKey);

  // 1. Native Cloudflare R2 Bucket binding
  if (env?.R2_BUCKET && typeof env.R2_BUCKET.delete === 'function') {
    await env.R2_BUCKET.delete(storageKey);
    return;
  }

  // 2. S3-compatible REST API via aws4fetch
  const s3 = getS3Config(env);
  if (s3) {
    const objectUrl = s3.buildObjectUrl(storageKey);
    await s3.client.fetch(objectUrl, { method: 'DELETE' });
    return;
  }

  // 3. In-memory fallback
  memoryStore.delete(storageKey);
}
