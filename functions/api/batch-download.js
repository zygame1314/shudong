import {
  BATCH_DEFAULT_EXPIRES_IN_SECONDS,
  generateSignedToken,
  getSigningSecret,
} from './_signing.js';
import { escapeLikePattern, isValidKey } from './key-utils.js';

const addCorsHeaders = (headers = {}) => {
  const allowedOrigin = '*';
  return {
    ...headers,
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
};

function verifyPassword(request, env) {
  const correctPassword = env.AUTH_PASSWORD;
  if (!correctPassword) return false;
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  return authHeader.substring(7) === correctPassword;
}

export async function onRequestPost({ request, env }) {
  if (!verifyPassword(request, env)) {
    return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
      status: 401,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const R2_BUCKET = env.R2_bucket;
  if (!R2_BUCKET) {
    return new Response(JSON.stringify({ success: false, error: 'Server configuration error (R2 binding).' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  let payload;
  try {
    payload = await request.json();
  } catch (e) {
    return new Response(JSON.stringify({ success: false, error: 'Invalid JSON body' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const { keys } = payload;
  if (!keys || !Array.isArray(keys) || keys.length === 0) {
    return new Response(JSON.stringify({ success: false, error: 'Missing or invalid keys array.' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (keys.some((key) => !isValidKey(key))) {
    return new Response(JSON.stringify({ success: false, error: 'Invalid key in keys array.' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const DB = env.DB;
  if (!DB) {
    return new Response(JSON.stringify({ success: false, error: 'Server configuration error (D1 binding).' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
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

  const allFilesMap = new Map();
  for (const key of keys) {
    const isDirectory = key.endsWith('/');
    if (isDirectory) {
      const escapedPrefix = `${escapeLikePattern(key)}%`;
      const filesInDirStmt = DB.prepare("SELECT key, size FROM files WHERE key LIKE ? ESCAPE '\\' AND is_directory = FALSE");
      const { results: filesInDir } = await filesInDirStmt.bind(escapedPrefix).all();
      if (filesInDir) {
        const baseDir = key.slice(0, -1);
        const lastSlash = baseDir.lastIndexOf('/');
        const rootPrefix = lastSlash >= 0 ? baseDir.slice(0, lastSlash + 1) : '';
        for (const file of filesInDir) {
          if (typeof file.key === 'string' && file.key.startsWith(key)) {
            const relPath = rootPrefix && file.key.startsWith(rootPrefix)
              ? file.key.slice(rootPrefix.length)
              : file.key;
            allFilesMap.set(file.key, {
              key: file.key,
              size: file.size || 0,
              relativePath: relPath,
            });
          }
        }
      }
    } else {
      const singleStmt = DB.prepare('SELECT key, size FROM files WHERE key = ? AND is_directory = FALSE').bind(key);
      const fileRow = typeof singleStmt.first === 'function'
        ? await singleStmt.first()
        : (await singleStmt.all())?.results?.[0];
      allFilesMap.set(key, {
        key,
        size: fileRow?.size || 0,
        relativePath: key.split('/').pop(),
      });
    }
  }

  if (allFilesMap.size === 0 && keys.length > 0) {
    return new Response(JSON.stringify({ success: false, error: '选择的项目中没有可下载的文件。' }), {
      status: 404,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }

  try {
    const signedUrls = [];
    for (const fileInfo of allFilesMap.values()) {
      const { token, expires } = await generateSignedToken(
        fileInfo.key,
        secret,
        BATCH_DEFAULT_EXPIRES_IN_SECONDS
      );
      const urlPath = `/api/download/${encodeURIComponent(fileInfo.key)}?token=${token}&expires=${expires}`;
      signedUrls.push({
        key: fileInfo.key,
        filename: fileInfo.key.split('/').pop(),
        relativePath: fileInfo.relativePath,
        size: fileInfo.size,
        urlPath: urlPath,
      });
    }
    if (signedUrls.length === 0) {
      return new Response(JSON.stringify({ success: false, error: '没有有效的文件可供下载。' }), {
        status: 404,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    return new Response(JSON.stringify({ success: true, files: signedUrls }), {
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  } catch (error) {
    console.error('Error generating signed URLs:', error);
    return new Response(JSON.stringify({ success: false, error: '生成下载链接失败。请稍后重试或联系管理员。' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
}

export async function onRequest(context) {
  if (context.request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
  }
  if (context.request.method === 'POST') {
    return onRequestPost(context);
  }
  return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
    status: 405,
    headers: addCorsHeaders({ 'Content-Type': 'application/json', 'Allow': 'POST, OPTIONS' }),
  });
}
