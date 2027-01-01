const addCorsHeaders = (headers = {}) => {
  return {
    ...headers,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Range',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag, Content-Disposition',
  };
};

const MIME_FALLBACK = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac',
};
async function verifySignature(signature, key, expires, secret) {
  if (Date.now() > parseInt(expires)) {
    console.log("Token expired");
    return false;
  }
  const tokenPayload = `${key}:${expires}`;
  const encoder = new TextEncoder();
  const keyData = encoder.encode(secret);
  const cryptoKey = await crypto.subtle.importKey('raw', keyData, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signatureData = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(tokenPayload));
  const expectedSignature = btoa(String.fromCharCode(...new Uint8Array(signatureData))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  return signature === expectedSignature;
}
function verifyPassword(request, env) {
  const correctPassword = env.AUTH_PASSWORD;
  if (!correctPassword) return false;
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const providedPassword = authHeader.substring(7);
  return providedPassword === correctPassword;
}
export async function onRequest(context) {
  const { request, env, params } = context;
  const path = params.path;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
  }
  let key;
  let isAuthorized = false;
  if (path.length >= 3) {
    const [signature, expires, ...keyParts] = path;
    key = decodeURIComponent(keyParts.join('/'));
    const secret = env.PREVIEW_SECRET || 'default-secret';
    isAuthorized = await verifySignature(signature, key, expires, secret);
    if (!isAuthorized) {
        console.error(`Path-based auth failed for key "${key}". Signature: ${signature}, Expires: ${expires}`);
    }
  }
  else if (path.length === 1) {
    key = decodeURIComponent(path[0]);
    if (verifyPassword(request, env)) {
      isAuthorized = true;
    }
    else {
      const url = new URL(request.url);
      const token = url.searchParams.get('token');
      const expires = url.searchParams.get('expires');
      if (token && expires) {
        const secret = env.PREVIEW_SECRET || 'default-secret';
        isAuthorized = await verifySignature(token, key, expires, secret);
        if (!isAuthorized) {
            console.error(`Query-based auth failed for key "${key}". Token: ${token}, Expires: ${expires}`);
        }
      }
    }
  }
  if (!isAuthorized) {
    return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
      status: 401,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (!key) {
    return new Response(JSON.stringify({ success: false, error: 'Invalid file path' }), {
        status: 400,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  try {
    const url = new URL(request.url);
    const isInline = url.searchParams.get('inline') === 'true';
    const filename = key.split('/').pop();
    const ext = filename.includes('.') ? filename.split('.').pop().toLowerCase() : '';
    const rangeHeader = request.headers.get('Range');

    if (request.method === 'HEAD') {
      const headObj = await env.R2_bucket.head(key);
      if (headObj === null) {
        return new Response(null, { status: 404, headers: addCorsHeaders() });
      }
      const headHeaders = new Headers();
      if (typeof headObj.writeHttpMetadata === 'function') headObj.writeHttpMetadata(headHeaders);
      if (!headHeaders.get('Content-Type') && MIME_FALLBACK[ext]) {
        headHeaders.set('Content-Type', MIME_FALLBACK[ext]);
      }
      if (headObj.httpEtag) headHeaders.set('etag', headObj.httpEtag);
      headHeaders.set('Accept-Ranges', 'bytes');
      headHeaders.set(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(filename)}`
      );
      headHeaders.set('Content-Length', String(headObj.size));
      headHeaders.set('Cache-Control', 'public, max-age=300');
      for (const [k, value] of Object.entries(addCorsHeaders())) headHeaders.set(k, value);
      return new Response(null, { status: 200, headers: headHeaders });
    }

    const getOptions = rangeHeader ? { range: request.headers } : undefined;
    const object = await env.R2_bucket.get(key, getOptions);
    if (object === null) {
      return new Response(JSON.stringify({ success: false, error: 'File not found' }), {
        status: 404,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    if (!headers.get('Content-Type') && MIME_FALLBACK[ext]) {
      headers.set('Content-Type', MIME_FALLBACK[ext]);
    }
    headers.set('etag', object.httpEtag);
    headers.set('Accept-Ranges', 'bytes');
    if (isInline) {
        headers.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(filename)}`);
    } else {
        headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    }
    if (path.length >= 3) {
        headers.set('Cache-Control', 'public, max-age=300');
    }
    let status = 200;
    if (rangeHeader && object.range) {
      const start = object.range.offset ?? 0;
      const length = object.range.length ?? Math.max(0, object.size - start);
      const end = length > 0 ? start + length - 1 : start;
      headers.set('Content-Range', `bytes ${start}-${end}/${object.size}`);
      headers.set('Content-Length', String(length));
      status = 206;
    } else if (typeof object.size === 'number') {
      headers.set('Content-Length', String(object.size));
    }
    const corsHeaders = addCorsHeaders();
    for (const [k, value] of Object.entries(corsHeaders)) {
        headers.set(k, value);
    }
    const isInitialRequest = !rangeHeader || (object.range && (object.range.offset ?? 0) === 0);
    if (isInitialRequest) {
      const updateDownloads = async () => {
        try {
          const DB = env.DB;
          if (DB) {
            const stmt = DB.prepare('UPDATE files SET downloads = downloads + 1 WHERE key = ?');
            await stmt.bind(key).run();
            console.log(`Incremented download count for ${key}`);
          }
        } catch (dbError) {
          console.error(`Failed to update download count for ${key}:`, dbError);
        }
      };
      context.waitUntil(updateDownloads());
    }
    return new Response(object.body, { status, headers });
  } catch (error) {
    console.error(`Error fetching key "${key}" from R2:`, error);
    return new Response(JSON.stringify({ success: false, error: 'Failed to fetch file from storage.' }), {
        status: 500,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
}