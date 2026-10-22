/**
 * Upload hardening policy.
 *
 * The upload endpoint used to accept *any* file, without a size limit and
 * without a content-type check. The file extension was taken verbatim from the
 * client supplied filename and the client supplied MIME type was stored as the
 * object content type, so an attacker could upload `x.html` (served as
 * `text/html`) or `x.svg` (served as `image/svg+xml`, which executes
 * JavaScript when opened directly) and get script execution on the app's own
 * origin -> stored XSS against every user of the app.
 *
 * The policy below is an allowlist of inert media types. The extension is
 * derived ONLY from the MIME allowlist, never from the client filename, and
 * the content type that ends up on the object is always the allowlisted one.
 */

/** Maximum accepted upload size: 25 MB. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/**
 * The complete list of accepted MIME types and their allowed extensions.
 *
 * It deliberately contains NO `text/*` type, no `image/svg+xml` and no
 * `application/javascript` - all of those can execute script when the object
 * is served from the app's own origin.
 */
export const ALLOWED_UPLOAD_TYPES: Record<string, string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/gif': ['.gif'],
  'image/webp': ['.webp'],
  'image/bmp': ['.bmp'],
  'video/mp4': ['.mp4'],
  'video/webm': ['.webm'],
  'video/quicktime': ['.mov'],
  'video/x-msvideo': ['.avi'],
  'video/x-matroska': ['.mkv'],
};

/** Canonical extension per allowed MIME type. */
const EXTENSION_BY_TYPE: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const mime of Object.keys(ALLOWED_UPLOAD_TYPES)) {
    const extensions = ALLOWED_UPLOAD_TYPES[mime];
    if (extensions && extensions.length > 0) {
      map[mime] = extensions[0];
    }
  }
  return map;
})();

/** Strips parameters (`; charset=...`) and normalises to lower case. */
function normalizeContentType(contentType?: string): string {
  if (!contentType) return '';
  const raw = String(contentType).split(';')[0] || '';
  return raw.trim().toLowerCase();
}

/** `true` when the MIME type is on the allowlist. */
export function isAllowedUploadType(contentType: string | undefined): boolean {
  const normalized = normalizeContentType(contentType);
  if (normalized === '') return false;
  return Object.prototype.hasOwnProperty.call(EXTENSION_BY_TYPE, normalized);
}

/**
 * The extension that belongs to the given MIME type (e.g. `image/jpeg` ->
 * `.jpg`). Returns `null` for everything that is not allowlisted.
 */
export function resolveUploadExtension(
  contentType: string | undefined
): string | null {
  const normalized = normalizeContentType(contentType);
  if (!isAllowedUploadType(normalized)) return null;
  return EXTENSION_BY_TYPE[normalized] || null;
}

export interface SanitizeUploadResult {
  ok: boolean;
  error?: string;
  extension: string;
  contentType: string;
}

/**
 * Validates an upload. The returned extension is derived from the MIME
 * allowlist - the client supplied filename is never used to build a path.
 */
export function sanitizeUpload(input: {
  name?: string;
  contentType?: string;
  size?: number;
}): SanitizeUploadResult {
  const size = typeof input?.size === 'number' ? input.size : undefined;

  if (size !== undefined && size > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      error: 'File is too large (max 25 MB).',
      extension: '',
      contentType: 'application/octet-stream',
    };
  }

  const normalized = normalizeContentType(input?.contentType);
  const extension = resolveUploadExtension(normalized);

  if (!extension) {
    // NOTE: the rejected MIME type is intentionally not part of the message.
    return {
      ok: false,
      error: 'Unsupported file type. Allowed: images and videos.',
      extension: '',
      contentType: 'application/octet-stream',
    };
  }

  return {
    ok: true,
    extension,
    contentType: normalized,
  };
}

/**
 * `true` for the allowlisted image/video types, which may be displayed inline.
 */
export function isInlineSafeContentType(contentType: string): boolean {
  const normalized = normalizeContentType(contentType);
  if (!isAllowedUploadType(normalized)) return false;
  return normalized.startsWith('image/') || normalized.startsWith('video/');
}

/**
 * The content type that is safe to serve: the allowlisted type when known,
 * `application/octet-stream` otherwise (never a client supplied type).
 */
export function safeContentTypeFor(contentType: string | undefined): string {
  const normalized = normalizeContentType(contentType);
  if (isAllowedUploadType(normalized)) return normalized;
  return 'application/octet-stream';
}
