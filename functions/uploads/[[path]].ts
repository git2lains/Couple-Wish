import { getFromR2 } from '../../src/server/r2';
import { CORS_HEADERS } from '../../src/server/worker-app';

export const onRequest = async (context: {
  request: Request;
  env: Record<string, any>;
  params: { path?: string | string[] };
}): Promise<Response> => {
  if (context.request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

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
    return new Response('Not found', { status: 404, headers: CORS_HEADERS });
  }

  const result = await getFromR2(context.env, key);
  if (!result) {
    return new Response('Not found', { status: 404, headers: CORS_HEADERS });
  }

  return new Response(result.data, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': result.contentType,
      'Cache-Control': 'public, max-age=31536000',
    },
  });
};
