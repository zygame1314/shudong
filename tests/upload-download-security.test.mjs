import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import worker from '../worker.js';
import {
  DEFAULT_BINARY_MIME,
  INLINE_SANDBOX_CSP,
  resolveDownloadHeadersPolicy,
  validateAndCanonicalizeUpload,
} from '../functions/api/_mime.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function createMockR2(initialObjects = {}) {
  const store = new Map();
  for (const [key, entry] of Object.entries(initialObjects)) {
    const body = typeof entry.body === 'string' ? new TextEncoder().encode(entry.body) : entry.body;
    store.set(key, {
      body: new Uint8Array(body),
      httpMetadata: { ...(entry.httpMetadata || {}) },
      httpEtag: entry.httpEtag || '"mock-etag"',
    });
  }

  const calls = { put: [], head: [], get: [] };

  return {
    store,
    calls,
    bucket: {
      async put(key, value, options = {}) {
        calls.put.push({ key, options });
        const bytes =
          value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : value instanceof Uint8Array
              ? new Uint8Array(value)
              : new TextEncoder().encode(String(value));
        const record = {
          body: bytes,
          httpMetadata: { ...(options.httpMetadata || {}) },
          httpEtag: '"uploaded-etag"',
        };
        store.set(key, record);
        return { key, size: bytes.byteLength, httpMetadata: record.httpMetadata };
      },
      async head(key) {
        calls.head.push(key);
        const record = store.get(key);
        if (!record) return null;
        return {
          key,
          size: record.body.byteLength,
          httpMetadata: { ...record.httpMetadata },
          httpEtag: record.httpEtag,
        };
      },
      async get(key) {
        calls.get.push(key);
        const record = store.get(key);
        if (!record) return null;
        return {
          key,
          body: record.body,
          httpEtag: record.httpEtag,
          httpMetadata: { ...record.httpMetadata },
          writeHttpMetadata(headers) {
            if (record.httpMetadata.contentType !== undefined) {
              headers.set('content-type', record.httpMetadata.contentType);
            }
            if (record.httpMetadata.contentDisposition !== undefined) {
              headers.set('content-disposition', record.httpMetadata.contentDisposition);
            }
          },
          async text() {
            return new TextDecoder().decode(record.body);
          },
        };
      },
    },
  };
}

function createMockDB() {
  const insertedFiles = [];
  const queries = [];

  return {
    insertedFiles,
    queries,
    db: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                queries.push({ sql, args, op: 'first' });
                return null;
              },
              async run() {
                queries.push({ sql, args, op: 'run' });
                if (sql.includes('INSERT INTO files')) {
                  insertedFiles.push({
                    key: args[0],
                    name: args[1],
                    size: args[2],
                    uploaded: args[3],
                    contentType: args[4],
                    parent_path: args[5],
                    is_directory: args[6],
                  });
                }
                return { success: true };
              },
            };
          },
        };
      },
    },
  };
}

function createWorkerCtx() {
  const pending = [];
  return {
    pending,
    ctx: {
      waitUntil(promise) {
        pending.push(Promise.resolve(promise));
      },
      passThroughOnException() {},
    },
    async flush() {
      await Promise.all(pending);
    },
  };
}

function createEnv(r2Bucket, db) {
  return {
    AUTH_PASSWORD: 'test-password',
    PREVIEW_SECRET: 'test-signing-secret',
    CDN_DOMAIN: 'shudong.zygame1314.com',
    R2_bucket: r2Bucket,
    DB: db,
    ASSETS: {
      async fetch() {
        return new Response('asset', { status: 200 });
      },
    },
  };
}

