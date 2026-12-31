import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet } from '../functions/api/files.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_PATH = path.resolve(
  __dirname,
  '../migrations/0001_add_files_parent_path_sort_index.sql'
);

function createD1Adapter(sqliteDb) {
  let roundTrips = 0;
  let batchCalls = 0;
  let rowsRead = 0;

  function makePrepared(sql, params = []) {
    return {
      sql,
      params,
      bind(...args) {
        return makePrepared(sql, args);
      },
      async all() {
        roundTrips += 1;
        const results = sqliteDb.prepare(sql).all(...params);
        rowsRead += results.length;
        return { results, success: true };
      },
      async first() {
        roundTrips += 1;
        const row = sqliteDb.prepare(sql).get(...params);
        if (row !== undefined) rowsRead += 1;
        return row ?? null;
      },
      async run() {
        roundTrips += 1;
        sqliteDb.prepare(sql).run(...params);
        return { success: true };
      },
    };
  }

  return {
    prepare(sql) {
      return makePrepared(sql);
    },
    async batch(statements) {
      roundTrips += 1;
      batchCalls += 1;
      const outputs = [];
      for (const s of statements) {
        const results = sqliteDb.prepare(s.sql).all(...s.params);
        rowsRead += results.length;
        outputs.push({ results, success: true });
      }
      return outputs;
    },
    getMetrics() {
      return { roundTrips, batchCalls, rowsRead };
    },
    resetMetrics() {
      roundTrips = 0;
      batchCalls = 0;
      rowsRead = 0;
    },
  };
}

