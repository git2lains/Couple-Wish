import { getFromR2 } from '../../src/server/r2';
import {
  buildCorsHeaders,
  buildPreflightResponse,
  resolveRequestOrigin,
} from '../../src/server/security/cors';
import {
  isInlineSafeContentType,
  safeContentTypeFor,
} from '../../src/server/security/upload-policy';

const CONTENT_SECURITY_POLICY =
  "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox";

/**
 * Builds a header-safe file name: everything outside `[A-Za-z0-9._-]` is
 * replaced, leading dots are dropped (no `..`) and the result is capped at
 * 100 characters. Quotes and newlines can therefore never reach the
 * `Content-Disposition` header.
 */
function toSafeFileName(key: string): string {
  const base = String(key || '').split('?')[0].split('/').pop() || 'download';
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 100);
  return cleaned || 'download';
}

export const onRequest = async (context: {
  request: Request;
  env: Record<string, any>;
  params: { path?: string | string[] };
}): Promise<Response> => {
  const origin = resolveRequestOrigin(context.request.headers);

  if (context.request.method === 'OPTIONS') {
    return buildPreflightResponse(origin, context.env);
  }

  const corsHeaders = buildCorsHeaders(origin, context.env);

  const rawParam = context.params?.path;
  let key = '';
  if (Array.isArray(rawParam)) {
    key = rawParam.join('/');
  } else if (typeof rawParam === 'string') {
    key = rawParam;
  } else {
    const url = new URL(context.request.url);
    key = decodeURIComponent(url.pathname.replace(/^\/uploads\//, ''));
  }

  if (!key) {
    return new Response('Not found', { status: 404, headers: corsHeaders });
  }

  const result = await getFromR2(context.env, key);
  if (!result) {
    return new Response('Not found', { status: 404, headers: corsHeaders });
  }

  // Never trust the stored content type blindly: only allowlisted media types
  // are served as-is, everything else is served as a binary download.
  const contentType = safeContentTypeFor(result.contentType);
  const fileName = toSafeFileName(key);
  const disposition = isInlineSafeContentType(contentType)
    ? `inline; filename="${fileName}"`
    : `attachment; filename="${fileName}"`;

  return new Response(result.data, {
    status: 200,
    headers: {
      ...corsHeaders,
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': CONTENT_SECURITY_POLICY,
      'Content-Disposition': disposition,
      'Cross-Origin-Resource-Policy': 'same-site',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Frame-Options': 'DENY',
    },
  });
};
