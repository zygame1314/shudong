import {
  escapeLikePattern,
  isValidDestinationPath,
  isValidKey,
  isValidNameSegment,
} from './key-utils.js';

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
const MAX_PAGE_SIZE = 100;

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
  const isDefaultFilterAndSort = filter === 'all' && sort === 'name-asc';
  const parsedPage = parseInt(url.searchParams.get('page'), 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const parsedLimit = parseInt(url.searchParams.get('limit'), 10);
  const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1
    ? Math.min(parsedLimit, MAX_PAGE_SIZE)
    : DEFAULT_PAGE_SIZE;
  const offset = (page - 1) * limit;
  try {
    if (searchTerm && searchTerm.trim()) {
      const trimmedSearch = searchTerm.trim();
      console.log(`Performing global search for: "${trimmedSearch}", filter: ${filter}, sort: ${sort}, page: ${page}, limit: ${limit}`);
      const { includes, excludes } = parseSearchQuery(trimmedSearch);
      const isSimpleSingleSearch = isDefaultFilterAndSort && excludes.length === 0 && includes.length === 1;

      if (isSimpleSingleSearch) {
        let filesResults;
        let totalItems;
        const singleTerm = includes[0];
        const useFTS = singleTerm.length > 3;
        let ftsSuccess = false;
        if (useFTS) {
          try {
            const escapedTerm = singleTerm.replace(/"/g, '""');
            const ftsQuery = `"${escapedTerm}"*`;
            const countStmt = DB.prepare('SELECT COUNT(*) as total FROM files_fts WHERE name MATCH ?');
            const countResult = await countStmt.bind(ftsQuery).first();
            if (countResult) {
              totalItems = countResult.total;
              const searchStmt = DB.prepare(`
                SELECT files.key, files.name, files.size, files.uploaded, files.is_directory, files.parent_path, files.downloads 
                FROM files 
                JOIN files_fts ON files.rowid = files_fts.rowid 
                WHERE files_fts.name MATCH ? 
                ORDER BY files.is_directory DESC, files.name ASC 
                LIMIT ? OFFSET ?
              `);
              const { results } = await searchStmt.bind(ftsQuery, limit, offset).all();
              filesResults = results;
              ftsSuccess = true;
            }
          } catch (error) {
            console.warn('FTS5 search attempt failed, falling back to LIKE. Error:', error);
            ftsSuccess = false;
          }
        }
        if (!useFTS || !ftsSuccess) {
          const searchCondition = `%${escapeLikePattern(singleTerm)}%`;
          const countStmt = DB.prepare("SELECT COUNT(*) as total FROM files WHERE name LIKE ? ESCAPE '\\'");
          const { total } = await countStmt.bind(searchCondition).first();
          totalItems = total;
          const searchStmt = DB.prepare("SELECT key, name, size, uploaded, is_directory, parent_path, downloads FROM files WHERE name LIKE ? ESCAPE '\\' ORDER BY is_directory DESC, name ASC LIMIT ? OFFSET ?");
          const { results } = await searchStmt.bind(searchCondition, limit, offset).all();
          filesResults = results;
        }
        const totalPages = Math.ceil(totalItems / limit);
        const responseItems = filesResults.map(f => ({
          key: f.key,
          name: f.name,
          size: f.size,
          uploaded: f.uploaded,
          isDirectory: !!f.is_directory,
          parent_path: f.parent_path,
          downloads: f.downloads || 0,
          isSearchResult: true
        }));
        return new Response(JSON.stringify({
          success: true,
          files: responseItems,
          directories: [],
          isGlobalSearch: true,
          currentPage: page,
          totalPages: totalPages,
          totalItems: totalItems,
          limit: limit
        }), {
          status: 200,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }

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
          whereParts.push("name LIKE ? ESCAPE '\\'");
          binds.push(`%${escapeLikePattern(inc)}%`);
        }
        for (const exc of excludes) {
          whereParts.push("name NOT LIKE ? ESCAPE '\\'");
          binds.push(`%${escapeLikePattern(exc)}%`);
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
        limit: limit
      }), {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    } else if (isDefaultFilterAndSort) {
      console.log(`Listing files for prefix: "${prefix}", page: ${page}, limit: ${limit}`);
      // Note: SQLite ORDER BY name ASC uses binary text collation instead of JavaScript
      // localeCompare, matching the global search branch above and enabling the composite
      // index on files(parent_path, is_directory DESC, name ASC).
      const countStmt = DB.prepare(
        'SELECT COUNT(*) as total FROM files WHERE parent_path = ?'
      ).bind(prefix);
      const itemsStmt = DB.prepare(
        'SELECT key, name, size, uploaded, contentType, is_directory, downloads FROM files WHERE parent_path = ? ORDER BY is_directory DESC, name ASC LIMIT ? OFFSET ?'
      ).bind(prefix, limit, offset);
      const [countResult, itemsResult] = await DB.batch([countStmt, itemsStmt]);
      const totalItems = countResult.results?.[0]?.total ?? 0;
      const totalPages = Math.ceil(totalItems / limit);
      const pageRows = itemsResult.results || [];
      const responseDirectories = [];
      const responseFiles = [];
      for (const row of pageRows) {
        if (row.is_directory) {
          responseDirectories.push({
            key: row.key,
            name: row.name,
            isDirectory: true
          });
        } else {
          responseFiles.push({
            key: row.key,
            name: row.name,
            size: row.size,
            uploaded: row.uploaded,
            contentType: row.contentType,
            isDirectory: false,
            downloads: row.downloads || 0
          });
        }
      }
      return new Response(JSON.stringify({
        success: true,
        prefix: prefix,
        files: responseFiles,
        directories: responseDirectories,
        isGlobalSearch: false,
        currentPage: page,
        totalPages: totalPages,
        totalItems: totalItems,
        limit: limit
      }), {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    } else {
      console.log(`Listing filtered/sorted files for prefix: "${prefix}", filter: ${filter}, sort: ${sort}, page: ${page}, limit: ${limit}`);
      const itemsStmt = DB.prepare(
        'SELECT key, name, size, uploaded, contentType, is_directory, downloads FROM files WHERE parent_path = ?'
      );
      const { results: rowsFromDb } = await itemsStmt.bind(prefix).all();
      const combinedItems = (rowsFromDb || []).map(row => (row.is_directory ? {
        key: row.key,
        name: row.name,
        size: row.size || 0,
        uploaded: row.uploaded,
        isDirectory: true
      } : {
        key: row.key,
        name: row.name,
        size: row.size,
        uploaded: row.uploaded,
        contentType: row.contentType,
        isDirectory: false,
        downloads: row.downloads || 0
      })).filter(item => matchesFilter(item, filter));
      sortItems(combinedItems, sort);
      const totalItems = combinedItems.length;
      const totalPages = Math.max(1, Math.ceil(totalItems / limit));
      const paginatedCombinedItems = combinedItems.slice(offset, offset + limit);
      const responseDirectories = paginatedCombinedItems
        .filter(item => item.isDirectory)
        .map(({ key, name }) => ({ key, name, isDirectory: true }));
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
        limit: limit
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
export const R2_COPY_CONCURRENCY = 6;
export const R2_DELETE_CHUNK_SIZE = 1000;

async function runWithConcurrency(items, concurrency, workerFn) {
  if (!items || items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let nextIndex = 0;
  let firstError = null;

  const worker = async () => {
    while (firstError === null) {
      const currentIndex = nextIndex++;
      if (currentIndex >= items.length) {
        return;
      }
      try {
        await workerFn(items[currentIndex], currentIndex);
      } catch (error) {
        if (firstError === null) {
          firstError = error;
        }
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => worker()));
  if (firstError !== null) {
    throw firstError;
  }
}

async function copyR2Object(R2_BUCKET, sourceKey, destinationKey) {
  const sourceObject = await R2_BUCKET.get(sourceKey);
  if (sourceObject === null) {
    return false;
  }
  const putOptions = {};
  if (sourceObject.httpMetadata !== undefined) {
    putOptions.httpMetadata = sourceObject.httpMetadata;
  }
  if (sourceObject.customMetadata !== undefined) {
    putOptions.customMetadata = sourceObject.customMetadata;
  }
  await R2_BUCKET.put(destinationKey, sourceObject.body, putOptions);
  return true;
}

async function copyR2ObjectsInParallel(R2_BUCKET, r2ObjectsToCopy, concurrency = R2_COPY_CONCURRENCY) {
  await runWithConcurrency(r2ObjectsToCopy, concurrency, async ({ source, destination }) => {
    await copyR2Object(R2_BUCKET, source, destination);
  });
}

async function deleteR2KeysInChunks(R2_BUCKET, keys, chunkSize = R2_DELETE_CHUNK_SIZE) {
  if (!keys || keys.length === 0) return;
  for (let i = 0; i < keys.length; i += chunkSize) {
    const chunk = keys.slice(i, i + chunkSize);
    if (chunk.length > 0) {
      await R2_BUCKET.delete(chunk);
    }
  }
}

async function scheduleR2Delete(R2_BUCKET, keys, waitUntil) {
  if (!keys || keys.length === 0) return;
  const deletePromise = deleteR2KeysInChunks(R2_BUCKET, keys).catch((error) => {
    console.error('Error deleting old R2 keys in background:', error);
  });
  if (typeof waitUntil === 'function') {
    waitUntil(deletePromise);
  } else {
    await deletePromise;
  }
}

function replaceKeyPrefix(value, oldPrefix, newPrefix) {
  return value.startsWith(oldPrefix) ? `${newPrefix}${value.slice(oldPrefix.length)}` : value;
}

export async function onRequestPut({ request, env, waitUntil }) {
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
  if (!isValidKey(key) || !isValidNameSegment(newName)) {
    return new Response(JSON.stringify({ success: false, error: 'Invalid key or newName' }), {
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
    const isDirectory = Boolean(fileToRename.is_directory);
    const parentPath = fileToRename.parent_path;
    const newKey = `${parentPath}${newName}${isDirectory ? '/' : ''}`;
    if (newKey === key) {
      return new Response(JSON.stringify({ success: false, error: 'Source and destination are the same.' }), {
        status: 400,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    const destCheckStmt = DB.prepare('SELECT key FROM files WHERE key = ?');
    const destExists = await destCheckStmt.bind(newKey).first();
    if (destExists) {
      return new Response(JSON.stringify({ success: false, error: 'An item with the same name already exists.' }), {
        status: 409,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    if (isDirectory) {
      const escapedPrefix = `${escapeLikePattern(key)}%`;
      const listStmt = DB.prepare("SELECT * FROM files WHERE key LIKE ? ESCAPE '\\'");
      const { results: itemsToRename } = await listStmt.bind(escapedPrefix).all();
      const r2ObjectsToCopy = [];
      const dbUpdates = [];
      for (const item of itemsToRename) {
        if (!item.key.startsWith(key)) {
          continue;
        }
        const newSubKey = replaceKeyPrefix(item.key, key, newKey);
        if (!item.is_directory && item.key !== newSubKey) {
          r2ObjectsToCopy.push({ source: item.key, destination: newSubKey });
        }
        const newSubParentPath = replaceKeyPrefix(item.parent_path, key, newKey);
        const newSubName = newSubKey.endsWith('/') ? newSubKey.slice(0, -1).split('/').pop() : newSubKey.split('/').pop();
        dbUpdates.push(DB.prepare('UPDATE files SET key = ?, name = ?, parent_path = ? WHERE key = ?').bind(newSubKey, newSubName, newSubParentPath, item.key));
      }
      await copyR2ObjectsInParallel(R2_BUCKET, r2ObjectsToCopy);
      if (dbUpdates.length > 0) {
        await DB.batch(dbUpdates);
      }
      const keysToDelete = r2ObjectsToCopy
        .filter(o => o.source !== o.destination)
        .map(o => o.source);
      await scheduleR2Delete(R2_BUCKET, keysToDelete, waitUntil);
    } else {
      const copied = await copyR2Object(R2_BUCKET, key, newKey);
      if (!copied) {
        return new Response(JSON.stringify({ success: false, error: 'File not found in R2' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
      }
      const stmt = DB.prepare('UPDATE files SET key = ?, name = ? WHERE key = ?');
      await stmt.bind(newKey, newName, key).run();
      if (key !== newKey) {
        await scheduleR2Delete(R2_BUCKET, [key], waitUntil);
      }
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

async function moveDirectoryItem({ sourceKey, newBaseKey, destinationPath, DB, R2_BUCKET }) {
  const escapedPrefix = `${escapeLikePattern(sourceKey)}%`;
  const listStmt = DB.prepare("SELECT * FROM files WHERE key LIKE ? ESCAPE '\\'");
  const { results: itemsToMove } = await listStmt.bind(escapedPrefix).all();
  const dbUpdates = [];
  const r2ObjectsToCopy = [];
  for (const item of itemsToMove) {
    if (!item.key.startsWith(sourceKey)) {
      continue;
    }
    const newSubKey = replaceKeyPrefix(item.key, sourceKey, newBaseKey);
    if (!item.is_directory && item.key !== newSubKey) {
      r2ObjectsToCopy.push({ source: item.key, destination: newSubKey });
    }
    let newParentPath;
    if (item.key === sourceKey) {
      newParentPath = destinationPath;
    } else {
      newParentPath = replaceKeyPrefix(item.parent_path, sourceKey, newBaseKey);
    }
    dbUpdates.push(DB.prepare('UPDATE files SET key = ?, parent_path = ? WHERE key = ?').bind(newSubKey, newParentPath, item.key));
  }
  await copyR2ObjectsInParallel(R2_BUCKET, r2ObjectsToCopy);
  if (dbUpdates.length > 0) {
    await DB.batch(dbUpdates);
  }
  return r2ObjectsToCopy
    .filter(o => o.source !== o.destination)
    .map(o => o.source);
}

async function flushPendingSingleFileMoves({ pendingFiles, destinationPath, DB, R2_BUCKET, results, allKeysToDelete }) {
  if (pendingFiles.length === 0) return;
  const batch = pendingFiles.splice(0, pendingFiles.length);
  const copiedFiles = [];

  await runWithConcurrency(batch, R2_COPY_CONCURRENCY, async (entry) => {
    try {
      const copied = await copyR2Object(R2_BUCKET, entry.sourceKey, entry.newBaseKey);
      if (!copied) {
        results[entry.index] = {
          sourceKey: entry.sourceKey,
          success: false,
          status: 404,
          error: 'File not found in R2',
        };
        return;
      }
      copiedFiles.push(entry);
    } catch (error) {
      console.error(`Error copying file ${entry.sourceKey}:`, error);
      results[entry.index] = {
        sourceKey: entry.sourceKey,
        success: false,
        status: 500,
        error: 'Failed to move item.',
      };
    }
  });

  if (copiedFiles.length === 0) return;

  for (const entry of copiedFiles) {
    try {
      const stmt = DB.prepare('UPDATE files SET key = ?, parent_path = ? WHERE key = ?');
      await stmt.bind(entry.newBaseKey, destinationPath, entry.sourceKey).run();
      allKeysToDelete.push(entry.sourceKey);
      results[entry.index] = {
        sourceKey: entry.sourceKey,
        success: true,
        status: 200,
        newKey: entry.newBaseKey,
      };
    } catch (error) {
      console.error(`Error updating database for file ${entry.sourceKey}:`, error);
      results[entry.index] = {
        sourceKey: entry.sourceKey,
        success: false,
        status: 500,
        error: 'Failed to move item.',
      };
    }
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
  const { sourceKey, sourceKeys, destinationPath, adminPassword } = payload;
  const isBatchRequest = sourceKeys !== undefined;

  if (isBatchRequest) {
    if (
      !Array.isArray(sourceKeys) ||
      sourceKeys.length === 0 ||
      sourceKeys.some((k) => typeof k !== 'string' || k.length === 0) ||
      destinationPath === undefined ||
      !adminPassword
    ) {
      return new Response(JSON.stringify({ success: false, error: 'Missing sourceKeys, destinationPath, or admin password' }), {
        status: 400,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    if (!isValidDestinationPath(destinationPath) || sourceKeys.some((k) => !isValidKey(k))) {
      return new Response(JSON.stringify({ success: false, error: 'Invalid sourceKeys or destinationPath' }), {
        status: 400,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
  } else {
    if (!sourceKey || destinationPath === undefined || !adminPassword) {
      return new Response(JSON.stringify({ success: false, error: 'Missing sourceKey, destinationPath, or admin password' }), {
        status: 400,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    if (!isValidKey(sourceKey) || !isValidDestinationPath(destinationPath)) {
      return new Response(JSON.stringify({ success: false, error: 'Invalid sourceKey or destinationPath' }), {
        status: 400,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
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

  if (isBatchRequest) {
    try {
      const results = new Array(sourceKeys.length);
      const allKeysToDelete = [];
      const pendingFiles = [];
      const claimedDestinations = new Set();

      for (let i = 0; i < sourceKeys.length; i++) {
        const currentSourceKey = sourceKeys[i];
        try {
          const fileStmt = DB.prepare('SELECT * FROM files WHERE key = ?');
          const itemToMove = await fileStmt.bind(currentSourceKey).first();
          if (!itemToMove) {
            results[i] = {
              sourceKey: currentSourceKey,
              success: false,
              status: 404,
              error: 'Item not found in database',
            };
            continue;
          }
          const isDirectory = Boolean(itemToMove.is_directory);
          const itemName = itemToMove.name;
          if (isDirectory && destinationPath.startsWith(currentSourceKey)) {
            results[i] = {
              sourceKey: currentSourceKey,
              success: false,
              status: 400,
              error: 'Cannot move a directory into itself or its subdirectory.',
            };
            continue;
          }
          const newBaseKey = `${destinationPath}${itemName}${isDirectory ? '/' : ''}`;
          if (newBaseKey === currentSourceKey) {
            results[i] = {
              sourceKey: currentSourceKey,
              success: false,
              status: 400,
              error: 'Source and destination are the same.',
            };
            continue;
          }
          const destCheckStmt = DB.prepare('SELECT key FROM files WHERE key = ?');
          const destExists = await destCheckStmt.bind(newBaseKey).first();
          if (destExists || claimedDestinations.has(newBaseKey)) {
            results[i] = {
              sourceKey: currentSourceKey,
              success: false,
              status: 409,
              error: 'An item with the same name already exists in the destination.',
            };
            continue;
          }

          claimedDestinations.add(newBaseKey);

          if (isDirectory) {
            await flushPendingSingleFileMoves({
              pendingFiles,
              destinationPath,
              DB,
              R2_BUCKET,
              results,
              allKeysToDelete,
            });
            const keysToDelete = await moveDirectoryItem({
              sourceKey: currentSourceKey,
              newBaseKey,
              destinationPath,
              DB,
              R2_BUCKET,
            });
            allKeysToDelete.push(...keysToDelete);
            results[i] = {
              sourceKey: currentSourceKey,
              success: true,
              status: 200,
              newKey: newBaseKey,
            };
          } else {
            pendingFiles.push({
              index: i,
              sourceKey: currentSourceKey,
              newBaseKey,
            });
          }
        } catch (error) {
          console.error(`Error moving item ${currentSourceKey}:`, error);
          results[i] = {
            sourceKey: currentSourceKey,
            success: false,
            status: 500,
            error: 'Failed to move item.',
          };
        }
      }

      await flushPendingSingleFileMoves({
        pendingFiles,
        destinationPath,
        DB,
        R2_BUCKET,
        results,
        allKeysToDelete,
      });

      await scheduleR2Delete(R2_BUCKET, allKeysToDelete, waitUntil);

      const successCount = results.filter(r => r && r.success).length;
      const errorCount = results.length - successCount;
      return new Response(JSON.stringify({
        success: errorCount === 0,
        message: `Moved ${successCount} of ${results.length} item(s) to ${destinationPath}`,
        successCount,
        errorCount,
        results,
      }), {
        status: errorCount === 0 ? 200 : 207,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    } catch (error) {
      console.error(`Error moving batch items:`, error);
      return new Response(JSON.stringify({ success: false, error: 'Failed to move items.' }), {
        status: 500,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
  }

  try {
    const fileStmt = DB.prepare('SELECT * FROM files WHERE key = ?');
    const itemToMove = await fileStmt.bind(sourceKey).first();
    if (!itemToMove) {
      return new Response(JSON.stringify({ success: false, error: 'Item not found in database' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    const isDirectory = Boolean(itemToMove.is_directory);
    const itemName = itemToMove.name;
    if (isDirectory && destinationPath.startsWith(sourceKey)) {
      return new Response(JSON.stringify({ success: false, error: 'Cannot move a directory into itself or its subdirectory.' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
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
      const keysToDelete = await moveDirectoryItem({
        sourceKey,
        newBaseKey,
        destinationPath,
        DB,
        R2_BUCKET,
      });
      await scheduleR2Delete(R2_BUCKET, keysToDelete, waitUntil);
    } else {
      const copied = await copyR2Object(R2_BUCKET, sourceKey, newBaseKey);
      if (!copied) {
        return new Response(JSON.stringify({ success: false, error: 'File not found in R2' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
      }
      const stmt = DB.prepare('UPDATE files SET key = ?, parent_path = ? WHERE key = ?');
      await stmt.bind(newBaseKey, destinationPath, sourceKey).run();
      await scheduleR2Delete(R2_BUCKET, [sourceKey], waitUntil);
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