function createSeededDb(totalDirs, totalFiles, prefix = 'docs/') {
  const db = new DatabaseSync(':memory:');
  db.exec(`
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
  `);
  db.exec(fs.readFileSync(MIGRATION_PATH, 'utf8'));

  const insert = db.prepare(
    'INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, downloads) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  db.exec('BEGIN');
  for (let i = 0; i < totalDirs; i++) {
    const name = `folder_${String(i).padStart(4, '0')}`;
    insert.run(`${prefix}${name}/`, name, 0, '2026-01-01T00:00:00.000Z', 'inode/directory', prefix, 1, 0);
  }
  for (let i = 0; i < totalFiles; i++) {
    const name = `file_${String(i).padStart(4, '0')}.pdf`;
    insert.run(`${prefix}${name}`, name, 1024 + i, '2026-01-01T00:00:00.000Z', 'application/pdf', prefix, 0, i % 7);
  }
  db.exec('COMMIT');
  return db;
}

function makeAuthRequest(queryString = '') {
  return new Request(`https://shudong.example/api/files${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: 'Bearer test-pass' },
  });
}

test('regression: single D1 batch round-trip and <= limit + 1 rows read on 1,050-item folder', async () => {
  const db = createSeededDb(50, 1000, 'docs/');
  try {
    const d1 = createD1Adapter(db);
    const res = await onRequestGet({
      request: makeAuthRequest('prefix=docs%2F&page=1&limit=20'),
      env: { AUTH_PASSWORD: 'test-pass', DB: d1 },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const { roundTrips, batchCalls, rowsRead } = d1.getMetrics();

    assert.equal(roundTrips, 1, 'Expected at most 1 D1 round-trip');
    assert.equal(batchCalls, 1, 'Expected 1 DB.batch() call');
    assert.ok(rowsRead <= 21, `Expected <= 21 rows read, got ${rowsRead}`);
    assert.equal(rowsRead, 21);

    assert.deepEqual(Object.keys(body).sort(), [
      'currentPage',
      'directories',
      'files',
      'isGlobalSearch',
      'limit',
      'prefix',
      'success',
      'totalItems',
      'totalPages',
    ]);
    assert.equal(body.success, true);
    assert.equal(body.prefix, 'docs/');
    assert.equal(body.isGlobalSearch, false);
    assert.equal(body.currentPage, 1);
    assert.equal(body.limit, 20);
    assert.equal(body.totalItems, 1050);
    assert.equal(body.totalPages, 53);
    assert.equal(body.directories.length, 20);
    assert.equal(body.files.length, 0);
  } finally {
    db.close();
  }
});

test('regression: single D1 batch round-trip and 21 rows read on 5,050-item folder', async () => {
  const db = createSeededDb(50, 5000, 'docs/');
  try {
    const d1 = createD1Adapter(db);
    const res = await onRequestGet({
      request: makeAuthRequest('prefix=docs%2F&page=1&limit=20'),
      env: { AUTH_PASSWORD: 'test-pass', DB: d1 },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const { roundTrips, rowsRead } = d1.getMetrics();

    assert.equal(roundTrips, 1);
    assert.equal(rowsRead, 21);
    assert.equal(body.totalItems, 5050);
    assert.equal(body.totalPages, 253);
  } finally {
    db.close();
  }
});

test('EXPLAIN QUERY PLAN uses composite index without temporary B-tree sort', () => {
  const db = createSeededDb(50, 1000, 'docs/');
  try {
    const countPlan = db
      .prepare('EXPLAIN QUERY PLAN SELECT COUNT(*) as total FROM files WHERE parent_path = ?')
      .all('docs/');
    const countDetails = countPlan.map(r => r.detail).join('\n');
    assert.match(countDetails, /idx_files_parent_path_dir_name/);

    const pagePlan = db
      .prepare(
        'EXPLAIN QUERY PLAN SELECT key, name, size, uploaded, contentType, is_directory, downloads FROM files WHERE parent_path = ? ORDER BY is_directory DESC, name ASC LIMIT ? OFFSET ?'
      )
      .all('docs/', 20, 0);
    const pageDetails = pagePlan.map(r => r.detail).join('\n');
    assert.match(pageDetails, /idx_files_parent_path_dir_name/);
    assert.doesNotMatch(pageDetails, /USE TEMP B-TREE/i);
  } finally {
    db.close();
  }
});

test('directories appear before files across page boundaries and omit unused directory fields', async () => {
  // 25 directories + 15 files = 40 items total.
  // Page 1 (limit 20): 20 directories, 0 files
  // Page 2 (limit 20): 5 directories, 15 files (spans folder-to-file boundary)
  const db = createSeededDb(25, 15, 'mix/');
  try {
    const d1 = createD1Adapter(db);
    const env = { AUTH_PASSWORD: 'test-pass', DB: d1 };

    const res1 = await onRequestGet({
      request: makeAuthRequest('prefix=mix%2F&page=1&limit=20'),
      env,
    });
    const body1 = await res1.json();
    assert.equal(body1.directories.length, 20);
    assert.equal(body1.files.length, 0);
    assert.equal(body1.directories[0].name, 'folder_0000');
    assert.equal(body1.directories[19].name, 'folder_0019');

    d1.resetMetrics();
    const res2 = await onRequestGet({
      request: makeAuthRequest('prefix=mix%2F&page=2&limit=20'),
      env,
    });
    const body2 = await res2.json();
    const { roundTrips, rowsRead } = d1.getMetrics();
    assert.equal(roundTrips, 1);
    assert.equal(rowsRead, 21);
    assert.equal(body2.currentPage, 2);
    assert.equal(body2.totalPages, 2);
    assert.equal(body2.totalItems, 40);
    assert.equal(body2.directories.length, 5);
    assert.equal(body2.files.length, 15);
    assert.equal(body2.directories[0].name, 'folder_0020');
    assert.equal(body2.directories[4].name, 'folder_0024');
    assert.equal(body2.files[0].name, 'file_0000.pdf');
    assert.equal(body2.files[14].name, 'file_0014.pdf');

    // Verify directory objects omit size, uploaded, contentType
    for (const dir of body2.directories) {
      assert.deepEqual(Object.keys(dir).sort(), ['isDirectory', 'key', 'name']);
      assert.equal(dir.isDirectory, true);
    }
    // Verify file objects keep all expected fields
    for (const file of body2.files) {
      assert.deepEqual(Object.keys(file).sort(), [
        'contentType',
        'downloads',
        'isDirectory',
        'key',
        'name',
        'size',
        'uploaded',
      ]);
      assert.equal(file.isDirectory, false);
    }
  } finally {
    db.close();
  }
});

test('validates page and limit query parameters within safe positive bounds', async () => {
  const db = createSeededDb(5, 120, 'bounds/');
  try {
    const d1 = createD1Adapter(db);
    const env = { AUTH_PASSWORD: 'test-pass', DB: d1 };

    // page <= 0 and limit <= 0 fall back to defaults (page=1, limit=20)
    const resNeg = await onRequestGet({
      request: makeAuthRequest('prefix=bounds%2F&page=-3&limit=0'),
      env,
    });
    const bodyNeg = await resNeg.json();
    assert.equal(bodyNeg.currentPage, 1);
    assert.equal(bodyNeg.limit, 20);
    assert.equal(bodyNeg.directories.length + bodyNeg.files.length, 20);

    // Non-numeric page and limit fall back to defaults
    const resNaN = await onRequestGet({
      request: makeAuthRequest('prefix=bounds%2F&page=abc&limit=xyz'),
      env,
    });
    const bodyNaN = await resNaN.json();
    assert.equal(bodyNaN.currentPage, 1);
    assert.equal(bodyNaN.limit, 20);

    // Oversized limit is clamped to MAX_PAGE_SIZE (100)
    d1.resetMetrics();
    const resMax = await onRequestGet({
      request: makeAuthRequest('prefix=bounds%2F&page=1&limit=9999'),
      env,
    });
    const bodyMax = await resMax.json();
    assert.equal(bodyMax.limit, 100);
    assert.equal(bodyMax.directories.length + bodyMax.files.length, 100);
    assert.ok(d1.getMetrics().rowsRead <= 101);
  } finally {
    db.close();
  }
});
