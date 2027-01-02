import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {
  onRequestPut,
  onRequestPost,
  R2_COPY_CONCURRENCY,
  R2_DELETE_CHUNK_SIZE,
} from '../functions/api/files.js';

const AUTH_PASSWORD = 'test-auth-password';
const ADMIN_PASSWORD = 'test-admin-password';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createMockD1(initialRows = []) {
  const rows = new Map();
  for (const row of initialRows) {
    rows.set(row.key, { ...row });
  }
  const batchCalls = [];

  const executeQuery = (sql, params) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();

    if (normalized === 'SELECT * FROM files WHERE key = ?') {
      const row = rows.get(params[0]);
      return { first: row ? { ...row } : null, results: row ? [{ ...row }] : [] };
    }

    if (normalized === 'SELECT key FROM files WHERE key = ?') {
      const row = rows.get(params[0]);
      return { first: row ? { key: row.key } : null, results: row ? [{ key: row.key }] : [] };
    }

    if (
      normalized === 'SELECT * FROM files WHERE key LIKE ?' ||
      normalized === "SELECT * FROM files WHERE key LIKE ? ESCAPE '\\'"
    ) {
      const pattern = params[0];
      const rawPrefix = pattern.endsWith('%') ? pattern.slice(0, -1) : pattern;
      const prefix = normalized.includes("ESCAPE '\\'")
        ? rawPrefix.replace(/\\([%_\\])/g, '$1')
        : rawPrefix;
      const matched = [];
      for (const row of rows.values()) {
        if (row.key.startsWith(prefix)) {
          matched.push({ ...row });
        }
      }
      return { first: matched[0] || null, results: matched };
    }

    if (normalized === 'UPDATE files SET key = ?, name = ?, parent_path = ? WHERE key = ?') {
      const [newKey, newName, newParentPath, oldKey] = params;
      const existing = rows.get(oldKey);
      if (existing) {
        rows.delete(oldKey);
        rows.set(newKey, {
          ...existing,
          key: newKey,
          name: newName,
          parent_path: newParentPath,
        });
      }
      return { success: true };
    }

    if (normalized === 'UPDATE files SET key = ?, name = ? WHERE key = ?') {
      const [newKey, newName, oldKey] = params;
      const existing = rows.get(oldKey);
      if (existing) {
        rows.delete(oldKey);
        rows.set(newKey, {
          ...existing,
          key: newKey,
          name: newName,
        });
      }
      return { success: true };
    }

    if (normalized === 'UPDATE files SET key = ?, parent_path = ? WHERE key = ?') {
      const [newKey, newParentPath, oldKey] = params;
      const existing = rows.get(oldKey);
      if (existing) {
        rows.delete(oldKey);
        rows.set(newKey, {
          ...existing,
          key: newKey,
          parent_path: newParentPath,
        });
      }
      return { success: true };
    }

    throw new Error(`Unsupported SQL in mock D1: ${normalized}`);
  };

  return {
    rows,
    batchCalls,
    prepare(sql) {
      return {
        sql,
        params: [],
        bind(...params) {
          this.params = params;
          return this;
        },
        async first() {
          return executeQuery(this.sql, this.params).first;
        },
        async all() {
          return { results: executeQuery(this.sql, this.params).results };
        },
        async run() {
          return executeQuery(this.sql, this.params);
        },
      };
    },
    async batch(statements) {
      batchCalls.push(statements.length);
      const outputs = [];
      for (const stmt of statements) {
        outputs.push(await stmt.run());
      }
      return outputs;
    },
  };
}

async function readMockBodyBytes(body) {
  if (body === null || body === undefined) {
    return new Uint8Array(0);
  }
  if (body instanceof Uint8Array) {
    return new Uint8Array(body);
  }
  if (body instanceof ArrayBuffer) {
    return new Uint8Array(body);
  }
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }
  if (typeof body === 'string') {
    return new TextEncoder().encode(body);
  }
  if (typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks = [];
    let totalLength = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      chunks.push(chunk);
      totalLength += chunk.byteLength;
    }
    const merged = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }
  throw new Error(`Unsupported mock R2 put body type: ${typeof body}`);
}

