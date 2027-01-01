import { generateSignedToken, getSigningSecret, parseExpiresIn } from './_signing.js';
import { DEFAULT_BINARY_MIME, getSafeInlineMimeType } from './_mime.js';

const MAX_TEXT_PREVIEW_BYTES = 5 * 1024 * 1024;

const addCorsHeaders = (headers = {}) => {
  return {
    ...headers,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
};

function verifyPassword(request, env) {
  const correctPassword = env.AUTH_PASSWORD;
  if (!correctPassword) {
    return false;
  }
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const providedPassword = authHeader.substring(7);
  return providedPassword === correctPassword;
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: addCorsHeaders(),
    });
  }
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ success: false, error: 'Method Not Allowed' }), {
      status: 405,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (!verifyPassword(request, env)) {
    return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
      status: 401,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const R2_BUCKET = env.R2_bucket;
  if (!R2_BUCKET) {
    console.error("Server config error: R2 binding 'R2_bucket' not found.");
    return new Response(JSON.stringify({ success: false, error: 'Server configuration error.' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const url = new URL(request.url);
  const key = url.searchParams.get('key');
  const isOfficePreview = url.searchParams.get('office') === 'true';
  const isInline = url.searchParams.get('inline') === 'true';
  const previewType = url.searchParams.get('type');
  if (!key) {
    return new Response(JSON.stringify({
      success: false,
      error: 'File key is required.'
    }), {
      status: 400,
      headers: addCorsHeaders({
        'Content-Type': 'application/json'
      }),
    });
  }
  try {
    if (previewType === 'text') {
      const object = await R2_BUCKET.get(key);
      if (object === null) {
        return new Response(JSON.stringify({ success: false, error: 'File not found.' }), {
          status: 404,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      if (typeof object.size === 'number' && object.size > MAX_TEXT_PREVIEW_BYTES) {
        return new Response(JSON.stringify({ success: false, error: '文本文件超过 5MB，请直接下载查看。' }), {
          status: 413,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      const textContent = await object.text();
      return new Response(JSON.stringify({
        success: true,
        content: textContent
      }), {
        status: 200,
        headers: addCorsHeaders({
          'Content-Type': 'application/json'
        }),
      });
    }
    const secret = getSigningSecret(env);
    if (!secret) {
      console.error("Server config error: 'PREVIEW_SECRET' is not configured.");
      return new Response(JSON.stringify({ success: false, error: 'Server configuration error' }), {
        status: 500,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    const expiresInResult = parseExpiresIn(url.searchParams.get('expiresIn'));
    if (!expiresInResult.valid) {
      return new Response(JSON.stringify({ success: false, error: expiresInResult.error }), {
        status: 400,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    const objectHead = await R2_BUCKET.head(key);
    if (objectHead === null) {
      return new Response(JSON.stringify({ success: false, error: 'File not found.' }), {
        status: 404,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    const { token: signature, expires } = await generateSignedToken(
      key,
      secret,
      expiresInResult.value
    );
    const customDomain = env.CDN_DOMAIN;
    const baseUrl = customDomain ? `https://${customDomain}` : new URL(request.url).origin;
    let previewUrl;
    if (isOfficePreview) {
      previewUrl = `${baseUrl}/api/download/${signature}/${expires}/${encodeURIComponent(key)}`;
    } else {
      previewUrl = `${baseUrl}/api/download/${encodeURIComponent(key)}?token=${signature}&expires=${expires}`;
      if (isInline) {
        previewUrl += '&inline=true';
      }
    }
    const effectiveContentType =
      getSafeInlineMimeType(objectHead.httpMetadata?.contentType) || DEFAULT_BINARY_MIME;
    return new Response(
      JSON.stringify({ success: true, url: previewUrl, contentType: effectiveContentType }),
      {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      }
    );
  } catch (error) {
    console.error(`Error generating preview URL for key "${key}":`, error);
    return new Response(JSON.stringify({ success: false, error: 'Failed to generate preview URL.' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
}
