import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker.js';
import {
  escapeLikePattern,
  isValidDestinationPath,
  isValidKey,
  isValidNameSegment,
} from '../functions/api/key-utils.js';

const AUTH_PASSWORD = 'test-auth-password';
const ADMIN_PASSWORD = 'test-admin-password';
const PREVIEW_SECRET = 'test-preview-secret';

function createSqliteD1Adapter(initialRows = []) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE files (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      uploaded TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
      contentType TEXT NOT NULL DEFAULT 'application/octet-stream',
      is_directory INTEGER NOT NULL DEFAULT 0,
      parent_path TEXT NOT NULL DEFAULT '',
      downloads INTEGER NOT NULL DEFAULT 0
    );
  `);

  const insert = db.prepare(`
    INSERT INTO files (key, name, size, uploaded, contentType, is_directory, parent_path, downloads)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const row of initialRows) {
    insert.run(
      row.key,
      row.name,
      row.size ?? 0,
      row.uploaded ?? '2026-01-01T00:00:00.000Z',
      row.contentType ?? 'application/octet-stream',
      row.is_directory ? 1 : 0,
      row.parent_path ?? '',
      row.downloads ?? 0
    );
  }

  function makePrepared(sql, params = []) {
    return {
      sql,
      params,
      bind(...args) {
        return makePrepared(sql, args);
      },
      async all() {
        const results = db.prepare(sql).all(...params);
        return { results, success: true };
      },
      async first() {
        const row = db.prepare(sql).get(...params);
        return row ?? null;
      },
      async run() {
        db.prepare(sql).run(...params);
        return { success: true };
      },
    };
  }

  return {
    sqlite: db,
    d1: {
      prepare(sql) {
        return makePrepared(sql);
      },
      async batch(statements) {
        const outputs = [];
        for (const stmt of statements) {
          const isSelect = /^\s*SELECT\b/i.test(stmt.sql);
          if (isSelect) {
            const results = db.prepare(stmt.sql).all(...stmt.params);
            outputs.push({ results, success: true });
          } else {
            db.prepare(stmt.sql).run(...stmt.params);
            outputs.push({ results: [], success: true });
          }
        }
        return outputs;
      },
    },
    getAllKeys() {
      return db
        .prepare('SELECT key FROM files ORDER BY key ASC')
        .all()
        .map((r) => r.key);
    },
    getRow(key) {
      return db.prepare('SELECT * FROM files WHERE key = ?').get(key) ?? null;
    },
  };
}

function createMockR2(initialObjects = {}) {
  const objects = new Map();
  for (const [key, body] of Object.entries(initialObjects)) {
    objects.set(key, {
      body,
      httpMetadata: { contentType: 'text/plain' },
    });
  }
  const deletedKeys = [];

  return {
    objects,
    deletedKeys,
    bucket: {
      async head(key) {
        const obj = objects.get(key);
        return obj ? { key, httpMetadata: obj.httpMetadata } : null;
      },
      async get(key) {
        const obj = objects.get(key);
        return obj ? { key, body: obj.body, httpMetadata: obj.httpMetadata } : null;
      },
      async put(key, body, opts = {}) {
        // Cloudflare Workers R2Bucket.put does NOT support opts.copySource; null writes empty body.
        objects.set(key, {
          body: body ?? '',
          httpMetadata: opts.httpMetadata,
        });
      },
      async delete(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) {
          deletedKeys.push(k);
          objects.delete(k);
        }
      },
    },
  };
}

