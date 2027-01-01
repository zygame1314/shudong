import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker.js';
import { validateUploadKey } from '../functions/api/upload.js';

const AUTH_PASSWORD = 'user-pass';
const ADMIN_PASSWORD = 'admin-secret-pass';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createD1FromSqlite(sqliteDb) {
  const normalizeParam = (value) => (typeof value === 'boolean' ? (value ? 1 : 0) : value);

  function makePrepared(sql, params = []) {
    return {
      sql,
      params,
      bind(...args) {
        return makePrepared(sql, args.map(normalizeParam));
      },
      async first() {
        const row = sqliteDb.prepare(sql).get(...params);
        return row ?? null;
      },
      async all() {
        const results = sqliteDb.prepare(sql).all(...params);
        return { results, success: true };
      },
      async run() {
        const info = sqliteDb.prepare(sql).run(...params);
        return { success: true, meta: { changes: info.changes } };
      },
    };
  }

  return {
    prepare(sql) {
      return makePrepared(sql);
    },
    async batch(statements) {
      const outputs = [];
      for (const s of statements) {
        const results = sqliteDb.prepare(s.sql).all(...s.params);
        outputs.push({ results, success: true });
      }
      return outputs;
    },
  };
}

function createTestDb({ files = [], stats = { file_count: 0, total_size: 0 } } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE files (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      uploaded TEXT NOT NULL,
      contentType TEXT,
      parent_path TEXT NOT NULL DEFAULT '',
      is_directory BOOLEAN NOT NULL DEFAULT 0,
      downloads INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE system_stats (
      id INTEGER PRIMARY KEY,
      file_count INTEGER NOT NULL DEFAULT 0,
      total_size INTEGER NOT NULL DEFAULT 0
    );
  `);
  sqlite.prepare('INSERT INTO system_stats (id, file_count, total_size) VALUES (1, ?, ?)')
    .run(stats.file_count, stats.total_size);

  const insertFile = sqlite.prepare(
    'INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, downloads) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const f of files) {
    insertFile.run(
      f.key,
      f.name,
      f.size ?? 0,
      f.uploaded ?? '2026-01-01T00:00:00.000Z',
      f.contentType ?? (f.is_directory ? 'inode/directory' : 'text/plain'),
      f.parent_path ?? '',
      f.is_directory ? 1 : 0,
      f.downloads ?? 0
    );
  }
  return { sqlite, DB: createD1FromSqlite(sqlite) };
}

function createMockR2(initialObjects = {}, options = {}) {
  const {
    enforceOnlyIf = true,
    headDelayMs = 0,
    putDelayMs = 0,
  } = options;

  const store = new Map();
  let etagCounter = 1;

  for (const [key, value] of Object.entries(initialObjects)) {
    const bodyText = typeof value === 'string' ? value : value.body;
    const bytes = new TextEncoder().encode(bodyText);
    const contentType = typeof value === 'string' ? 'text/plain' : (value.contentType || 'text/plain');
    store.set(key, {
      key,
      bytes,
      etag: `etag-${etagCounter++}`,
      httpMetadata: { contentType },
    });
  }

  const headCalls = [];
  const putCalls = [];

  return {
    store,
    headCalls,
    putCalls,
    async head(key) {
      headCalls.push(key);
      if (headDelayMs > 0) await sleep(headDelayMs);
      const entry = store.get(key);
      if (!entry) return null;
      return {
        key: entry.key,
        size: entry.bytes.byteLength,
        etag: entry.etag,
        httpMetadata: entry.httpMetadata,
      };
    },
    async get(key) {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        key: entry.key,
        size: entry.bytes.byteLength,
        etag: entry.etag,
        httpMetadata: entry.httpMetadata,
        async text() {
          return new TextDecoder().decode(entry.bytes);
        },
        async arrayBuffer() {
          return entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength);
        },
      };
    },
    async put(key, body, opts = {}) {
      putCalls.push({ key, opts });
      if (putDelayMs > 0) await sleep(putDelayMs);
      if (enforceOnlyIf && opts?.onlyIf?.etagDoesNotMatch === '*' && store.has(key)) {
        return null;
      }
      const bytes = body instanceof ArrayBuffer
        ? new Uint8Array(body)
        : ArrayBuffer.isView(body)
          ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
          : new TextEncoder().encode(String(body ?? ''));
      const entry = {
        key,
        bytes,
        etag: `etag-${etagCounter++}`,
        httpMetadata: opts.httpMetadata || {},
      };
      store.set(key, entry);
      return {
        key: entry.key,
        size: entry.bytes.byteLength,
        etag: entry.etag,
        httpMetadata: entry.httpMetadata,
      };
    },
  };
}

function createCtx() {
  const pending = [];
  return {
    waitUntil(promise) {
      pending.push(Promise.resolve(promise));
    },
    passThroughOnException() {},
    async flush() {
      await Promise.all(pending);
    },
  };
}

function createUploadRequest({
  filename,
  content = 'new-content',
  contentType = 'text/plain',
  password = AUTH_PASSWORD,
  overwrite,
  adminPassword,
}) {
  const formData = new FormData();
  if (password !== undefined) {
    formData.append('password', password);
  }
  if (overwrite !== undefined) {
    formData.append('overwrite', overwrite);
  }
  if (adminPassword !== undefined) {
    formData.append('adminPassword', adminPassword);
  }
  const file = new File([content], filename, { type: contentType });
  formData.append('file', file);
  return new Request('https://shudong.local/api/upload', {
    method: 'POST',
    body: formData,
  });
}

test('POST /api/upload with AUTH_PASSWORD blocks overwrite of pre-existing key with 409 and preserves R2/D1', async () => {
  const { sqlite, DB } = createTestDb({
    files: [
      { key: 'docs/', name: 'docs', is_directory: 1, parent_path: '' },
      { key: 'docs/existing.txt', name: 'existing.txt', size: 8, parent_path: 'docs/', is_directory: 0, downloads: 5 },
    ],
    stats: { file_count: 1, total_size: 8 },
  });
  const R2_bucket = createMockR2({ 'docs/existing.txt': 'original' });
  const env = {
    AUTH_PASSWORD,
    ADMIN_PASSWORD,
    DB,
    R2_bucket,
    ASSETS: { fetch: () => new Response('Not found', { status: 404 }) },
  };
  const ctx = createCtx();

  const req = createUploadRequest({
    filename: 'docs/existing.txt',
    content: 'updated-content',
  });
  const res = await worker.fetch(req, env, ctx);
  await ctx.flush();

  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.success, false);
  assert.equal(await (await env.R2_bucket.get('docs/existing.txt')).text(), 'original');
  assert.equal(R2_bucket.putCalls.length, 0);

  const row = sqlite.prepare('SELECT * FROM files WHERE key = ?').get('docs/existing.txt');
  assert.equal(row.size, 8);
  assert.equal(row.downloads, 5);

  const stats = sqlite.prepare('SELECT * FROM system_stats WHERE id = 1').get();
  assert.equal(stats.file_count, 1);
  assert.equal(stats.total_size, 8);
});

test('POST /api/upload returns 409 when key exists only in R2 or only in D1', async () => {
  // Case A: R2-only collision
  {
    const { DB } = createTestDb();
    const R2_bucket = createMockR2({ 'orphan.txt': 'r2-only' });
    const env = { AUTH_PASSWORD, ADMIN_PASSWORD, DB, R2_bucket };
    const ctx = createCtx();

    const res = await worker.fetch(
      createUploadRequest({ filename: 'orphan.txt', content: 'overwrite-attempt' }),
      env,
      ctx
    );
    assert.equal(res.status, 409);
    assert.equal(await (await R2_bucket.get('orphan.txt')).text(), 'r2-only');
    assert.equal(R2_bucket.putCalls.length, 0);
  }

  // Case B: D1-only collision
  {
    const { DB } = createTestDb({
      files: [{ key: 'db-only.txt', name: 'db-only.txt', size: 10, parent_path: '', is_directory: 0 }],
      stats: { file_count: 1, total_size: 10 },
    });
    const R2_bucket = createMockR2();
    const env = { AUTH_PASSWORD, ADMIN_PASSWORD, DB, R2_bucket };
    const ctx = createCtx();

    const res = await worker.fetch(
      createUploadRequest({ filename: 'db-only.txt', content: 'overwrite-attempt' }),
      env,
      ctx
    );
    assert.equal(res.status, 409);
    assert.equal(R2_bucket.putCalls.length, 0);
    assert.equal(await R2_bucket.get('db-only.txt'), null);
  }
});

test('POST /api/upload rejects invalid upload keys with HTTP 400 before touching R2 or D1', async () => {
  const invalidKeys = [
    '/leading.txt',
    'trailing/',
    'docs//double.txt',
    '../escape.txt',
    'docs/../escape.txt',
    './dot.txt',
    'docs/./dot.txt',
    'docs/.',
    'docs/..',
    'docs\\backslash.txt',
    'bad\0null.txt',
  ];

  // Also test empty string directly via validateUploadKey
  assert.equal(validateUploadKey('').valid, false);
  assert.equal(validateUploadKey(null).valid, false);
  assert.equal(validateUploadKey(undefined).valid, false);

  for (const key of invalidKeys) {
    assert.equal(validateUploadKey(key).valid, false, `Expected validateUploadKey(${JSON.stringify(key)}) to fail`);

    const { DB } = createTestDb();
    let dbTouched = false;
    const trackedDB = {
      prepare(sql) {
        dbTouched = true;
        return DB.prepare(sql);
      },
    };
    const R2_bucket = createMockR2();
    const env = { AUTH_PASSWORD, ADMIN_PASSWORD, DB: trackedDB, R2_bucket };
    const ctx = createCtx();

    const res = await worker.fetch(
      createUploadRequest({ filename: key, content: 'payload' }),
      env,
      ctx
    );
    assert.equal(res.status, 400, `Expected 400 for key ${JSON.stringify(key)}, got ${res.status}`);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(dbTouched, false, `DB should not be touched for invalid key ${JSON.stringify(key)}`);
    assert.equal(R2_bucket.headCalls.length, 0, `R2.head should not be called for invalid key ${JSON.stringify(key)}`);
    assert.equal(R2_bucket.putCalls.length, 0, `R2.put should not be called for invalid key ${JSON.stringify(key)}`);
  }
});

test('POST /api/upload rejects directory-key collisions and ancestor-file collisions with HTTP 409', async () => {
  const { DB } = createTestDb({
    files: [
      { key: 'docs/', name: 'docs', is_directory: 1, parent_path: '' },
      { key: 'docs/existing.txt', name: 'existing.txt', size: 8, parent_path: 'docs/', is_directory: 0 },
      // Implicit directory (no 'implicit/' dir row, only child with parent_path='implicit/')
      { key: 'implicit/child.txt', name: 'child.txt', size: 5, parent_path: 'implicit/', is_directory: 0 },
    ],
    stats: { file_count: 2, total_size: 13 },
  });
  const R2_bucket = createMockR2({
    'docs/existing.txt': 'original',
    'implicit/child.txt': 'child',
  });
  const env = { AUTH_PASSWORD, ADMIN_PASSWORD, DB, R2_bucket };
  const ctx = createCtx();

  // 1. Filename matches an existing directory row 'docs/'
  const res1 = await worker.fetch(
    createUploadRequest({ filename: 'docs', content: 'not-a-dir', overwrite: 'true', adminPassword: ADMIN_PASSWORD }),
    env,
    ctx
  );
  assert.equal(res1.status, 409);

  // 2. Filename matches an implicit directory prefix 'implicit/'
  const res2 = await worker.fetch(
    createUploadRequest({ filename: 'implicit', content: 'not-a-dir' }),
    env,
    ctx
  );
  assert.equal(res2.status, 409);

  // 3. Ancestor segment matches an existing file 'docs/existing.txt'
  const res3 = await worker.fetch(
    createUploadRequest({
      filename: 'docs/existing.txt/nested.txt',
      content: 'nested',
      overwrite: 'true',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    ctx
  );
  assert.equal(res3.status, 409);
  assert.equal(R2_bucket.putCalls.length, 0);
});

test('POST /api/upload allows overwrite only with explicit overwrite flag and valid ADMIN_PASSWORD, updating D1 and system_stats', async () => {
  const { sqlite, DB } = createTestDb({
    files: [
      { key: 'docs/', name: 'docs', is_directory: 1, parent_path: '' },
      { key: 'docs/existing.txt', name: 'existing.txt', size: 8, contentType: 'application/octet-stream', parent_path: 'docs/', is_directory: 0, downloads: 12 },
    ],
    stats: { file_count: 1, total_size: 8 },
  });
  const R2_bucket = createMockR2({ 'docs/existing.txt': 'original' });
  const env = { AUTH_PASSWORD, ADMIN_PASSWORD, DB, R2_bucket };
  const ctx = createCtx();

  // 1. Valid adminPassword WITHOUT overwrite flag -> 409
  const resNoFlag = await worker.fetch(
    createUploadRequest({
      filename: 'docs/existing.txt',
      content: 'updated-content',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    ctx
  );
  assert.equal(resNoFlag.status, 409);

  // 2. overwrite=true with WRONG adminPassword -> 403
  const resWrongAdmin = await worker.fetch(
    createUploadRequest({
      filename: 'docs/existing.txt',
      content: 'updated-content',
      overwrite: 'true',
      adminPassword: 'wrong-admin-password',
    }),
    env,
    ctx
  );
  assert.equal(resWrongAdmin.status, 403);
  assert.equal(await (await R2_bucket.get('docs/existing.txt')).text(), 'original');

  // 3. overwrite=true with VALID adminPassword -> 200 and in-place D1 update
  const newContent = 'updated-content-longer';
  const resAllowed = await worker.fetch(
    createUploadRequest({
      filename: 'docs/existing.txt',
      content: newContent,
      contentType: 'text/markdown',
      overwrite: 'true',
      adminPassword: ADMIN_PASSWORD,
    }),
    env,
    ctx
  );
  await ctx.flush();

  assert.equal(resAllowed.status, 200);
  const body = await resAllowed.json();
  assert.equal(body.success, true);
  assert.equal(await (await R2_bucket.get('docs/existing.txt')).text(), newContent);

  const row = sqlite.prepare('SELECT * FROM files WHERE key = ?').get('docs/existing.txt');
  assert.equal(row.size, newContent.length);
  assert.equal(row.contentType, 'text/plain');
  assert.equal(row.downloads, 12); // downloads preserved on overwrite

  const stats = sqlite.prepare('SELECT * FROM system_stats WHERE id = 1').get();
  assert.equal(stats.file_count, 1); // file_count unchanged
  assert.equal(stats.total_size, newContent.length); // adjusted by delta
});

test('POST /api/upload closes concurrent upload races with R2 conditional put and preserves system_stats', async () => {
  const { sqlite, DB } = createTestDb({
    stats: { file_count: 0, total_size: 0 },
  });
  const R2_bucket = createMockR2({}, { enforceOnlyIf: true, headDelayMs: 15, putDelayMs: 5 });
  const env = { AUTH_PASSWORD, ADMIN_PASSWORD, DB, R2_bucket };
  const ctx = createCtx();

  const reqA = createUploadRequest({ filename: 'race/same.txt', content: 'from-A' });
  const reqB = createUploadRequest({ filename: 'race/same.txt', content: 'from-B-longer' });

  const [resA, resB] = await Promise.all([
    worker.fetch(reqA, env, ctx),
    worker.fetch(reqB, env, ctx),
  ]);
  await ctx.flush();

  const statuses = [resA.status, resB.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);

  // Verify conditional put option was passed
  assert.equal(R2_bucket.putCalls.length, 2);
  for (const call of R2_bucket.putCalls) {
    assert.deepEqual(call.opts.onlyIf, { etagDoesNotMatch: '*' });
  }

  const winnerContent = await (await R2_bucket.get('race/same.txt')).text();
  const row = sqlite.prepare('SELECT * FROM files WHERE key = ?').get('race/same.txt');
  assert.equal(row.size, winnerContent.length);

  const stats = sqlite.prepare('SELECT * FROM system_stats WHERE id = 1').get();
  assert.equal(stats.file_count, 1);
  assert.equal(stats.total_size, winnerContent.length);
});

test('POST /api/upload handles concurrent race cleanly via D1 UNIQUE constraint even if runtime ignores onlyIf', async () => {
  const { sqlite, DB } = createTestDb({
    stats: { file_count: 0, total_size: 0 },
  });
  const R2_bucket = createMockR2({}, { enforceOnlyIf: false, headDelayMs: 10, putDelayMs: 10 });
  const env = { AUTH_PASSWORD, ADMIN_PASSWORD, DB, R2_bucket };
  const ctx = createCtx();

  const [resA, resB] = await Promise.all([
    worker.fetch(createUploadRequest({ filename: 'race2/same.txt', content: 'aaaa' }), env, ctx),
    worker.fetch(createUploadRequest({ filename: 'race2/same.txt', content: 'bbbbbb' }), env, ctx),
  ]);
  await ctx.flush();

  const statuses = [resA.status, resB.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);

  const stats = sqlite.prepare('SELECT * FROM system_stats WHERE id = 1').get();
  const row = sqlite.prepare('SELECT * FROM files WHERE key = ?').get('race2/same.txt');
  assert.equal(stats.file_count, 1);
  assert.equal(stats.total_size, row.size);
});

test('POST /api/upload succeeds with 200 for normal new nested file uploads', async () => {
  const { sqlite, DB } = createTestDb({
    stats: { file_count: 0, total_size: 0 },
  });
  const R2_bucket = createMockR2();
  const env = { AUTH_PASSWORD, ADMIN_PASSWORD, DB, R2_bucket };
  const ctx = createCtx();

  const res = await worker.fetch(
    createUploadRequest({ filename: 'courses/cs101/notes.txt', content: 'hello world' }),
    env,
    ctx
  );
  await ctx.flush();

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { success: true, filename: 'courses/cs101/notes.txt' });
  assert.equal(await (await R2_bucket.get('courses/cs101/notes.txt')).text(), 'hello world');

  const dir1 = sqlite.prepare('SELECT * FROM files WHERE key = ?').get('courses/');
  const dir2 = sqlite.prepare('SELECT * FROM files WHERE key = ?').get('courses/cs101/');
  const fileRow = sqlite.prepare('SELECT * FROM files WHERE key = ?').get('courses/cs101/notes.txt');
  assert.equal(dir1.is_directory, 1);
  assert.equal(dir2.is_directory, 1);
  assert.equal(dir2.parent_path, 'courses/');
  assert.equal(fileRow.name, 'notes.txt');
  assert.equal(fileRow.parent_path, 'courses/cs101/');
  assert.equal(fileRow.size, 11);

  const stats = sqlite.prepare('SELECT * FROM system_stats WHERE id = 1').get();
  assert.equal(stats.file_count, 1);
  assert.equal(stats.total_size, 11);
});