function createMockR2(initialObjects = {}, options = {}) {
  const {
    headDelayMs = 0,
    getDelayMs = 0,
    putDelayMs = 0,
    deleteDelayMs = 0,
    failOnPutKey = null,
    failOnHeadKey = null,
    failOnGetKey = null,
    deleteGate = null,
  } = options;

  const objects = new Map();
  for (const [key, value] of Object.entries(initialObjects)) {
    const rawBody = value.body !== undefined ? value.body : `content:${key}`;
    const bodyBytes =
      rawBody instanceof Uint8Array
        ? new Uint8Array(rawBody)
        : new TextEncoder().encode(String(rawBody));
    objects.set(key, {
      bodyBytes,
      httpMetadata: value.httpMetadata || { contentType: 'application/octet-stream' },
      customMetadata: value.customMetadata,
    });
  }

  const headCalls = [];
  const getCalls = [];
  const putCalls = [];
  const deleteCalls = [];
  let inFlightCopyOps = 0;
  let maxConcurrentCopyOps = 0;

  return {
    objects,
    headCalls,
    getCalls,
    putCalls,
    deleteCalls,
    get maxConcurrentCopyOps() {
      return maxConcurrentCopyOps;
    },
    async head(key) {
      headCalls.push(key);
      inFlightCopyOps++;
      if (inFlightCopyOps > maxConcurrentCopyOps) {
        maxConcurrentCopyOps = inFlightCopyOps;
      }
      try {
        if (headDelayMs > 0) await sleep(headDelayMs);
        if (failOnHeadKey && key === failOnHeadKey) {
          throw new Error(`Simulated R2 head failure for ${key}`);
        }
        const entry = objects.get(key);
        if (!entry) return null;
        return {
          key,
          size: entry.bodyBytes.byteLength,
          httpMetadata: entry.httpMetadata,
          customMetadata: entry.customMetadata,
        };
      } finally {
        inFlightCopyOps--;
      }
    },
    async get(key) {
      getCalls.push(key);
      inFlightCopyOps++;
      if (inFlightCopyOps > maxConcurrentCopyOps) {
        maxConcurrentCopyOps = inFlightCopyOps;
      }
      try {
        if (getDelayMs > 0) await sleep(getDelayMs);
        if (failOnGetKey && key === failOnGetKey) {
          throw new Error(`Simulated R2 get failure for ${key}`);
        }
        const entry = objects.get(key);
        if (!entry) return null;
        const snapshot = new Uint8Array(entry.bodyBytes);
        return {
          key,
          size: snapshot.byteLength,
          httpMetadata: entry.httpMetadata,
          customMetadata: entry.customMetadata,
          body: new ReadableStream({
            start(controller) {
              if (snapshot.byteLength > 0) {
                controller.enqueue(snapshot);
              }
              controller.close();
            },
          }),
        };
      } finally {
        inFlightCopyOps--;
      }
    },
    async put(key, body, opts = {}) {
      putCalls.push({ key, opts });
      inFlightCopyOps++;
      if (inFlightCopyOps > maxConcurrentCopyOps) {
        maxConcurrentCopyOps = inFlightCopyOps;
      }
      try {
        if (putDelayMs > 0) await sleep(putDelayMs);
        if (failOnPutKey && key === failOnPutKey) {
          throw new Error(`Simulated R2 put failure for ${key}`);
        }
        // Cloudflare Workers R2Bucket.put does NOT support opts.copySource; null writes 0 bytes.
        const bodyBytes = await readMockBodyBytes(body);
        objects.set(key, {
          bodyBytes,
          httpMetadata: opts.httpMetadata,
          customMetadata: opts.customMetadata,
        });
      } finally {
        inFlightCopyOps--;
      }
    },
    async delete(keys) {
      const normalized = Array.isArray(keys) ? [...keys] : [keys];
      deleteCalls.push(normalized);
      if (deleteGate) {
        await deleteGate;
      }
      if (deleteDelayMs > 0) await sleep(deleteDelayMs);
      for (const k of normalized) {
        objects.delete(k);
      }
    },
  };
}

function buildFolderFixture({ rootName = 'docs', fileCount = 100, subdirCount = 10 }) {
  const rootKey = `${rootName}/`;
  const rows = [
    {
      key: rootKey,
      name: rootName,
      parent_path: '',
      is_directory: 1,
      contentType: 'inode/directory',
    },
  ];
  const r2Objects = {};

  for (let d = 0; d < subdirCount; d++) {
    const subName = `sub-${d}`;
    const subKey = `${rootKey}${subName}/`;
    rows.push({
      key: subKey,
      name: subName,
      parent_path: rootKey,
      is_directory: 1,
      contentType: 'inode/directory',
    });
  }

  for (let f = 0; f < fileCount; f++) {
    const subIndex = f % subdirCount;
    const parentPath = `${rootKey}sub-${subIndex}/`;
    const fileName = `file-${String(f).padStart(4, '0')}.txt`;
    const fileKey = `${parentPath}${fileName}`;
    rows.push({
      key: fileKey,
      name: fileName,
      parent_path: parentPath,
      is_directory: 0,
      contentType: 'text/plain',
    });
    r2Objects[fileKey] = {
      httpMetadata: {
        contentType: 'text/plain',
        cacheControl: `public, max-age=${300 + f}`,
      },
    };
  }

  return { rootKey, rows, r2Objects };
}