function createHarness(initialRows, initialR2) {
  const dbHarness = createSqliteD1Adapter(initialRows);
  const r2Harness = createMockR2(initialR2);
  const pendingWaitUntil = [];

  const env = {
    AUTH_PASSWORD,
    ADMIN_PASSWORD,
    PREVIEW_SECRET,
    DB: dbHarness.d1,
    R2_bucket: r2Harness.bucket,
    ASSETS: {
      async fetch() {
        return new Response('asset', { status: 200 });
      },
    },
  };

  const ctx = {
    waitUntil(promise) {
      pendingWaitUntil.push(Promise.resolve(promise));
    },
    passThroughOnException() {},
  };

  async function request(method, path, body) {
    const init = {
      method,
      headers: {
        Authorization: `Bearer ${AUTH_PASSWORD}`,
        'Content-Type': 'application/json',
      },
    };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
    }
    const res = await worker.fetch(new Request(`https://shudong.example${path}`, init), env, ctx);
    const json = await res.json();
    await Promise.all(pendingWaitUntil.splice(0, pendingWaitUntil.length));
    return { status: res.status, json };
  }

  return { dbHarness, r2Harness, request };
}

test('unit: key-utils helpers escape LIKE wildcards and validate segments/paths/keys', () => {
  assert.equal(escapeLikePattern('a_b%c\\d'), 'a\\_b\\%c\\\\d');

  assert.equal(isValidNameSegment('valid_name-100%.txt'), true);
  assert.equal(isValidNameSegment('中文文件.pdf'), true);
  assert.equal(isValidNameSegment(''), false);
  assert.equal(isValidNameSegment('   '), false);
  assert.equal(isValidNameSegment('.'), false);
  assert.equal(isValidNameSegment('..'), false);
  assert.equal(isValidNameSegment('../escaped.txt'), false);
  assert.equal(isValidNameSegment('a/b'), false);
  assert.equal(isValidNameSegment('a\\b'), false);
  assert.equal(isValidNameSegment('bad\x00name'), false);
  assert.equal(isValidNameSegment('bad\nname'), false);

  assert.equal(isValidDestinationPath(''), true);
  assert.equal(isValidDestinationPath('dest/'), true);
  assert.equal(isValidDestinationPath('a_b/100%/'), true);
  assert.equal(isValidDestinationPath('/'), false);
  assert.equal(isValidDestinationPath('/dest/'), false);
  assert.equal(isValidDestinationPath('dest'), false);
  assert.equal(isValidDestinationPath('../dest/'), false);
  assert.equal(isValidDestinationPath('a/../b/'), false);
  assert.equal(isValidDestinationPath('./dest/'), false);
  assert.equal(isValidDestinationPath('a//b/'), false);
  assert.equal(isValidDestinationPath('a\\b/'), false);

  assert.equal(isValidKey('%/'), true);
  assert.equal(isValidKey('a_b/'), true);
  assert.equal(isValidKey('dirA/a.txt'), true);
  assert.equal(isValidKey(''), false);
  assert.equal(isValidKey('/'), false);
  assert.equal(isValidKey('/etc/passwd'), false);
  assert.equal(isValidKey('../secret.txt'), false);
  assert.equal(isValidKey('a//b.txt'), false);
  assert.equal(isValidKey('a\\b.txt'), false);
  assert.equal(isValidKey(null), false);
});