test('POST /api/upload rejects HTML payload disguised as probe.pdf with text/html MIME', async () => {
  const { bucket, calls } = createMockR2();
  const { db, insertedFiles } = createMockDB();
  const { ctx, flush } = createWorkerCtx();
  const env = createEnv(bucket, db);

  const form = new FormData();
  form.append(
    'file',
    new File(
      ['<!doctype html><html><body><div id="inert-probe">inert</div></body></html>'],
      'probe.pdf',
      { type: 'text/html' }
    )
  );
  form.append('password', 'test-password');

  const uploadRes = await worker.fetch(
    new Request('https://shudong.zygame1314.com/api/upload', {
      method: 'POST',
      body: form,
    }),
    env,
    ctx
  );
  await flush();

  assert.equal(uploadRes.status, 415);
  const body = await uploadRes.json();
  assert.equal(body.success, false);
  assert.equal(calls.put.length, 0);
  assert.equal(insertedFiles.length, 0);
});

test('POST /api/upload rejects HTML payload disguised as probe.pdf even when client spoofs application/pdf', async () => {
  const { bucket, calls } = createMockR2();
  const { db, insertedFiles } = createMockDB();
  const { ctx, flush } = createWorkerCtx();
  const env = createEnv(bucket, db);

  const form = new FormData();
  form.append(
    'file',
    new File(
      ['<!doctype html><html><body><script>alert(1)</script></body></html>'],
      'probe.pdf',
      { type: 'application/pdf' }
    )
  );
  form.append('password', 'test-password');

  const uploadRes = await worker.fetch(
    new Request('https://shudong.zygame1314.com/api/upload', {
      method: 'POST',
      body: form,
    }),
    env,
    ctx
  );
  await flush();

  assert.equal(uploadRes.status, 400);
  const body = await uploadRes.json();
  assert.equal(body.success, false);
  assert.equal(calls.put.length, 0);
  assert.equal(insertedFiles.length, 0);
});