function makeJsonRequest(method, body) {
  return new Request('https://example.com/api/files', {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${AUTH_PASSWORD}`,
    },
    body: JSON.stringify(body),
  });
}

function createWaitUntilTracker() {
  const promises = [];
  const waitUntil = (p) => {
    promises.push(Promise.resolve(p));
  };
  return {
    waitUntil,
    promises,
    async flush() {
      await Promise.all(promises);
    },
  };
}

test('PUT /api/files directory rename skips directory probes, copies in parallel preserving httpMetadata, and schedules waitUntil delete without blocking HTTP 200', async () => {
  const { rootKey, rows, r2Objects } = buildFolderFixture({
    rootName: 'projects',
    fileCount: 18,
    subdirCount: 4,
  });

  let releaseDelete;
  const deleteGate = new Promise((resolve) => {
    releaseDelete = resolve;
  });

  const db = createMockD1(rows);
  const r2 = createMockR2(r2Objects, {
    getDelayMs: 5,
    putDelayMs: 5,
    deleteGate,
  });
  const env = {
    AUTH_PASSWORD,
    ADMIN_PASSWORD,
    DB: db,
    R2_bucket: r2,
  };
  const tracker = createWaitUntilTracker();

  const response = await onRequestPut({
    request: makeJsonRequest('PUT', {
      key: rootKey,
      newName: 'archive',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    waitUntil: tracker.waitUntil,
  });

  // HTTP 200 returned while deleteGate is still blocked!
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.success, true);

  // Zero directory rows probed or put in R2
  assert.equal(r2.getCalls.length, 18);
  assert.equal(r2.headCalls.length, 0);
  assert.equal(r2.putCalls.length, 18);
  assert.equal(r2.getCalls.some((k) => k.endsWith('/')), false);
  assert.equal(r2.putCalls.some((c) => c.key.endsWith('/')), false);

  // Bounded parallelism verified
  assert.ok(r2.maxConcurrentCopyOps > 1, `Expected concurrent copies, got max ${r2.maxConcurrentCopyOps}`);
  assert.ok(
    r2.maxConcurrentCopyOps <= R2_COPY_CONCURRENCY,
    `Expected concurrency <= ${R2_COPY_CONCURRENCY}, got ${r2.maxConcurrentCopyOps}`
  );

  // httpMetadata and actual object bytes preserved on copied objects
  for (const putCall of r2.putCalls) {
    assert.ok(putCall.key.startsWith('archive/'));
    assert.equal(putCall.opts.httpMetadata.contentType, 'text/plain');
    assert.match(putCall.opts.httpMetadata.cacheControl, /^public, max-age=\d+$/);
    assert.equal(putCall.opts.copySource, undefined);
  }
  assert.equal(
    new TextDecoder().decode(r2.objects.get('archive/sub-0/file-0000.txt').bodyBytes),
    'content:projects/sub-0/file-0000.txt'
  );

  // D1 updated for both directories and files
  assert.equal(db.rows.has('archive/'), true);
  assert.equal(db.rows.has('archive/sub-0/'), true);
  assert.equal(db.rows.has('archive/sub-0/file-0000.txt'), true);
  assert.equal(db.rows.has('projects/'), false);

  // Cleanup was scheduled via waitUntil and old keys still exist until deleteGate resolves
  assert.equal(tracker.promises.length, 1);
  assert.equal(r2.objects.has('projects/sub-0/file-0000.txt'), true);

  releaseDelete();
  await tracker.flush();

  assert.equal(r2.objects.has('projects/sub-0/file-0000.txt'), false);
  assert.equal(r2.objects.has('archive/sub-0/file-0000.txt'), true);
});

test('POST /api/files directory move skips directory probes, runs bounded parallel copies, and chunks deletes at 1,000 keys', async () => {
  const { rootKey, rows, r2Objects } = buildFolderFixture({
    rootName: 'bulk',
    fileCount: 2150,
    subdirCount: 5,
  });

  const db = createMockD1(rows);
  const r2 = createMockR2(r2Objects);
  const env = {
    AUTH_PASSWORD,
    ADMIN_PASSWORD,
    DB: db,
    R2_bucket: r2,
  };
  const tracker = createWaitUntilTracker();

  const response = await onRequestPost({
    request: makeJsonRequest('POST', {
      sourceKey: rootKey,
      destinationPath: 'dest/',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    waitUntil: tracker.waitUntil,
  });

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.success, true);

  // Zero directory probes
  assert.equal(r2.getCalls.length, 2150);
  assert.equal(r2.headCalls.length, 0);
  assert.equal(r2.getCalls.some((k) => k.endsWith('/')), false);

  await tracker.flush();

  // Deletes chunked to <= 1,000 keys per call: [1000, 1000, 150]
  assert.deepEqual(
    r2.deleteCalls.map((chunk) => chunk.length),
    [R2_DELETE_CHUNK_SIZE, R2_DELETE_CHUNK_SIZE, 150]
  );
  assert.equal(db.rows.has('dest/bulk/'), true);
  assert.equal(db.rows.get('dest/bulk/').parent_path, 'dest/');
  assert.equal(db.rows.has('dest/bulk/sub-0/file-0000.txt'), true);
});

test('Directory rename and move abort D1 updates and skip deleting source objects if any R2 copy fails', async () => {
  const fixture = buildFolderFixture({ rootName: 'safe', fileCount: 12, subdirCount: 2 });

  // Test PUT failure safety
  {
    const db = createMockD1(fixture.rows);
    const r2 = createMockR2(fixture.r2Objects, {
      getDelayMs: 2,
      putDelayMs: 2,
      failOnPutKey: 'safe-renamed/sub-1/file-0005.txt',
    });
    const tracker = createWaitUntilTracker();

    const res = await onRequestPut({
      request: makeJsonRequest('PUT', {
        key: 'safe/',
        newName: 'safe-renamed',
        adminPassword: ADMIN_PASSWORD,
      }),
      env: { AUTH_PASSWORD, ADMIN_PASSWORD, DB: db, R2_bucket: r2 },
      waitUntil: tracker.waitUntil,
    });

    assert.equal(res.status, 500);
    assert.equal(db.batchCalls.length, 0);
    assert.equal(r2.deleteCalls.length, 0);
    assert.equal(db.rows.has('safe/sub-1/file-0005.txt'), true);
    assert.equal(r2.objects.has('safe/sub-1/file-0005.txt'), true);
  }

  // Test POST failure safety
  {
    const db = createMockD1(fixture.rows);
    const r2 = createMockR2(fixture.r2Objects, {
      getDelayMs: 2,
      putDelayMs: 2,
      failOnGetKey: 'safe/sub-0/file-0004.txt',
    });
    const tracker = createWaitUntilTracker();

    const res = await onRequestPost({
      request: makeJsonRequest('POST', {
        sourceKey: 'safe/',
        destinationPath: 'target/',
        adminPassword: ADMIN_PASSWORD,
      }),
      env: { AUTH_PASSWORD, ADMIN_PASSWORD, DB: db, R2_bucket: r2 },
      waitUntil: tracker.waitUntil,
    });

    assert.equal(res.status, 500);
    assert.equal(db.batchCalls.length, 0);
    assert.equal(r2.deleteCalls.length, 0);
    assert.equal(db.rows.has('safe/sub-0/file-0004.txt'), true);
    assert.equal(r2.objects.has('safe/sub-0/file-0004.txt'), true);
  }
});

test('POST /api/files preserves exact single-item validation, 409 conflicts, and response format', async () => {
  const db = createMockD1([
    { key: 'a.txt', name: 'a.txt', parent_path: '', is_directory: 0 },
    { key: 'dest/a.txt', name: 'a.txt', parent_path: 'dest/', is_directory: 0 },
    { key: 'b.txt', name: 'b.txt', parent_path: '', is_directory: 0 },
  ]);
  const r2 = createMockR2({
    'a.txt': { httpMetadata: { contentType: 'text/plain' } },
    'dest/a.txt': { httpMetadata: { contentType: 'text/plain' } },
    'b.txt': { httpMetadata: { contentType: 'text/plain' } },
  });
  const env = { AUTH_PASSWORD, ADMIN_PASSWORD, DB: db, R2_bucket: r2 };
  const tracker = createWaitUntilTracker();

  // 409 conflict
  const conflictRes = await onRequestPost({
    request: makeJsonRequest('POST', {
      sourceKey: 'a.txt',
      destinationPath: 'dest/',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    waitUntil: tracker.waitUntil,
  });
  assert.equal(conflictRes.status, 409);
  const conflictBody = await conflictRes.json();
  assert.equal(conflictBody.success, false);

  // 400 same source and destination
  const sameRes = await onRequestPost({
    request: makeJsonRequest('POST', {
      sourceKey: 'b.txt',
      destinationPath: '',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    waitUntil: tracker.waitUntil,
  });
  assert.equal(sameRes.status, 400);

  // 404 missing in DB
  const missingRes = await onRequestPost({
    request: makeJsonRequest('POST', {
      sourceKey: 'missing.txt',
      destinationPath: 'dest/',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    waitUntil: tracker.waitUntil,
  });
  assert.equal(missingRes.status, 404);

  // 200 single-file move
  const okRes = await onRequestPost({
    request: makeJsonRequest('POST', {
      sourceKey: 'b.txt',
      destinationPath: 'dest/',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    waitUntil: tracker.waitUntil,
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.deepEqual(okBody, {
    success: true,
    message: 'Item successfully moved to dest/',
  });

  await tracker.flush();
  assert.equal(db.rows.has('dest/b.txt'), true);
  assert.equal(r2.objects.has('dest/b.txt'), true);
  assert.equal(r2.objects.has('b.txt'), false);
});

test('POST /api/files batch move (sourceKeys) handles mixed files/folders and partial failures in one request', async () => {
  const db = createMockD1([
    { key: 'file1.txt', name: 'file1.txt', parent_path: '', is_directory: 0 },
    { key: 'file2.txt', name: 'file2.txt', parent_path: '', is_directory: 0 },
    { key: 'conflict.txt', name: 'conflict.txt', parent_path: '', is_directory: 0 },
    { key: 'dest/conflict.txt', name: 'conflict.txt', parent_path: 'dest/', is_directory: 0 },
    { key: 'other/file1.txt', name: 'file1.txt', parent_path: 'other/', is_directory: 0 },
    { key: 'folder/', name: 'folder', parent_path: '', is_directory: 1 },
    { key: 'folder/nested.txt', name: 'nested.txt', parent_path: 'folder/', is_directory: 0 },
  ]);
  const r2 = createMockR2(
    {
      'file1.txt': { httpMetadata: { contentType: 'text/plain' } },
      'file2.txt': { httpMetadata: { contentType: 'text/plain' } },
      'conflict.txt': { httpMetadata: { contentType: 'text/plain' } },
      'dest/conflict.txt': { httpMetadata: { contentType: 'text/plain' } },
      'other/file1.txt': { httpMetadata: { contentType: 'text/plain' } },
      'folder/nested.txt': { httpMetadata: { contentType: 'text/plain' } },
    },
    { getDelayMs: 3, putDelayMs: 3 }
  );
  const env = { AUTH_PASSWORD, ADMIN_PASSWORD, DB: db, R2_bucket: r2 };
  const tracker = createWaitUntilTracker();

  const res = await onRequestPost({
    request: makeJsonRequest('POST', {
      sourceKeys: [
        'file1.txt',
        'file2.txt',
        'conflict.txt',
        'other/file1.txt', // collides with file1.txt in the same batch
        'missing.txt',
        'folder/',
      ],
      destinationPath: 'dest/',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    waitUntil: tracker.waitUntil,
  });

  assert.equal(res.status, 207);
  const body = await res.json();
  assert.equal(body.success, false);
  assert.equal(body.successCount, 3);
  assert.equal(body.errorCount, 3);
  assert.equal(body.results.length, 6);

  assert.equal(body.results[0].success, true);
  assert.equal(body.results[1].success, true);
  assert.equal(body.results[2].success, false);
  assert.equal(body.results[2].status, 409);
  assert.equal(body.results[3].success, false);
  assert.equal(body.results[3].status, 409);
  assert.equal(body.results[4].success, false);
  assert.equal(body.results[4].status, 404);
  assert.equal(body.results[5].success, true);

  // Directory row was not probed in R2
  assert.equal(r2.getCalls.includes('folder/'), false);
  assert.equal(r2.headCalls.length, 0);

  await tracker.flush();

  assert.equal(db.rows.has('dest/file1.txt'), true);
  assert.equal(db.rows.has('dest/file2.txt'), true);
  assert.equal(db.rows.has('dest/folder/'), true);
  assert.equal(db.rows.has('dest/folder/nested.txt'), true);
  assert.equal(
    new TextDecoder().decode(r2.objects.get('dest/file1.txt').bodyBytes),
    'content:file1.txt'
  );
  assert.equal(
    new TextDecoder().decode(r2.objects.get('dest/folder/nested.txt').bodyBytes),
    'content:folder/nested.txt'
  );
  assert.equal(r2.objects.has('file1.txt'), false);
  assert.equal(r2.objects.has('folder/nested.txt'), false);
  // Conflicting sources remain untouched
  assert.equal(r2.objects.has('conflict.txt'), true);
  assert.equal(r2.objects.has('other/file1.txt'), true);
});

test('Frontend handleBatchMove sends a single POST /api/files batch request and handles full and partial outcomes', async () => {
  const scriptSource = await fs.readFile(new URL('../script.js', import.meta.url), 'utf8');
  const startIdx = scriptSource.indexOf('async function handleBatchMove()');
  const endIdx = scriptSource.indexOf('function renderFileList(');
  assert.ok(startIdx !== -1 && endIdx > startIdx, 'Could not locate handleBatchMove in script.js');
  const handleBatchMoveSource = scriptSource.slice(startIdx, endIdx);

  const runBatchMoveScenario = async (fetchResponse) => {
    const fetchCalls = [];
    const notifications = [];
    let toggledSelection = false;
    let refreshedArgs = null;

    const sandbox = {
      FILES_API_URL: '/api/files',
      selectedItems: new Set(['dir/a.txt', 'dir/sub/', 'dir/conflict.txt']),
      selectedDirectoryKeys: new Set(['dir/sub/']),
      directoryCache: { 'dir/': { files: [] }, 'dest/': { files: [] } },
      currentPrefix: 'dir/',
      isSelectionMode: true,
      showDirectoryPicker: async () => 'dest/',
      getAuthPassword: () => AUTH_PASSWORD,
      getAdminPassword: () => ADMIN_PASSWORD,
      showNotification: (msg, type) => notifications.push({ msg, type }),
      fetchAndDisplayFiles: async (...args) => {
        refreshedArgs = args;
      },
      toggleSelectionMode: () => {
        toggledSelection = true;
      },
      fetch: async (url, init) => {
        fetchCalls.push({ url, init, body: JSON.parse(init.body) });
        return fetchResponse;
      },
      console,
    };

    vm.runInNewContext(`${handleBatchMoveSource}\nthis.__handleBatchMove = handleBatchMove;`, sandbox);
    await sandbox.__handleBatchMove();
    // Wait a microtask for fetchAndDisplayFiles().then(...)
    await Promise.resolve();

    return { sandbox, fetchCalls, notifications, toggledSelection, refreshedArgs };
  };

  // Partial failure scenario
  const partial = await runBatchMoveScenario({
    ok: true,
    status: 207,
    json: async () => ({
      success: false,
      successCount: 2,
      errorCount: 1,
      results: [
        { sourceKey: 'dir/a.txt', success: true, status: 200 },
        { sourceKey: 'dir/sub/', success: true, status: 200 },
        {
          sourceKey: 'dir/conflict.txt',
          success: false,
          status: 409,
          error: 'An item with the same name already exists in the destination.',
        },
      ],
    }),
  });

  assert.equal(partial.fetchCalls.length, 1);
  assert.equal(partial.fetchCalls[0].init.method, 'POST');
  assert.deepEqual(partial.fetchCalls[0].body.sourceKeys, ['dir/a.txt', 'dir/sub/', 'dir/conflict.txt']);
  assert.equal(partial.fetchCalls[0].body.destinationPath, 'dest/');
  assert.equal(partial.notifications.length, 1);
  assert.equal(partial.notifications[0].type, 'error');
  assert.match(partial.notifications[0].msg, /2个成功, 1个失败/);
  assert.match(partial.notifications[0].msg, /conflict\.txt/);
  assert.equal(partial.sandbox.directoryCache['dir/'], undefined);
  assert.equal(partial.sandbox.directoryCache['dest/'], undefined);
  assert.equal(partial.sandbox.selectedItems.size, 0);
  assert.equal(partial.sandbox.selectedDirectoryKeys.size, 0);
  assert.deepEqual(partial.refreshedArgs, ['dir/', '', 1]);
  assert.equal(partial.toggledSelection, true);

  // Full success scenario
  const full = await runBatchMoveScenario({
    ok: true,
    status: 200,
    json: async () => ({
      success: true,
      successCount: 3,
      errorCount: 0,
      results: [
        { sourceKey: 'dir/a.txt', success: true, status: 200 },
        { sourceKey: 'dir/sub/', success: true, status: 200 },
        { sourceKey: 'dir/conflict.txt', success: true, status: 200 },
      ],
    }),
  });

  assert.equal(full.fetchCalls.length, 1);
  assert.equal(full.notifications.length, 1);
  assert.equal(full.notifications[0].type, 'success');
  assert.match(full.notifications[0].msg, /成功移动了 3 个项目/);
});

test('Benchmark & regression: 100-file, 10-subdir folder achieves >= 4x speedup and zero directory probes', async () => {
  const fixture = buildFolderFixture({ rootName: 'bench', fileCount: 100, subdirCount: 10 });
  const r2LatencyMs = 4;

  // Baseline: serial loop including directory rows + blocking delete
  const runBaselineSerial = async () => {
    const r2 = createMockR2(fixture.r2Objects, {
      getDelayMs: r2LatencyMs,
      putDelayMs: r2LatencyMs,
      deleteDelayMs: r2LatencyMs,
    });
    const start = performance.now();
    const keysToDelete = [];
    for (const item of fixture.rows) {
      const dest = item.key.replace('bench/', 'bench-renamed/');
      keysToDelete.push(item.key);
      const obj = await r2.get(item.key);
      if (obj) {
        await r2.put(dest, obj.body, { httpMetadata: obj.httpMetadata });
      }
    }
    await r2.delete(keysToDelete);
    const elapsedMs = performance.now() - start;
    return { elapsedMs, getCount: r2.getCalls.length, putCount: r2.putCalls.length };
  };

  // Optimized PUT (rename)
  const runOptimizedPut = async () => {
    const db = createMockD1(fixture.rows);
    const r2 = createMockR2(fixture.r2Objects, {
      getDelayMs: r2LatencyMs,
      putDelayMs: r2LatencyMs,
      deleteDelayMs: r2LatencyMs,
    });
    const tracker = createWaitUntilTracker();
    const start = performance.now();
    const res = await onRequestPut({
      request: makeJsonRequest('PUT', {
        key: 'bench/',
        newName: 'bench-renamed',
        adminPassword: ADMIN_PASSWORD,
      }),
      env: { AUTH_PASSWORD, ADMIN_PASSWORD, DB: db, R2_bucket: r2 },
      waitUntil: tracker.waitUntil,
    });
    const elapsedMs = performance.now() - start;
    assert.equal(res.status, 200);
    await tracker.flush();
    return {
      elapsedMs,
      getCount: r2.getCalls.length,
      putCount: r2.putCalls.length,
      maxConcurrency: r2.maxConcurrentCopyOps,
      dirProbes: r2.getCalls.filter((k) => k.endsWith('/')).length,
    };
  };

  // Optimized POST (move)
  const runOptimizedPost = async () => {
    const db = createMockD1(fixture.rows);
    const r2 = createMockR2(fixture.r2Objects, {
      getDelayMs: r2LatencyMs,
      putDelayMs: r2LatencyMs,
      deleteDelayMs: r2LatencyMs,
    });
    const tracker = createWaitUntilTracker();
    const start = performance.now();
    const res = await onRequestPost({
      request: makeJsonRequest('POST', {
        sourceKey: 'bench/',
        destinationPath: 'moved/',
        adminPassword: ADMIN_PASSWORD,
      }),
      env: { AUTH_PASSWORD, ADMIN_PASSWORD, DB: db, R2_bucket: r2 },
      waitUntil: tracker.waitUntil,
    });
    const elapsedMs = performance.now() - start;
    assert.equal(res.status, 200);
    await tracker.flush();
    return {
      elapsedMs,
      getCount: r2.getCalls.length,
      putCount: r2.putCalls.length,
      maxConcurrency: r2.maxConcurrentCopyOps,
      dirProbes: r2.getCalls.filter((k) => k.endsWith('/')).length,
    };
  };

  const baseline = await runBaselineSerial();
  const putResult = await runOptimizedPut();
  const postResult = await runOptimizedPost();

  const putSpeedup = baseline.elapsedMs / putResult.elapsedMs;
  const postSpeedup = baseline.elapsedMs / postResult.elapsedMs;

  console.log(
    `[Benchmark 100 files + 10 subdirs] Baseline: ${baseline.elapsedMs.toFixed(1)}ms (${baseline.getCount} gets), ` +
      `PUT: ${putResult.elapsedMs.toFixed(1)}ms (${putResult.getCount} gets, ${putSpeedup.toFixed(2)}x speedup, maxConcurrency=${putResult.maxConcurrency}), ` +
      `POST: ${postResult.elapsedMs.toFixed(1)}ms (${postResult.getCount} gets, ${postSpeedup.toFixed(2)}x speedup, maxConcurrency=${postResult.maxConcurrency})`
  );

  // Regression assertions
  assert.equal(baseline.getCount, 111); // 100 files + 1 root dir + 10 subdirs
  assert.equal(putResult.getCount, 100);
  assert.equal(postResult.getCount, 100);
  assert.equal(putResult.dirProbes, 0);
  assert.equal(postResult.dirProbes, 0);
  assert.ok(putResult.maxConcurrency > 1 && putResult.maxConcurrency <= R2_COPY_CONCURRENCY);
  assert.ok(postResult.maxConcurrency > 1 && postResult.maxConcurrency <= R2_COPY_CONCURRENCY);
  assert.ok(putSpeedup >= 4, `Expected PUT speedup >= 4x, got ${putSpeedup.toFixed(2)}x`);
  assert.ok(postSpeedup >= 4, `Expected POST speedup >= 4x, got ${postSpeedup.toFixed(2)}x`);
});

test('PUT /api/files single-file rename preserves binary image bytes and metadata, and rejects 409 conflicts safely', async () => {
  const imageBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const existingBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const db = createMockD1([
    {
      key: '学长群相册/回忆录/未命名.jpg',
      name: '未命名.jpg',
      parent_path: '学长群相册/回忆录/',
      is_directory: 0,
      size: imageBytes.byteLength,
    },
    {
      key: '学长群相册/回忆录/已存在.png',
      name: '已存在.png',
      parent_path: '学长群相册/回忆录/',
      is_directory: 0,
      size: existingBytes.byteLength,
    },
  ]);
  const r2 = createMockR2({
    '学长群相册/回忆录/未命名.jpg': {
      body: imageBytes,
      httpMetadata: { contentType: 'image/jpeg' },
      customMetadata: { source: 'album' },
    },
    '学长群相册/回忆录/已存在.png': {
      body: existingBytes,
      httpMetadata: { contentType: 'image/png' },
    },
  });
  const env = { AUTH_PASSWORD, ADMIN_PASSWORD, DB: db, R2_bucket: r2 };
  const tracker = createWaitUntilTracker();

  // Conflict rename must fail with 409 without touching existing destination bytes
  const conflictRes = await onRequestPut({
    request: makeJsonRequest('PUT', {
      key: '学长群相册/回忆录/未命名.jpg',
      newName: '已存在.png',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    waitUntil: tracker.waitUntil,
  });
  assert.equal(conflictRes.status, 409);
  assert.deepEqual(r2.objects.get('学长群相册/回忆录/已存在.png').bodyBytes, existingBytes);
  assert.deepEqual(r2.objects.get('学长群相册/回忆录/未命名.jpg').bodyBytes, imageBytes);

  // Valid rename must preserve exact binary bytes, httpMetadata, and customMetadata
  const okRes = await onRequestPut({
    request: makeJsonRequest('PUT', {
      key: '学长群相册/回忆录/未命名.jpg',
      newName: '毕业合照.jpg',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    waitUntil: tracker.waitUntil,
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.success, true);

  await tracker.flush();

  assert.equal(r2.objects.has('学长群相册/回忆录/未命名.jpg'), false);
  const renamedObj = r2.objects.get('学长群相册/回忆录/毕业合照.jpg');
  assert.ok(renamedObj, 'Renamed R2 object must exist');
  assert.deepEqual(renamedObj.bodyBytes, imageBytes);
  assert.deepEqual(renamedObj.httpMetadata, { contentType: 'image/jpeg' });
  assert.deepEqual(renamedObj.customMetadata, { source: 'album' });
  assert.equal(db.rows.has('学长群相册/回忆录/毕业合照.jpg'), true);
  assert.equal(db.rows.has('学长群相册/回忆录/未命名.jpg'), false);
});