test('Case 1: POST /api/batch-download with keys: ["%/"] returns 404 and does not sign unrelated files', async () => {
  const { request } = createHarness(
    [
      { key: 'dirA/', name: 'dirA', is_directory: 1, parent_path: '' },
      { key: 'dirA/a.txt', name: 'a.txt', is_directory: 0, parent_path: 'dirA/', size: 10 },
      { key: 'dirB/', name: 'dirB', is_directory: 1, parent_path: '' },
      { key: 'dirB/b.txt', name: 'b.txt', is_directory: 0, parent_path: 'dirB/', size: 20 },
      { key: 'a_b/', name: 'a_b', is_directory: 1, parent_path: '' },
      { key: 'a_b/real.txt', name: 'real.txt', is_directory: 0, parent_path: 'a_b/', size: 15 },
      { key: 'axb/', name: 'axb', is_directory: 1, parent_path: '' },
      { key: 'axb/sibling.txt', name: 'sibling.txt', is_directory: 0, parent_path: 'axb/', size: 15 },
      { key: 'dira/', name: 'dira', is_directory: 1, parent_path: '' },
      { key: 'dira/lower.txt', name: 'lower.txt', is_directory: 0, parent_path: 'dira/', size: 15 },
    ],
    {
      'dirA/a.txt': 'a',
      'dirB/b.txt': 'b',
      'a_b/real.txt': 'real',
      'axb/sibling.txt': 'sibling',
      'dira/lower.txt': 'lower',
    }
  );

  // Wildcard "%/" must match zero rows and return 404
  const wildcardRes = await request('POST', '/api/batch-download', { keys: ['%/'] });
  assert.equal(wildcardRes.status, 404);
  assert.equal(wildcardRes.json.success, false);
  assert.equal(wildcardRes.json.files, undefined);

  // Literal "_" directory must only sign files inside "a_b/", not "axb/"
  const underscoreRes = await request('POST', '/api/batch-download', { keys: ['a_b/'] });
  assert.equal(underscoreRes.status, 200);
  assert.equal(underscoreRes.json.success, true);
  assert.deepEqual(
    underscoreRes.json.files.map((f) => f.key),
    ['a_b/real.txt']
  );

  // Exact prefix match must not sign case-variant sibling "dira/lower.txt"
  const caseRes = await request('POST', '/api/batch-download', { keys: ['dirA/'] });
  assert.equal(caseRes.status, 200);
  assert.deepEqual(
    caseRes.json.files.map((f) => f.key),
    ['dirA/a.txt']
  );

  // Traversal / malformed keys must return 400
  for (const badKeys of [['../secret.txt'], ['/dirA/a.txt'], [''], [123], ['dirA//a.txt']]) {
    const badRes = await request('POST', '/api/batch-download', { keys: badKeys });
    assert.equal(badRes.status, 400);
    assert.equal(badRes.json.success, false);
  }
});

