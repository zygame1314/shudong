import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../functions/api/preview.js';
import worker from '../worker.js';

function createMockR2(store = {}, options = {}) {
  const calls = { head: [], get: [] };

  return {
    calls,
    bucket: {
      async head(key) {
        calls.head.push(key);
        if (options.headError) {
          throw options.headError;
        }
        if (!(key in store)) {
          return null;
        }
        return { key, size: store[key].length };
      },
      async get(key) {
        calls.get.push(key);
        if (options.getError) {
          throw options.getError;
        }
        if (!(key in store)) {
          return null;
        }
        const content = store[key];
        return {
          key,
          body: content,
          httpEtag: '"mock-etag"',
          writeHttpMetadata(headers) {
            headers.set('content-type', 'application/octet-stream');
          },
          async text() {
            return content;
          },
        };
      },
    },
  };
}

function createPreviewRequest(query, password = 'test-password') {
  return new Request(`https://example.com/api/preview?${query}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${password}`,
    },
  });
}

test('non-text preview/download request calls R2 head once and never calls get', async () => {
  const { bucket, calls } = createMockR2({ 'docs/sample.pdf': 'pdf-bytes' });
  const env = {
    AUTH_PASSWORD: 'test-password',
    PREVIEW_SECRET: 'test-secret',
    R2_bucket: bucket,
  };

  const response = await onRequest({
    request: createPreviewRequest('key=docs/sample.pdf&expiresIn=86400'),
    env,
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
  const data = await response.json();
  assert.equal(data.success, true);
  assert.match(data.url, /^https:\/\/example\.com\/api\/download\/docs%2Fsample\.pdf\?token=.+&expires=\d+$/);
  assert.deepEqual(calls.head, ['docs/sample.pdf']);
  assert.deepEqual(calls.get, []);
});

test('non-text inline and office preview requests preserve URL formats and only call R2 head', async () => {
  const { bucket, calls } = createMockR2({
    'media/photo.png': 'png-bytes',
    'docs/slides.pptx': 'pptx-bytes',
  });
  const env = {
    AUTH_PASSWORD: 'test-password',
    PREVIEW_SECRET: 'test-secret',
    CDN_DOMAIN: 'cdn.example.com',
    R2_bucket: bucket,
  };

  const inlineRes = await onRequest({
    request: createPreviewRequest('key=media/photo.png&inline=true'),
    env,
  });
  assert.equal(inlineRes.status, 200);
  const inlineData = await inlineRes.json();
  assert.equal(inlineData.success, true);
  assert.match(
    inlineData.url,
    /^https:\/\/cdn\.example\.com\/api\/download\/media%2Fphoto\.png\?token=.+&expires=\d+&inline=true$/
  );

  const officeRes = await onRequest({
    request: createPreviewRequest('key=docs/slides.pptx&office=true'),
    env,
  });
  assert.equal(officeRes.status, 200);
  const officeData = await officeRes.json();
  assert.equal(officeData.success, true);
  assert.match(
    officeData.url,
    /^https:\/\/cdn\.example\.com\/api\/download\/[^/]+\/\d+\/docs%2Fslides\.pptx$/
  );

  assert.deepEqual(calls.head, ['media/photo.png', 'docs/slides.pptx']);
  assert.deepEqual(calls.get, []);
});

test('text preview request calls R2 get once, never calls head, and returns text content', async () => {
  const { bucket, calls } = createMockR2({ 'notes/readme.txt': 'hello world' });
  const env = {
    AUTH_PASSWORD: 'test-password',
    PREVIEW_SECRET: 'test-secret',
    R2_bucket: bucket,
  };

  const response = await onRequest({
    request: createPreviewRequest('key=notes/readme.txt&type=text'),
    env,
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
  const data = await response.json();
  assert.deepEqual(data, { success: true, content: 'hello world' });
  assert.deepEqual(calls.get, ['notes/readme.txt']);
  assert.deepEqual(calls.head, []);
});

test('missing key returns 404 for both non-text and text requests', async () => {
  const { bucket, calls } = createMockR2({});
  const env = {
    AUTH_PASSWORD: 'test-password',
    PREVIEW_SECRET: 'test-secret',
    R2_bucket: bucket,
  };

  const nonTextRes = await onRequest({
    request: createPreviewRequest('key=missing.pdf'),
    env,
  });
  assert.equal(nonTextRes.status, 404);
  assert.equal(nonTextRes.headers.get('Access-Control-Allow-Origin'), '*');
  assert.deepEqual(await nonTextRes.json(), { success: false, error: 'File not found.' });

  const textRes = await onRequest({
    request: createPreviewRequest('key=missing.txt&type=text'),
    env,
  });
  assert.equal(textRes.status, 404);
  assert.equal(textRes.headers.get('Access-Control-Allow-Origin'), '*');
  assert.deepEqual(await textRes.json(), { success: false, error: 'File not found.' });

  assert.deepEqual(calls.head, ['missing.pdf']);
  assert.deepEqual(calls.get, ['missing.txt']);
});

test('returns 500 when R2 head rejects', async () => {
  const { bucket, calls } = createMockR2(
    { 'docs/sample.pdf': 'pdf-bytes' },
    { headError: new Error('R2 transient failure') }
  );
  const env = {
    AUTH_PASSWORD: 'test-password',
    PREVIEW_SECRET: 'test-secret',
    R2_bucket: bucket,
  };

  const response = await onRequest({
    request: createPreviewRequest('key=docs/sample.pdf'),
    env,
  });

  assert.equal(response.status, 500);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
  assert.deepEqual(await response.json(), {
    success: false,
    error: 'Failed to generate preview URL.',
  });
  assert.deepEqual(calls.head, ['docs/sample.pdf']);
  assert.deepEqual(calls.get, []);
});

test('full preview + download flow performs one R2 head and one R2 get per download', async () => {
  const { bucket, calls } = createMockR2({ 'docs/sample.pdf': 'pdf-bytes' });
  const env = {
    AUTH_PASSWORD: 'test-password',
    PREVIEW_SECRET: 'test-secret',
    R2_bucket: bucket,
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} };

  const previewRes = await worker.fetch(
    createPreviewRequest('key=docs/sample.pdf&expiresIn=86400'),
    env,
    ctx
  );
  assert.equal(previewRes.status, 200);
  const { url } = await previewRes.json();

  const downloadRes = await worker.fetch(new Request(url, { method: 'GET' }), env, ctx);
  assert.equal(downloadRes.status, 200);
  assert.equal(await downloadRes.text(), 'pdf-bytes');

  assert.deepEqual(calls.head, ['docs/sample.pdf']);
  assert.deepEqual(calls.get, ['docs/sample.pdf']);
});