test('POST /api/upload rejects dangerous active web MIME types and extensions', async () => {
  const cases = [
    { name: 'page.html', type: 'text/html', content: '<html></html>' },
    { name: 'page.htm', type: 'text/html; charset=utf-8', content: '<html></html>' },
    { name: 'doc.xhtml', type: 'application/xhtml+xml', content: '<html xmlns="http://www.w3.org/1999/xhtml"/>' },
    { name: 'vector.svg', type: 'image/svg+xml', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
    { name: 'vector-no-mime.svg', type: '', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
    { name: 'script.js', type: 'text/javascript', content: 'console.log(1);' },
    { name: 'app.js', type: 'application/javascript', content: 'console.log(1);' },
  ];

  for (const item of cases) {
    const { bucket, calls } = createMockR2();
    const { db } = createMockDB();
    const { ctx } = createWorkerCtx();
    const env = createEnv(bucket, db);

    const form = new FormData();
    form.append('file', new File([item.content], item.name, { type: item.type }));
    form.append('password', 'test-password');

    const res = await worker.fetch(
      new Request('https://shudong.zygame1314.com/api/upload', {
        method: 'POST',
        body: form,
      }),
      env,
      ctx
    );

    assert.equal(res.status, 415, `Expected 415 for ${item.name} (${item.type})`);
    assert.equal(calls.put.length, 0);
  }
});

test('POST /api/upload coerces non-allowlisted extensions to application/octet-stream', async () => {
  const { bucket, store } = createMockR2();
  const { db, insertedFiles } = createMockDB();
  const { ctx, flush } = createWorkerCtx();
  const env = createEnv(bucket, db);

  const form = new FormData();
  form.append(
    'file',
    new File(['>seq1\nATGCGTACGT\n'], 'bio/sequence.fasta', { type: 'text/x-custom-bio' })
  );
  form.append('password', 'test-password');

  const res = await worker.fetch(
    new Request('https://shudong.zygame1314.com/api/upload', {
      method: 'POST',
      body: form,
    }),
    env,
    ctx
  );
  await flush();

  assert.equal(res.status, 200);
  assert.equal(store.get('bio/sequence.fasta').httpMetadata.contentType, DEFAULT_BINARY_MIME);
  const fileRecord = insertedFiles.find((f) => f.key === 'bio/sequence.fasta');
  assert.ok(fileRecord);
  assert.equal(fileRecord.contentType, DEFAULT_BINARY_MIME);
});

test('Valid PDF and PNG uploads succeed and serve inline with nosniff and sandbox CSP', async () => {
  const { bucket, store } = createMockR2();
  const { db, insertedFiles } = createMockDB();
  const { ctx, flush } = createWorkerCtx();
  const env = createEnv(bucket, db);

  const validPdfBytes = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
  const validPngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

  for (const sample of [
    { name: 'docs/lecture.pdf', bytes: validPdfBytes, clientType: '', expectedMime: 'application/pdf' },
    { name: 'images/cell.png', bytes: validPngBytes, clientType: 'application/octet-stream', expectedMime: 'image/png' },
  ]) {
    const form = new FormData();
    form.append('file', new File([sample.bytes], sample.name, { type: sample.clientType }));
    form.append('password', 'test-password');

    const uploadRes = await worker.fetch(
      new Request('https://shudong.zygame1314.com/api/upload', {
        method: 'POST',
        body: form,
      }),
      env,
      ctx
    );
    await flush();

    assert.equal(uploadRes.status, 200);
    assert.equal(store.get(sample.name).httpMetadata.contentType, sample.expectedMime);
    assert.equal(
      insertedFiles.find((f) => f.key === sample.name)?.contentType,
      sample.expectedMime
    );

    const previewRes = await worker.fetch(
      new Request(
        `https://shudong.zygame1314.com/api/preview?key=${encodeURIComponent(sample.name)}&inline=true`,
        { headers: { Authorization: 'Bearer test-password' } }
      ),
      env,
      ctx
    );
    assert.equal(previewRes.status, 200);
    const previewData = await previewRes.json();
    assert.equal(previewData.success, true);
    assert.equal(previewData.contentType, sample.expectedMime);

    const downloadRes = await worker.fetch(new Request(previewData.url), env, ctx);
    assert.equal(downloadRes.status, 200);
    assert.equal(downloadRes.headers.get('Content-Type'), sample.expectedMime);
    assert.equal(downloadRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(downloadRes.headers.get('Content-Security-Policy'), INLINE_SANDBOX_CSP);
    assert.match(downloadRes.headers.get('Content-Disposition'), /^inline; filename\*=UTF-8''/);
  }
});

test('Legacy/poisoned R2 objects with dangerous contentType are forced to attachment + octet-stream + nosniff + sandbox CSP even with inline=true', async () => {
  const { bucket } = createMockR2({
    'legacy/probe.pdf': {
      body: '<!doctype html><html><body><div id="inert-probe">inert</div></body></html>',
      httpMetadata: { contentType: 'text/html; charset=utf-8' },
    },
    'legacy/diagram.svg': {
      body: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
      httpMetadata: { contentType: 'image/svg+xml' },
    },
    'legacy/app.js': {
      body: 'alert(1)',
      httpMetadata: { contentType: 'application/javascript' },
    },
    'legacy/doc.xhtml': {
      body: '<html xmlns="http://www.w3.org/1999/xhtml"></html>',
      httpMetadata: { contentType: 'application/xhtml+xml' },
    },
  });
  const { db } = createMockDB();
  const { ctx } = createWorkerCtx();
  const env = createEnv(bucket, db);

  for (const key of ['legacy/probe.pdf', 'legacy/diagram.svg', 'legacy/app.js', 'legacy/doc.xhtml']) {
    const previewRes = await worker.fetch(
      new Request(
        `https://shudong.zygame1314.com/api/preview?key=${encodeURIComponent(key)}&inline=true`,
        { headers: { Authorization: 'Bearer test-password' } }
      ),
      env,
      ctx
    );
    assert.equal(previewRes.status, 200);
    const previewData = await previewRes.json();
    assert.equal(previewData.contentType, DEFAULT_BINARY_MIME);

    const downloadRes = await worker.fetch(new Request(previewData.url), env, ctx);
    assert.equal(downloadRes.status, 200);
    assert.equal(downloadRes.headers.get('Content-Type'), DEFAULT_BINARY_MIME);
    assert.equal(downloadRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(downloadRes.headers.get('Content-Security-Policy'), INLINE_SANDBOX_CSP);
    assert.match(downloadRes.headers.get('Content-Disposition'), /^attachment; filename\*=UTF-8''/);
  }
});

test('Non-inline downloads and Office preview downloads force attachment and nosniff', async () => {
  const { bucket } = createMockR2({
    'docs/report.pdf': {
      body: '%PDF-1.7\n%%EOF\n',
      httpMetadata: { contentType: 'application/pdf' },
    },
    'docs/slides.pptx': {
      body: 'PK\x03\x04pptx',
      httpMetadata: {
        contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      },
    },
  });
  const { db } = createMockDB();
  const { ctx } = createWorkerCtx();
  const env = createEnv(bucket, db);

  const dlPdfPreview = await worker.fetch(
    new Request('https://shudong.zygame1314.com/api/preview?key=docs/report.pdf', {
      headers: { Authorization: 'Bearer test-password' },
    }),
    env,
    ctx
  );
  const { url: pdfDownloadUrl } = await dlPdfPreview.json();
  const pdfRes = await worker.fetch(new Request(pdfDownloadUrl), env, ctx);
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get('Content-Type'), 'application/pdf');
  assert.equal(pdfRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.match(pdfRes.headers.get('Content-Disposition'), /^attachment; filename\*=UTF-8''/);

  const officePreview = await worker.fetch(
    new Request('https://shudong.zygame1314.com/api/preview?key=docs/slides.pptx&office=true', {
      headers: { Authorization: 'Bearer test-password' },
    }),
    env,
    ctx
  );
  const { url: officeDownloadUrl } = await officePreview.json();
  const officeRes = await worker.fetch(new Request(officeDownloadUrl), env, ctx);
  assert.equal(officeRes.status, 200);
  assert.equal(officeRes.headers.get('Content-Type'), DEFAULT_BINARY_MIME);
  assert.equal(officeRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.match(officeRes.headers.get('Content-Disposition'), /^attachment; filename\*=UTF-8''/);
});

test('Unit tests for _mime.js helpers', () => {
  assert.equal(
    validateAndCanonicalizeUpload('photo.jpg', 'image/jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))
      .contentType,
    'image/jpeg'
  );
  assert.equal(
    validateAndCanonicalizeUpload('fake.jpg', 'image/jpeg', new TextEncoder().encode('<html></html>')).ok,
    false
  );
  assert.deepEqual(resolveDownloadHeadersPolicy('video/mp4', true), {
    contentType: 'video/mp4',
    disposition: 'inline',
    contentSecurityPolicy: INLINE_SANDBOX_CSP,
    xContentTypeOptions: 'nosniff',
  });
  assert.deepEqual(resolveDownloadHeadersPolicy('audio/mpeg', true), {
    contentType: 'audio/mpeg',
    disposition: 'inline',
    contentSecurityPolicy: INLINE_SANDBOX_CSP,
    xContentTypeOptions: 'nosniff',
  });
  assert.deepEqual(resolveDownloadHeadersPolicy('image/svg+xml', true), {
    contentType: DEFAULT_BINARY_MIME,
    disposition: 'attachment',
    contentSecurityPolicy: INLINE_SANDBOX_CSP,
    xContentTypeOptions: 'nosniff',
  });
});

test('Frontend previewFile excludes svg from inline preview and preserves sandbox for non-PDF responses', async () => {
  const scriptSource = await fs.readFile(path.join(REPO_ROOT, 'script.js'), 'utf8');
  const startIdx = scriptSource.indexOf('async function previewFile(');
  const endIdx = scriptSource.indexOf('function showConfirmation(');
  assert.ok(startIdx !== -1 && endIdx > startIdx, 'Could not locate previewFile in script.js');
  const previewFnSource = scriptSource.slice(startIdx, endIdx);

  function createHarness({ userAgent = 'Mozilla/5.0 (X11; Linux x86_64)', fetchImpl }) {
    const notifications = [];
    const openedUrls = [];
    const fetchCalls = [];
    const attrs = new Map([['sandbox', '']]);

    const previewLoader = { style: { display: 'none', pointerEvents: '' } };
    const previewIframe = {
      src: '',
      style: { display: 'none' },
      parentElement: { appendChild() {} },
      setAttribute(k, v) {
        attrs.set(k, v);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
    };
    const previewModal = {
      classList: {
        classes: new Set(),
        add(c) {
          this.classes.add(c);
        },
        remove(c) {
          this.classes.delete(c);
        },
      },
      querySelector(sel) {
        if (sel === '.preview-loader') return previewLoader;
        return null;
      },
    };
    const previewTitle = { textContent: '' };

    const context = {
      URL,
      API_BASE_URL: 'https://shudong.zygame1314.com',
      navigator: { userAgent },
      window: {
        open(...args) {
          openedUrls.push(args);
        },
      },
      document: {
        createElement() {
          return { style: {}, appendChild() {} };
        },
      },
      previewModal,
      previewTitle,
      previewIframe,
      getAuthPassword: () => 'test-password',
      showNotification: (msg, type) => notifications.push({ msg, type }),
      fetch: async (url, init) => {
        fetchCalls.push({ url, init });
        return fetchImpl(url, init);
      },
      console,
    };

    vm.runInNewContext(`${previewFnSource}\nthis.previewFile = previewFile;`, context);
    return { previewFile: context.previewFile, previewIframe, notifications, openedUrls, fetchCalls };
  }

  // 1. SVG must NOT be requested with inline=true
  {
    const h = createHarness({
      fetchImpl: async () => {
        throw new Error('fetch should not be called for svg');
      },
    });
    await h.previewFile('icons/logo.svg', 'logo.svg', 1024);
    assert.equal(h.fetchCalls.length, 0);
    assert.ok(h.notifications.some((n) => n.msg.includes('不支持预览')));
    assert.equal(h.previewIframe.getAttribute('sandbox'), '');
  }

  // 2. Spoofed .pdf returning application/octet-stream must NOT strip sandbox or open new tab
  {
    const h = createHarness({
      fetchImpl: async () => ({
        ok: true,
        async json() {
          return {
            success: true,
            url: 'https://shudong.zygame1314.com/api/download/probe.pdf?token=abc&expires=9999999999999&inline=true',
            contentType: 'application/octet-stream',
          };
        },
      }),
    });
    await h.previewFile('probe.pdf', 'probe.pdf', 1024);
    assert.equal(h.previewIframe.getAttribute('sandbox'), '');
    assert.equal(h.previewIframe.src, '');
    assert.equal(h.openedUrls.length, 0);
    assert.ok(h.notifications.some((n) => n.msg.includes('无法作为 PDF 安全预览')));
  }

  // 3. Verified application/pdf loads in iframe on desktop and opens with noopener,noreferrer on mobile
  {
    const pdfUrl =
      'https://shudong.zygame1314.com/api/download/lecture.pdf?token=abc&expires=9999999999999&inline=true';
    const desktop = createHarness({
      fetchImpl: async () => ({
        ok: true,
        async json() {
          return { success: true, url: pdfUrl, contentType: 'application/pdf' };
        },
      }),
    });
    await desktop.previewFile('lecture.pdf', 'lecture.pdf', 2048);
    assert.equal(desktop.previewIframe.hasAttribute('sandbox'), false);
    assert.equal(desktop.previewIframe.src, pdfUrl);

    const mobile = createHarness({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
      fetchImpl: async () => ({
        ok: true,
        async json() {
          return { success: true, url: pdfUrl, contentType: 'application/pdf' };
        },
      }),
    });
    await mobile.previewFile('lecture.pdf', 'lecture.pdf', 2048);
    assert.deepEqual(mobile.openedUrls, [[pdfUrl, '_blank', 'noopener,noreferrer']]);
  }
});