test('Case 2: PUT /api/files renaming "a_b/" preserves sibling "axb/sibling.txt" in D1 and R2', async () => {
  const { dbHarness, r2Harness, request } = createHarness(
    [
      { key: 'a_b/', name: 'a_b', is_directory: 1, parent_path: '' },
      { key: 'a_b/target.txt', name: 'target.txt', is_directory: 0, parent_path: 'a_b/', size: 10 },
      { key: 'axb/', name: 'axb', is_directory: 1, parent_path: '' },
      { key: 'axb/sibling.txt', name: 'sibling.txt', is_directory: 0, parent_path: 'axb/', size: 20 },
      { key: 'A_B/', name: 'A_B', is_directory: 1, parent_path: '' },
      { key: 'A_B/upper.txt', name: 'upper.txt', is_directory: 0, parent_path: 'A_B/', size: 30 },
    ],
    {
      'a_b/target.txt': 'target-content',
      'axb/sibling.txt': 'sibling-content',
      'A_B/upper.txt': 'upper-content',
    }
  );

  const res = await request('PUT', '/api/files', {
    key: 'a_b/',
    newName: 'renamed',
    adminPassword: ADMIN_PASSWORD,
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.success, true);

  // Renamed directory and its file moved cleanly with content preserved
  assert.equal(r2Harness.objects.has('renamed/target.txt'), true);
  assert.equal(r2Harness.objects.get('renamed/target.txt').body, 'target-content');
  assert.equal(r2Harness.objects.has('a_b/target.txt'), false);

  // Sibling "axb/sibling.txt" and case-variant "A_B/upper.txt" must be untouched in R2 and D1
  assert.equal(r2Harness.objects.has('axb/sibling.txt'), true);
  assert.equal(r2Harness.objects.get('axb/sibling.txt').body, 'sibling-content');
  assert.equal(r2Harness.objects.has('A_B/upper.txt'), true);
  assert.equal(r2Harness.deletedKeys.includes('axb/sibling.txt'), false);
  assert.equal(r2Harness.deletedKeys.includes('A_B/upper.txt'), false);

  assert.deepEqual(dbHarness.getAllKeys(), [
    'A_B/',
    'A_B/upper.txt',
    'axb/',
    'axb/sibling.txt',
    'renamed/',
    'renamed/target.txt',
  ]);
});

test('Case 3: PUT /api/files rejects traversal and malformed newName values with HTTP 400', async () => {
  const { dbHarness, r2Harness, request } = createHarness(
    [
      { key: 'dirA/', name: 'dirA', is_directory: 1, parent_path: '' },
      { key: 'dirA/a.txt', name: 'a.txt', is_directory: 0, parent_path: 'dirA/', size: 10 },
    ],
    {
      'dirA/a.txt': 'original',
    }
  );

  const invalidNames = ['../escaped.txt', 'sub/file.txt', 'sub\\file.txt', '.', '..', '   ', 'bad\x00.txt', 'bad\n.txt'];
  for (const newName of invalidNames) {
    const res = await request('PUT', '/api/files', {
      key: 'dirA/a.txt',
      newName,
      adminPassword: ADMIN_PASSWORD,
    });
    assert.equal(res.status, 400, `Expected 400 for newName=${JSON.stringify(newName)}`);
    assert.equal(res.json.success, false);
  }

  // Same-name rename must also return 400 and never delete R2 object
  const sameRes = await request('PUT', '/api/files', {
    key: 'dirA/a.txt',
    newName: 'a.txt',
    adminPassword: ADMIN_PASSWORD,
  });
  assert.equal(sameRes.status, 400);

  // Original file must remain intact in both D1 and R2
  assert.equal(r2Harness.objects.has('dirA/a.txt'), true);
  assert.equal(r2Harness.deletedKeys.length, 0);
  assert.deepEqual(dbHarness.getAllKeys(), ['dirA/', 'dirA/a.txt']);
});

test('Case 4: POST /api/files moving "m_n/" to "dest/" preserves sibling "mxn/sibling.txt" in D1 and R2', async () => {
  const { dbHarness, r2Harness, request } = createHarness(
    [
      { key: 'm_n/', name: 'm_n', is_directory: 1, parent_path: '' },
      { key: 'm_n/file.txt', name: 'file.txt', is_directory: 0, parent_path: 'm_n/', size: 10 },
      { key: 'mxn/', name: 'mxn', is_directory: 1, parent_path: '' },
      { key: 'mxn/sibling.txt', name: 'sibling.txt', is_directory: 0, parent_path: 'mxn/', size: 20 },
      { key: 'dest/', name: 'dest', is_directory: 1, parent_path: '' },
    ],
    {
      'm_n/file.txt': 'mn-content',
      'mxn/sibling.txt': 'mxn-content',
    }
  );

  const res = await request('POST', '/api/files', {
    sourceKey: 'm_n/',
    destinationPath: 'dest/',
    adminPassword: ADMIN_PASSWORD,
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.success, true);

  // Moved directory and file exist under dest/ with content preserved
  assert.equal(r2Harness.objects.has('dest/m_n/file.txt'), true);
  assert.equal(r2Harness.objects.get('dest/m_n/file.txt').body, 'mn-content');
  assert.equal(r2Harness.objects.has('m_n/file.txt'), false);

  // Sibling "mxn/sibling.txt" must be completely preserved
  assert.equal(r2Harness.objects.has('mxn/sibling.txt'), true);
  assert.equal(r2Harness.objects.get('mxn/sibling.txt').body, 'mxn-content');
  assert.equal(r2Harness.deletedKeys.includes('mxn/sibling.txt'), false);

  assert.deepEqual(dbHarness.getAllKeys(), [
    'dest/',
    'dest/m_n/',
    'dest/m_n/file.txt',
    'mxn/',
    'mxn/sibling.txt',
  ]);
  assert.equal(dbHarness.getRow('dest/m_n/').parent_path, 'dest/');
  assert.equal(dbHarness.getRow('dest/m_n/file.txt').parent_path, 'dest/m_n/');
});

test('Edge cases: POST /api/files rejects invalid destinationPath and self/subdir moves, allows root move', async () => {
  const { dbHarness, r2Harness, request } = createHarness(
    [
      { key: 'dirA/', name: 'dirA', is_directory: 1, parent_path: '' },
      { key: 'dirA/sub/', name: 'sub', is_directory: 1, parent_path: 'dirA/' },
      { key: 'dirA/sub/item.txt', name: 'item.txt', is_directory: 0, parent_path: 'dirA/sub/', size: 12 },
    ],
    {
      'dirA/sub/item.txt': 'hello',
    }
  );

  // Invalid destinationPath values must return 400
  for (const destinationPath of ['/dest/', '../dest/', 'dest', 'a//b/', 'a\\b/', './dest/', '/']) {
    const res = await request('POST', '/api/files', {
      sourceKey: 'dirA/sub/',
      destinationPath,
      adminPassword: ADMIN_PASSWORD,
    });
    assert.equal(res.status, 400, `Expected 400 for destinationPath=${JSON.stringify(destinationPath)}`);
  }

  // Moving a directory into itself or its own subdirectory must return 400 (single move)
  const selfRes = await request('POST', '/api/files', {
    sourceKey: 'dirA/',
    destinationPath: 'dirA/',
    adminPassword: ADMIN_PASSWORD,
  });
  assert.equal(selfRes.status, 400);

  const subdirRes = await request('POST', '/api/files', {
    sourceKey: 'dirA/',
    destinationPath: 'dirA/sub/',
    adminPassword: ADMIN_PASSWORD,
  });
  assert.equal(subdirRes.status, 400);

  // Batch move into own subdirectory must also reject that item with status 400
  const batchSubdirRes = await request('POST', '/api/files', {
    sourceKeys: ['dirA/'],
    destinationPath: 'dirA/sub/',
    adminPassword: ADMIN_PASSWORD,
  });
  assert.equal(batchSubdirRes.status, 207);
  assert.equal(batchSubdirRes.json.results[0].status, 400);

  // Moving dirA/sub/ to root ("") must succeed
  const rootMoveRes = await request('POST', '/api/files', {
    sourceKey: 'dirA/sub/',
    destinationPath: '',
    adminPassword: ADMIN_PASSWORD,
  });
  assert.equal(rootMoveRes.status, 200);
  assert.equal(r2Harness.objects.has('sub/item.txt'), true);
  assert.equal(r2Harness.objects.has('dirA/sub/item.txt'), false);
  assert.equal(dbHarness.getRow('sub/').parent_path, '');
  assert.equal(dbHarness.getRow('sub/item.txt').parent_path, 'sub/');
});

test('GET /api/files?search= LIKE fallback escapes literal % and _ characters', async () => {
  const { request } = createHarness([
    { key: '100%_report.txt', name: '100%_report.txt', is_directory: 0, parent_path: '', size: 10 },
    { key: '100Xreport.txt', name: '100Xreport.txt', is_directory: 0, parent_path: '', size: 10 },
    { key: 'plain.txt', name: 'plain.txt', is_directory: 0, parent_path: '', size: 10 },
  ]);

  // searchTerm length <= 3 triggers the LIKE fallback directly
  const pctRes = await request('GET', '/api/files?search=%25');
  assert.equal(pctRes.status, 200);
  assert.deepEqual(
    pctRes.json.files.map((f) => f.key),
    ['100%_report.txt']
  );

  const underscoreRes = await request('GET', '/api/files?search=_');
  assert.equal(underscoreRes.status, 200);
  assert.deepEqual(
    underscoreRes.json.files.map((f) => f.key),
    ['100%_report.txt']
  );
});
