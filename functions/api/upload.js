import { validateAndCanonicalizeUpload } from './_mime.js';

const addCorsHeaders = (headers = {}) => {
  const allowedOrigin = '*';
  return {
    ...headers,
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
    'Access-Control-Max-Age': '86400',
  };
};
const jsonResponse = (body, status) =>
  new Response(JSON.stringify(body), {
    status,
    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
  });

export function validateUploadKey(rawFilename) {
  if (typeof rawFilename !== 'string' || rawFilename.length === 0) {
    return { valid: false, error: 'Invalid filename: key must not be empty.' };
  }
  if (rawFilename.includes('\0')) {
    return { valid: false, error: 'Invalid filename: NUL bytes are not allowed.' };
  }
  if (rawFilename.includes('\\')) {
    return { valid: false, error: 'Invalid filename: backslashes are not allowed.' };
  }
  if (rawFilename.startsWith('/') || rawFilename.endsWith('/')) {
    return { valid: false, error: 'Invalid filename: key must not start or end with "/".' };
  }
  const segments = rawFilename.split('/');
  for (const segment of segments) {
    if (segment.length === 0) {
      return { valid: false, error: 'Invalid filename: empty path segments are not allowed.' };
    }
    if (segment === '.' || segment === '..') {
      return { valid: false, error: 'Invalid filename: "." and ".." path segments are not allowed.' };
    }
  }
  return { valid: true, key: rawFilename, segments };
}

function isPreconditionFailedError(error) {
  if (!error) return false;
  if (error.status === 412 || error.code === 'PreconditionFailed') return true;
  const message = typeof error.message === 'string' ? error.message : '';
  return /precondition|etagDoesNotMatch|\b412\b/i.test(message);
}

function isUniqueConstraintError(error) {
  if (!error) return false;
  const message = typeof error.message === 'string' ? error.message : '';
  return /unique constraint|SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY/i.test(message);
}

