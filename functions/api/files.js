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
function verifyPassword(request, env) {
  const correctPassword = env.AUTH_PASSWORD;
  if (!correctPassword) {
    console.error("Server config error: AUTH_PASSWORD not set.");
    return false;
  }
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const providedPassword = authHeader.substring(7);
  return providedPassword === correctPassword;
}
const DEFAULT_PAGE_SIZE = 20;

const FILTER_EXTENSIONS = {
  pdf: new Set(['pdf']),
  doc: new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'rtf', 'odt', 'ods', 'odp']),
  image: new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'ico']),
  video: new Set(['mp4', 'webm', 'mov', 'avi', 'mkv', 'flv', 'wmv']),
  audio: new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac']),
  archive: new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2']),
};

function getFileExtension(name) {
  if (!name || typeof name !== 'string') return '';
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function matchesFilter(item, filter) {
  if (!filter || filter === 'all') return true;
  if (filter === 'folder') return !!item.isDirectory;
  if (item.isDirectory) return false;
  const extSet = FILTER_EXTENSIONS[filter];
  if (!extSet) return true;
  return extSet.has(getFileExtension(item.name));
}

function getTimeValue(value) {
  if (!value) return 0;
  let iso = String(value).trim();
  if (iso.includes(' ')) iso = iso.replace(' ', 'T');
  if (!/[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso)) iso += 'Z';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

function sortItems(items, sort = 'name-asc') {
  return items.sort((a, b) => {
    if (!!a.isDirectory !== !!b.isDirectory) {
      return a.isDirectory ? -1 : 1;
    }
    switch (sort) {
      case 'name-desc':
        return b.name.localeCompare(a.name, 'zh-CN', { numeric: true });
      case 'date-desc':
        return getTimeValue(b.uploaded) - getTimeValue(a.uploaded);
      case 'date-asc':
        return getTimeValue(a.uploaded) - getTimeValue(b.uploaded);
      case 'size-desc':
        return (b.size || 0) - (a.size || 0);
      case 'size-asc':
        return (a.size || 0) - (b.size || 0);
      case 'downloads-desc':
        return (b.downloads || 0) - (a.downloads || 0);
      case 'downloads-asc':
        return (a.downloads || 0) - (b.downloads || 0);
      case 'name-asc':
      default:
        return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
    }
  });
}

function parseSearchQuery(raw) {
  const tokens = String(raw || '').trim().split(/\s+/).filter(Boolean);
  const includes = [];
  const excludes = [];
  let isNot = false;
  for (const token of tokens) {
    if (token.toUpperCase() === 'NOT') {
      isNot = true;
      continue;
    }
    if (isNot) {
      excludes.push(token);
      isNot = false;
    } else {
      includes.push(token);
    }
  }
  return { includes, excludes };
}
export async function onRequestGet({ request, env }) {
  if (!verifyPassword(request, env)) {
    return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
      status: 401,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const DB = env.DB;
  if (!DB) {
    console.error("Server config error: D1 binding 'DB' not found.");
    return new Response(JSON.stringify({ success: false, error: 'Server configuration error (D1 binding).' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const url = new URL(request.url);
  const action = url.searchParams.get('action');
  if (action === 'stats') {
    try {
      const stmt = DB.prepare('SELECT file_count as fileCount, total_size as totalSize FROM system_stats WHERE id = 1');
      const stats = await stmt.first();
      return new Response(JSON.stringify({
        success: true,
        stats: {
          fileCount: stats?.fileCount || 0,
          totalSize: stats?.totalSize || 0,
        }
      }), {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    } catch (error) {
      console.error('Error fetching file stats from D1:', error);
      return new Response(JSON.stringify({ success: false, error: 'Failed to fetch file statistics.' }), {
        status: 500,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
  }
  if (action === 'listAllDirs') {
    try {
      const stmt = DB.prepare("SELECT key FROM files WHERE is_directory = TRUE ORDER BY key ASC");
      const { results } = await stmt.all();
      const directories = results.map(row => row.key);
      return new Response(JSON.stringify({ success: true, directories: directories }), {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    } catch (error) {
      console.error('Error fetching all directories from D1:', error);
      return new Response(JSON.stringify({ success: false, error: 'Failed to fetch directory list.' }), {
        status: 500,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
  }
  if (action === 'getHotFolders') {
    try {
      const stmt = DB.prepare(`
        SELECT
          parent_path,
          SUM(downloads) as total_downloads
        FROM files
        WHERE parent_path != '' AND is_directory = FALSE
        GROUP BY parent_path
        ORDER BY total_downloads DESC
        LIMIT 5
      `);
      const { results } = await stmt.all();
      const hotFolders = results.map(row => ({
        path: row.parent_path,
        name: row.parent_path.endsWith('/') ? row.parent_path.slice(0, -1).split('/').pop() : row.parent_path.split('/').pop(),
        total_downloads: row.total_downloads
      }));
      return new Response(JSON.stringify({ success: true, hotFolders: hotFolders }), {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    } catch (error) {
      console.error('Error fetching hot folders from D1:', error);
      return new Response(JSON.stringify({ success: false, error: 'Failed to fetch hot folders.' }), {
        status: 500,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
  }
  if (action === 'recentUploads') {
    try {
      const limitParam = parseInt(url.searchParams.get('limit'), 10);
      const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 20) : 6;
      const stmt = DB.prepare(`
        SELECT key, name, size, uploaded, parent_path, downloads
        FROM files
        WHERE is_directory = FALSE
        ORDER BY uploaded DESC, key DESC
        LIMIT ?
      `);
      const { results } = await stmt.bind(limit).all();
      const files = results.map(row => ({
        key: row.key,
        name: row.name,
        size: row.size,
        uploaded: row.uploaded,
        parent_path: row.parent_path,
        downloads: row.downloads || 0
      }));
      return new Response(JSON.stringify({ success: true, files }), {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    } catch (error) {
      console.error('Error fetching recent uploads from D1:', error);
      return new Response(JSON.stringify({ success: false, error: 'Failed to fetch recent uploads.' }), {
        status: 500,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
  }
  const prefix = url.searchParams.get('prefix') || '';
  const searchTerm = url.searchParams.get('search');
  const filter = (url.searchParams.get('filter') || 'all').toLowerCase();
  const sort = (url.searchParams.get('sort') || 'name-asc').toLowerCase();
  const page = Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || DEFAULT_PAGE_SIZE));
  const offset = (page - 1) * limit;
  try {
    if (searchTerm && searchTerm.trim()) {
      const trimmedSearch = searchTerm.trim();
      console.log(`Performing global search for: "${trimmedSearch}", filter: ${filter}, sort: ${sort}, page: ${page}, limit: ${limit}`);
      const { includes, excludes } = parseSearchQuery(trimmedSearch);
      let filesResults = [];
      let ftsSuccess = false;
      const canUseFTS = excludes.length === 0 && includes.length === 1 && includes[0].length > 3;
      if (canUseFTS) {
        try {
          const escapedTerm = includes[0].replace(/"/g, '""');
          const ftsQuery = `"${escapedTerm}"*`;
          const searchStmt = DB.prepare(`
            SELECT files.key, files.name, files.size, files.uploaded, files.is_directory, files.parent_path, files.downloads
            FROM files
            JOIN files_fts ON files.rowid = files_fts.rowid
            WHERE files_fts.name MATCH ?
          `);
          const { results } = await searchStmt.bind(ftsQuery).all();
          filesResults = results || [];
          ftsSuccess = true;
        } catch (error) {
          console.warn('FTS5 search attempt failed, falling back to LIKE. Error:', error);
          ftsSuccess = false;
        }
      }
      if (!canUseFTS || !ftsSuccess) {
        const whereParts = [];
        const binds = [];
        for (const inc of includes) {
          whereParts.push('name LIKE ?');
          binds.push(`%${inc}%`);
        }
        for (const exc of excludes) {
          whereParts.push('name NOT LIKE ?');
          binds.push(`%${exc}%`);
        }
        const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
        const searchStmt = DB.prepare(`
          SELECT key, name, size, uploaded, is_directory, parent_path, downloads
          FROM files
          ${whereSql}
        `);
        const { results } = binds.length > 0 ? await searchStmt.bind(...binds).all() : await searchStmt.all();
        filesResults = results || [];
      }
      let responseItems = filesResults.map(f => ({
        key: f.key,
        name: f.name,
        size: f.size,
        uploaded: f.uploaded,
        isDirectory: !!f.is_directory,
        parent_path: f.parent_path,
        downloads: f.downloads || 0,
        isSearchResult: true
      }));
      responseItems = responseItems.filter(item => matchesFilter(item, filter));
      sortItems(responseItems, sort);
      const totalItems = responseItems.length;
      const totalPages = Math.max(1, Math.ceil(totalItems / limit));
      const paginatedItems = responseItems.slice(offset, offset + limit);
      return new Response(JSON.stringify({
        success: true,
        files: paginatedItems,
        directories: [],
        isGlobalSearch: true,
        currentPage: page,
        totalPages: totalPages,
        totalItems: totalItems,
        limit: limit,
        filter,
        sort
      }), {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    } else {
      console.log(`Listing files for prefix: "${prefix}", filter: ${filter}, sort: ${sort}, page: ${page}, limit: ${limit}`);
      const filesStmt = DB.prepare(
        'SELECT key, name, size, uploaded, contentType, is_directory, downloads FROM files WHERE parent_path = ? AND is_directory = FALSE'
      );
      const { results: filesFromDb } = await filesStmt.bind(prefix).all();
      const fileList = (filesFromDb || []).map(f => ({
        key: f.key,
        name: f.name,
        size: f.size,
        uploaded: f.uploaded,
        contentType: f.contentType,
        isDirectory: false,
        downloads: f.downloads || 0
      }));
      const dirsStmt = DB.prepare(
        'SELECT key, name, size, uploaded, contentType, is_directory FROM files WHERE parent_path = ? AND is_directory = TRUE'
      );
      const { results: dirsFromDb } = await dirsStmt.bind(prefix).all();
      const dirList = (dirsFromDb || []).map(d => ({
        key: d.key,
        name: d.name,
        size: d.size || 0,
        uploaded: d.uploaded,
        isDirectory: true
      }));
      const combinedItems = [...dirList, ...fileList].filter(item => matchesFilter(item, filter));
      sortItems(combinedItems, sort);
      const totalItems = combinedItems.length;
      const totalPages = Math.max(1, Math.ceil(totalItems / limit));
      const paginatedCombinedItems = combinedItems.slice(offset, offset + limit);
      const responseDirectories = paginatedCombinedItems.filter(item => item.isDirectory);
      const responseFiles = paginatedCombinedItems.filter(item => !item.isDirectory);
      return new Response(JSON.stringify({
        success: true,
        prefix: prefix,
        files: responseFiles,
        directories: responseDirectories,
        isGlobalSearch: false,
        currentPage: page,
        totalPages: totalPages,
        totalItems: totalItems,
        limit: limit,
        filter,
        sort
      }), {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
  } catch (error) {
    const errorContext = searchTerm ? `global search for "${searchTerm}"` : `prefix "${prefix}"`;
    console.error(`Error listing files from D1 during ${errorContext}:`, error);
    return new Response(JSON.stringify({ success: false, error: 'Failed to list files.' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
}
async function recursivelyFindKeys(startKey, DB) {
  const allKeys = new Set([startKey]);
  const dirsToScan = [startKey];
  while (dirsToScan.length > 0) {
    const currentDir = dirsToScan.shift();
    if (!currentDir) continue;
    const stmt = DB.prepare('SELECT key, is_directory FROM files WHERE parent_path = ?');
    const { results } = await stmt.bind(currentDir).all();
    if (results) {
      for (const row of results) {
        allKeys.add(row.key);
        if (row.is_directory) {
          dirsToScan.push(row.key);
        }
      }
    }
  }
  return Array.from(allKeys);
}
export async function onRequestDelete({ request, env, waitUntil }) {
  if (!verifyPassword(request, env)) {
    return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
      status: 401,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  let payload;
  try {
    payload = await request.json();
  } catch (e) {
    return new Response(JSON.stringify({ success: false, error: 'Invalid request body' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const { key, keys, adminPassword } = payload;
  if ((!key && !keys) || !adminPassword) {
    return new Response(JSON.stringify({ success: false, error: 'Missing key(s) or admin password' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const correctAdminPassword = env.ADMIN_PASSWORD;
  if (!correctAdminPassword) {
    console.error("Server config error: ADMIN_PASSWORD not set.");
    return new Response(JSON.stringify({ success: false, error: 'Server configuration error (Admin).' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (adminPassword !== correctAdminPassword) {
    return new Response(JSON.stringify({ success: false, error: 'Invalid admin password' }), {
      status: 403,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const R2_BUCKET = env.R2_bucket;
  const DB = env.DB;
  if (!R2_BUCKET || !DB) {
    console.error("Server config error: R2 or D1 binding not found.");
    return new Response(JSON.stringify({ success: false, error: 'Server configuration error (R2 or D1 binding).' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  try {
    const itemsToDelete = keys || [key];
    if (itemsToDelete.length === 0) {
      return new Response(JSON.stringify({ success: true, deletedCount: 0, message: 'No items to delete.' }), {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    const deleteOperations = async () => {
      try {
        const r2KeysToDelete = new Set();
        const dbKeysToDelete = new Set();
        for (const itemKey of itemsToDelete) {
          const isDirectory = itemKey.endsWith('/');
          if (isDirectory) {
            const keysToDeleteRecursively = await recursivelyFindKeys(itemKey, DB);
            keysToDeleteRecursively.forEach(k => {
              r2KeysToDelete.add(k);
              dbKeysToDelete.add(k);
            });
          } else {
            r2KeysToDelete.add(itemKey);
            dbKeysToDelete.add(itemKey);
          }
        }
        const finalR2Keys = Array.from(r2KeysToDelete);
        const finalDbKeys = Array.from(dbKeysToDelete);
        if (finalR2Keys.length > 0) {
          await R2_BUCKET.delete(finalR2Keys);
          console.log(`Successfully requested deletion of ${finalR2Keys.length} keys from R2.`);
        }
        if (finalDbKeys.length > 0) {
          let totalSizeDeleted = 0;
          let totalCountDeleted = 0;
          const batchSize = 100;
          for (let i = 0; i < finalDbKeys.length; i += batchSize) {
            const batch = finalDbKeys.slice(i, i + batchSize);
            try {
              const placeholders = batch.map(() => '?').join(',');
              const statsStmt = DB.prepare(`SELECT SUM(size) as batchSize, COUNT(*) as batchCount FROM files WHERE key IN (${placeholders}) AND is_directory = FALSE`);
              const stats = await statsStmt.bind(...batch).first();
              if (stats) {
                totalSizeDeleted += (stats.batchSize || 0);
                totalCountDeleted += (stats.batchCount || 0);
              }
            } catch (e) {
              console.error('Error calculating stats for deletion batch:', e);
            }
            const stmt = DB.prepare(`DELETE FROM files WHERE key IN (${batch.map(() => '?').join(',')})`);
            await stmt.bind(...batch).run();
          }
          if (totalCountDeleted > 0) {
             try {
               await DB.prepare('UPDATE system_stats SET file_count = MAX(0, file_count - ?), total_size = MAX(0, total_size - ?) WHERE id = 1')
                  .bind(totalCountDeleted, totalSizeDeleted).run();
             } catch (e) {
               console.error('Error updating system_stats after deletion:', e);
             }
          }
          console.log(`Successfully deleted ${finalDbKeys.length} keys from D1.`);
        }
      } catch (error) {
        console.error(`Error during background deletion:`, error);
      }
    };
    waitUntil(deleteOperations());
    return new Response(JSON.stringify({ success: true, message: `Deletion of ${itemsToDelete.length} item(s) initiated.` }), {
      status: 202,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  } catch (error) {
    console.error(`Error initiating deletion:`, error);
    return new Response(JSON.stringify({ success: false, error: 'Failed to initiate file deletion.' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
}
export async function onRequestPut({ request, env }) {
  if (!verifyPassword(request, env)) {
    return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
      status: 401,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  let payload;
  try {
    payload = await request.json();
  } catch (e) {
    return new Response(JSON.stringify({ success: false, error: 'Invalid request body' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const { key, newName, adminPassword } = payload;
  if (!key || !newName || !adminPassword) {
    return new Response(JSON.stringify({ success: false, error: 'Missing key, newName, or admin password' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const correctAdminPassword = env.ADMIN_PASSWORD;
  if (!correctAdminPassword) {
    console.error("Server config error: ADMIN_PASSWORD not set.");
    return new Response(JSON.stringify({ success: false, error: 'Server configuration error (Admin).' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (adminPassword !== correctAdminPassword) {
    return new Response(JSON.stringify({ success: false, error: 'Invalid admin password' }), {
      status: 403,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const R2_BUCKET = env.R2_bucket;
  const DB = env.DB;
  if (!R2_BUCKET || !DB) {
    console.error("Server config error: R2 or D1 binding not found.");
    return new Response(JSON.stringify({ success: false, error: 'Server configuration error (R2 or D1 binding).' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  try {
    const fileStmt = DB.prepare('SELECT * FROM files WHERE key = ?');
    const fileToRename = await fileStmt.bind(key).first();
    if (!fileToRename) {
      return new Response(JSON.stringify({ success: false, error: 'Item not found in database' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    const isDirectory = fileToRename.is_directory;
    const parentPath = fileToRename.parent_path;
    const newKey = `${parentPath}${newName}${isDirectory ? '/' : ''}`;
    if (isDirectory) {
      const listStmt = DB.prepare('SELECT * FROM files WHERE key LIKE ?');
      const { results: itemsToRename } = await listStmt.bind(`${key}%`).all();
      const r2ObjectsToCopy = [];
      const dbUpdates = [];
      for (const item of itemsToRename) {
        const newSubKey = item.key.replace(key, newKey);
        r2ObjectsToCopy.push({ source: item.key, destination: newSubKey });
        const newSubParentPath = item.parent_path.replace(key, newKey);
        const newSubName = newSubKey.endsWith('/') ? newSubKey.slice(0, -1).split('/').pop() : newSubKey.split('/').pop();
        dbUpdates.push(DB.prepare('UPDATE files SET key = ?, name = ?, parent_path = ? WHERE key = ?').bind(newSubKey, newSubName, newSubParentPath, item.key));
      }
      for (const { source, destination } of r2ObjectsToCopy) {
        const head = await R2_BUCKET.head(source);
        if (head) {
          await R2_BUCKET.put(destination, null, {
            copySource: source,
            httpMetadata: head.httpMetadata
          });
        }
      }
      await DB.batch(dbUpdates);
      const keysToDelete = r2ObjectsToCopy.map(o => o.source);
      if (keysToDelete.length > 0) {
        await R2_BUCKET.delete(keysToDelete);
      }
    } else {
      const head = await R2_BUCKET.head(key);
      if (head === null) {
        return new Response(JSON.stringify({ success: false, error: 'File not found in R2' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
      }
      await R2_BUCKET.put(newKey, null, {
        copySource: key,
        httpMetadata: head.httpMetadata
      });
      await R2_BUCKET.delete(key);
      const stmt = DB.prepare('UPDATE files SET key = ?, name = ? WHERE key = ?');
      await stmt.bind(newKey, newName, key).run();
    }
    return new Response(JSON.stringify({ success: true, message: `Item renamed to ${newName}` }), {
      status: 200,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  } catch (error) {
    console.error(`Error renaming item:`, error);
    return new Response(JSON.stringify({ success: false, error: 'Failed to rename item.' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
}
export async function onRequestPost({ request, env, waitUntil }) {
  if (!verifyPassword(request, env)) {
    return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
      status: 401,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  let payload;
  try {
    payload = await request.json();
  } catch (e) {
    return new Response(JSON.stringify({ success: false, error: 'Invalid request body' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const { sourceKey, destinationPath, adminPassword } = payload;
  if (!sourceKey || destinationPath === undefined || !adminPassword) {
    return new Response(JSON.stringify({ success: false, error: 'Missing sourceKey, destinationPath, or admin password' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const correctAdminPassword = env.ADMIN_PASSWORD;
  if (!correctAdminPassword) {
    console.error("Server config error: ADMIN_PASSWORD not set.");
    return new Response(JSON.stringify({ success: false, error: 'Server configuration error (Admin).' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (adminPassword !== correctAdminPassword) {
    return new Response(JSON.stringify({ success: false, error: 'Invalid admin password' }), {
      status: 403,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const R2_BUCKET = env.R2_bucket;
  const DB = env.DB;
  if (!R2_BUCKET || !DB) {
    console.error("Server config error: R2 or D1 binding not found.");
    return new Response(JSON.stringify({ success: false, error: 'Server configuration error (R2 or D1 binding).' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  try {
    const fileStmt = DB.prepare('SELECT * FROM files WHERE key = ?');
    const itemToMove = await fileStmt.bind(sourceKey).first();
    if (!itemToMove) {
      return new Response(JSON.stringify({ success: false, error: 'Item not found in database' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    const isDirectory = itemToMove.is_directory;
    const itemName = itemToMove.name;
    const newBaseKey = `${destinationPath}${itemName}${isDirectory ? '/' : ''}`;
    if (newBaseKey === sourceKey) {
      return new Response(JSON.stringify({ success: false, error: 'Source and destination are the same.' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    const destCheckStmt = DB.prepare('SELECT key FROM files WHERE key = ?');
    const destExists = await destCheckStmt.bind(newBaseKey).first();
    if (destExists) {
      return new Response(JSON.stringify({ success: false, error: 'An item with the same name already exists in the destination.' }), { status: 409, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    if (isDirectory) {
      const listStmt = DB.prepare('SELECT * FROM files WHERE key LIKE ?');
      const { results: itemsToMove } = await listStmt.bind(`${sourceKey}%`).all();
      const dbUpdates = [];
      const r2ObjectsToCopy = [];
      for (const item of itemsToMove) {
        const newSubKey = item.key.replace(sourceKey, newBaseKey);
        r2ObjectsToCopy.push({ source: item.key, destination: newSubKey });
        let newParentPath;
        if (item.key === sourceKey) {
          newParentPath = destinationPath;
        } else {
          newParentPath = item.parent_path.replace(sourceKey, newBaseKey);
        }
        dbUpdates.push(DB.prepare('UPDATE files SET key = ?, parent_path = ? WHERE key = ?').bind(newSubKey, newParentPath, item.key));
      }
      for (const { source, destination } of r2ObjectsToCopy) {
        const head = await R2_BUCKET.head(source);
        if (head) {
          await R2_BUCKET.put(destination, null, {
            copySource: source,
            httpMetadata: head.httpMetadata
          });
        }
      }
      await DB.batch(dbUpdates);
      const keysToDelete = r2ObjectsToCopy.map(o => o.source);
      if (keysToDelete.length > 0) {
        waitUntil(R2_BUCKET.delete(keysToDelete));
      }
    } else {
      const head = await R2_BUCKET.head(sourceKey);
      if (head === null) {
        return new Response(JSON.stringify({ success: false, error: 'File not found in R2' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
      }
      await R2_BUCKET.put(newBaseKey, null, {
        copySource: sourceKey,
        httpMetadata: head.httpMetadata
      });
      await R2_BUCKET.delete(sourceKey);
      const stmt = DB.prepare('UPDATE files SET key = ?, parent_path = ? WHERE key = ?');
      await stmt.bind(newBaseKey, destinationPath, sourceKey).run();
    }
    return new Response(JSON.stringify({ success: true, message: `Item successfully moved to ${destinationPath}` }), {
      status: 200,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  } catch (error) {
    console.error(`Error moving item:`, error);
    return new Response(JSON.stringify({ success: false, error: 'Failed to move item.' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
}
export async function onRequest(context) {
  if (context.request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: addCorsHeaders(),
    });
  }
  if (context.request.method === 'GET') {
    return onRequestGet(context);
  }
  if (context.request.method === 'DELETE') {
    return onRequestDelete(context);
  }
  if (context.request.method === 'PUT') {
    return onRequestPut(context);
  }
  if (context.request.method === 'POST') {
    return onRequestPost(context);
  }
  return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
    status: 405,
    headers: addCorsHeaders({ 'Content-Type': 'application/json', 'Allow': 'GET, POST, DELETE, PUT, OPTIONS' }),
  });
}