function verifyPasswordFromFormData(password, env) {
  const correctPassword = env.AUTH_PASSWORD;
  if (!correctPassword) {
    console.error("Server config error: AUTH_PASSWORD not set.");
    return false;
  }
  return password === correctPassword;
}
async function ensureDirectoryExists(db, fullPath, env) {
  const pathSegments = fullPath.split('/').filter(segment => segment.length > 0);
  let currentPath = '';
  for (let i = 0; i < pathSegments.length - 1; i++) {
    const segment = pathSegments[i];
    const parentPathForCurrentDir = currentPath;
    currentPath += segment + '/';
    try {
      const checkStmt = db.prepare('SELECT key FROM files WHERE key = ? AND is_directory = TRUE');
      const existingDir = await checkStmt.bind(currentPath).first();
      if (!existingDir) {
        const insertDirStmt = db.prepare(
          'INSERT OR IGNORE INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, downloads) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        await insertDirStmt.bind(
          currentPath,
          segment,
          0,
          new Date().toISOString(),
          'inode/directory',
          parentPathForCurrentDir,
          true,
          0
        ).run();
        console.log(`Created directory entry in D1: ${currentPath}`);
      }
    } catch (error) {
      console.error(`Error ensuring directory ${currentPath} exists in D1:`, error);
    }
  }
}
export async function onRequestPost({ request, env }) {
  try {
    const R2_BUCKET = env.R2_bucket;
    const DB = env.DB;
    if (!R2_BUCKET || !DB) {
      console.error("Server config error: R2 or D1 binding not found.");
      return jsonResponse({ success: false, error: 'Server configuration error (R2 or D1 binding).' }, 500);
    }
    let formData;
    try {
      formData = await request.formData();
    } catch (e) {
      return jsonResponse({ success: false, error: 'Invalid request body. Expected FormData.' }, 400);
    }
    const file = formData.get('file');
    const password = formData.get('password');
    const rawFilename = file?.name;
    if (!file || !(file instanceof File)) {
      return jsonResponse({ success: false, error: 'File data is missing or invalid in FormData.' }, 400);
    }
    if (!password) {
      return jsonResponse({ success: false, error: 'Password is required in FormData.' }, 400);
    }
    if (!verifyPasswordFromFormData(password, env)) {
      return jsonResponse({ success: false, error: 'Invalid password.' }, 401);
    }
    const validation = validateUploadKey(rawFilename);
    if (!validation.valid) {
      return jsonResponse({ success: false, error: validation.error }, 400);
    }
    const filename = validation.key;
    const MAX_FILE_SIZE = 300 * 1024 * 1024;
    if (file.size > MAX_FILE_SIZE) {
      return jsonResponse({ success: false, error: 'File size exceeds the 300MB limit.' }, 413);
    }

    const existingDbRow = await DB.prepare('SELECT key, size, is_directory FROM files WHERE key = ?')
      .bind(filename)
      .first();

    const dirPrefix = `${filename}/`;
    const dirCollision = await DB.prepare('SELECT key FROM files WHERE key = ? OR parent_path = ? LIMIT 1')
      .bind(dirPrefix, dirPrefix)
      .first();
    if (existingDbRow?.is_directory || dirCollision) {
      return jsonResponse({ success: false, error: 'A directory with this path already exists.' }, 409);
    }

    if (validation.segments.length > 1) {
      const ancestorKeys = [];
      let prefix = '';
      for (let i = 0; i < validation.segments.length - 1; i++) {
        prefix = prefix ? `${prefix}/${validation.segments[i]}` : validation.segments[i];
        ancestorKeys.push(prefix);
      }
      const placeholders = ancestorKeys.map(() => '?').join(', ');
      const ancestorFileCollision = await DB.prepare(
        `SELECT key FROM files WHERE key IN (${placeholders}) AND is_directory = FALSE LIMIT 1`
      )
        .bind(...ancestorKeys)
        .first();
      if (ancestorFileCollision) {
        return jsonResponse({ success: false, error: 'Cannot upload inside an existing file path.' }, 409);
      }
    }

    const existingR2Object = await R2_BUCKET.head(filename);
    const keyAlreadyExists = Boolean(existingDbRow || existingR2Object);

    let allowOverwrite = false;
    if (keyAlreadyExists) {
      const rawOverwrite = formData.get('overwrite');
      const overwriteRequested =
        typeof rawOverwrite === 'string' &&
        (rawOverwrite.toLowerCase() === 'true' || rawOverwrite === '1');
      if (!overwriteRequested) {
        return jsonResponse({ success: false, error: 'A file with this name already exists.' }, 409);
      }
      const correctAdminPassword = env.ADMIN_PASSWORD;
      if (!correctAdminPassword) {
        console.error("Server config error: ADMIN_PASSWORD not set.");
        return jsonResponse({ success: false, error: 'Server configuration error (Admin).' }, 500);
      }
      const adminPassword = formData.get('adminPassword');
      if (typeof adminPassword !== 'string' || adminPassword !== correctAdminPassword) {
        return jsonResponse({ success: false, error: 'Invalid admin password.' }, 403);
      }
      allowOverwrite = true;
    }

    const fileBuffer = await file.arrayBuffer();
    const mimeValidation = validateAndCanonicalizeUpload(
      filename,
      file.type,
      new Uint8Array(fileBuffer)
    );
    if (!mimeValidation.ok) {
      return jsonResponse({ success: false, error: mimeValidation.error }, mimeValidation.status);
    }
    const safeContentType = mimeValidation.contentType;

    try {
      const putOptions = {
        httpMetadata: { contentType: safeContentType },
        ...(!allowOverwrite ? { onlyIf: { etagDoesNotMatch: '*' } } : {}),
      };
      let uploadedObject;
      try {
        uploadedObject = await R2_BUCKET.put(filename, fileBuffer, putOptions);
      } catch (r2PutError) {
        if (!allowOverwrite && isPreconditionFailedError(r2PutError)) {
          return jsonResponse({ success: false, error: 'A file with this name already exists.' }, 409);
        }
        throw r2PutError;
      }
      if (!allowOverwrite && uploadedObject === null) {
        return jsonResponse({ success: false, error: 'A file with this name already exists.' }, 409);
      }
      console.log(`Successfully uploaded ${filename} to R2.`);

      await ensureDirectoryExists(DB, filename, env);
      const parts = filename.split('/');
      const name = parts.pop();
      const parent_path = parts.length > 0 ? parts.join('/') + '/' : '';
      const uploadedAt = new Date().toISOString();

      if (allowOverwrite && existingDbRow) {
        await DB.prepare(
          'UPDATE files SET name = ?, size = ?, uploaded = ?, contentType = ?, parent_path = ? WHERE key = ?'
        )
          .bind(name, file.size, uploadedAt, safeContentType, parent_path, filename)
          .run();

        const sizeDelta = file.size - (Number(existingDbRow.size) || 0);
        try {
          await DB.prepare('UPDATE system_stats SET total_size = MAX(0, total_size + ?) WHERE id = 1')
            .bind(sizeDelta)
            .run();
        } catch (e) {
          console.error('Error updating system_stats after overwrite:', e);
        }
        console.log(`Successfully updated file metadata for ${filename} in D1.`);
      } else {
        try {
          await DB.prepare(
            'INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, downloads) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          )
            .bind(filename, name, file.size, uploadedAt, safeContentType, parent_path, false, 0)
            .run();
        } catch (dbInsertError) {
          if (isUniqueConstraintError(dbInsertError)) {
            return jsonResponse({ success: false, error: 'A file with this name already exists.' }, 409);
          }
          throw dbInsertError;
        }

        try {
          await DB.prepare('UPDATE system_stats SET file_count = file_count + 1, total_size = total_size + ? WHERE id = 1')
            .bind(file.size)
            .run();
        } catch (e) {
          console.error('Error updating system_stats after upload:', e);
        }
        console.log(`Successfully inserted file metadata for ${filename} into D1.`);
      }

      return jsonResponse({ success: true, filename: filename }, 200);
    } catch (r2Error) {
      console.error(`Error uploading ${filename} to R2:`, r2Error);
      return jsonResponse({ success: false, error: `Failed to upload file to storage. ${r2Error.message}` }, 500);
    }
  } catch (error) {
    console.error("Upload processing error:", error);
    return jsonResponse({ success: false, error: 'An unexpected error occurred during upload.' }, 500);
  }
}
export async function onRequest(context) {
  if (context.request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: addCorsHeaders(),
    });
  }
  if (context.request.method === 'POST') {
    return onRequestPost(context);
  }
  return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
    status: 405,
    headers: addCorsHeaders({ 'Content-Type': 'application/json', 'Allow': 'POST, OPTIONS' }),
  });
}
