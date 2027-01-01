import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.js';
import {
  generateSignedToken,
  getSigningSecret,
  parseExpiresIn,
  parseExpiresTimestamp,
  verifySignature,
} from '../functions/api/_signing.js';

const CANARY_KEY = 'canary.txt';
const CANARY_BODY = 'top-secret-canary-bytes';

function createMockR2(store = { [CANARY_KEY]: CANARY_BODY }) {
  const calls = { head: [], get: [] };
  return {
    calls,
    bucket: {
      async head(key) {
        calls.head.push(key);
        if (!(key in store)) return null;
        return { key, size: store[key].length };
      },
      async get(key) {
        calls.get.push(key);
        if (!(key in store)) return null;
        const content = store[key];
        return {
          key,
          body: content,
          httpEtag: '"mock-etag"',
          writeHttpMetadata(headers) {
            headers.set('content-type', 'text/plain');
          },
          async text() {
            return content;
          },
        };
      },
    },
  };
}

function createMockDB(files = []) {
  const calls = [];
  return {
    calls,
    db: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async all() {
                calls.push({ sql, args });
                return { results: files.map((key) => ({ key })) };
              },
              async run() {
                calls.push({ sql, args });
                return { success: true };
              },
            };
          },
        };
      },
    },
  };
}

const mockAssets = {
  async fetch() {
    return new Response('asset', { status: 200 });
  },
};

const mockCtx = {
  waitUntil() {},
  passThroughOnException() {},
};

async function computeHmacBase64Url(secret, payload) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

test('Case 1: unset or blank PREVIEW_SECRET fails closed with 500 on forged default-secret download URLs (query and path)', async () => {
  const forgedToken = await computeHmacBase64Url('default-secret', `${CANARY_KEY}:NaN`);
  const futureExpires = String(Date.now() + 60_000);
  const forgedFutureToken = await computeHmacBase64Url(
    'default-secret',
    `${CANARY_KEY}:${futureExpires}`
  );

  for (const secretValue of [undefined, '', '   ']) {
    const { bucket: mockR2, calls } = createMockR2();
    const env = {
      AUTH_PASSWORD: 'test-auth-password',
      R2_bucket: mockR2,
      ASSETS: mockAssets,
      ...(secretValue !== undefined ? { PREVIEW_SECRET: secretValue } : {}),
    };

    const resQueryNaN = await worker.fetch(
      new Request(
        `https://local.test/api/download/${CANARY_KEY}?token=${forgedToken}&expires=NaN`
      ),
      env,
      mockCtx
    );
    assert.equal(resQueryNaN.status, 500);
    assert.deepEqual(await resQueryNaN.json(), {
      success: false,
      error: 'Server configuration error',
    });

    const resQueryValidExpiry = await worker.fetch(
      new Request(
        `https://local.test/api/download/${CANARY_KEY}?token=${forgedFutureToken}&expires=${futureExpires}`
      ),
      env,
      mockCtx
    );
    assert.equal(resQueryValidExpiry.status, 500);

    const resPath = await worker.fetch(
      new Request(
        `https://local.test/api/download/${forgedFutureToken}/${futureExpires}/${CANARY_KEY}`
      ),
      env,
      mockCtx
    );
    assert.equal(resPath.status, 500);

    assert.deepEqual(calls.get, []);
    assert.deepEqual(calls.head, []);
  }
});

test('Case 2: /api/preview rejects invalid expiresIn values with HTTP 400 and never mints expires=NaN', async () => {
  const invalidValues = ['never', 'NaN', '0', '-1', '-300', '86401', '1.5', '', '300abc', '1e3', ' 300 '];

  for (const expiresIn of invalidValues) {
    const { bucket: mockR2, calls } = createMockR2();
    const res = await worker.fetch(
      new Request(
        `https://local.test/api/preview?key=${CANARY_KEY}&expiresIn=${encodeURIComponent(expiresIn)}`,
        {
          headers: { Authorization: 'Bearer test-auth-password' },
        }
      ),
      {
        AUTH_PASSWORD: 'test-auth-password',
        PREVIEW_SECRET: 'strong-secret',
        R2_bucket: mockR2,
        ASSETS: mockAssets,
      },
      mockCtx
    );

    assert.equal(res.status, 400, `Expected 400 for expiresIn=${JSON.stringify(expiresIn)}`);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.url, undefined);
    assert.deepEqual(calls.head, []);
    assert.deepEqual(calls.get, []);
  }
});

test('/api/download rejects expires=NaN, non-numeric, zero, negative, and expired timestamps with 401 even when HMAC matches', async () => {
  const secret = 'strong-secret';
  const expiredTs = String(Date.now() - 10_000);
  const badExpiresList = ['NaN', 'Infinity', '0', '-100', `${Date.now() + 60_000}abc`, '1.5', expiredTs];

  for (const badExpires of badExpiresList) {
    const { bucket: mockR2, calls } = createMockR2();
    const matchingSig = await computeHmacBase64Url(secret, `${CANARY_KEY}:${badExpires}`);
    const env = {
      AUTH_PASSWORD: 'test-auth-password',
      PREVIEW_SECRET: secret,
      R2_bucket: mockR2,
      ASSETS: mockAssets,
    };

    const resQuery = await worker.fetch(
      new Request(
        `https://local.test/api/download/${CANARY_KEY}?token=${matchingSig}&expires=${encodeURIComponent(badExpires)}`
      ),
      env,
      mockCtx
    );
    assert.equal(resQuery.status, 401, `Expected 401 for query expires=${badExpires}`);

    const resPath = await worker.fetch(
      new Request(
        `https://local.test/api/download/${matchingSig}/${encodeURIComponent(badExpires)}/${CANARY_KEY}`
      ),
      env,
      mockCtx
    );
    assert.equal(resPath.status, 401, `Expected 401 for path expires=${badExpires}`);

    assert.deepEqual(calls.get, []);
  }
});

test('/api/preview and /api/batch-download fail closed with 500 when PREVIEW_SECRET is unset or blank', async () => {
  for (const secretValue of [undefined, '', '   ']) {
    const { bucket: mockR2, calls: r2Calls } = createMockR2();
    const { db: mockDB, calls: dbCalls } = createMockDB([CANARY_KEY]);
    const env = {
      AUTH_PASSWORD: 'test-auth-password',
      R2_bucket: mockR2,
      DB: mockDB,
      ASSETS: mockAssets,
      ...(secretValue !== undefined ? { PREVIEW_SECRET: secretValue } : {}),
    };

    const previewRes = await worker.fetch(
      new Request(`https://local.test/api/preview?key=${CANARY_KEY}&expiresIn=300`, {
        headers: { Authorization: 'Bearer test-auth-password' },
      }),
      env,
      mockCtx
    );
    assert.equal(previewRes.status, 500);
    assert.deepEqual(await previewRes.json(), {
      success: false,
      error: 'Server configuration error',
    });

    const batchRes = await worker.fetch(
      new Request('https://local.test/api/batch-download', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-auth-password',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ keys: [CANARY_KEY] }),
      }),
      env,
      mockCtx
    );
    assert.equal(batchRes.status, 500);
    assert.deepEqual(await batchRes.json(), {
      success: false,
      error: 'Server configuration error',
    });

    assert.deepEqual(r2Calls.head, []);
    assert.deepEqual(r2Calls.get, []);
    assert.deepEqual(dbCalls, []);
  }
});

test('valid signed URLs from /api/preview (query + office) and /api/batch-download succeed end-to-end', async () => {
  const { bucket: mockR2 } = createMockR2({
    'docs/report.pdf': 'pdf-content',
    'docs/slides.pptx': 'pptx-content',
  });
  const { db: mockDB } = createMockDB(['docs/report.pdf']);
  const env = {
    AUTH_PASSWORD: 'test-auth-password',
    PREVIEW_SECRET: 'strong-secret',
    R2_bucket: mockR2,
    DB: mockDB,
    ASSETS: mockAssets,
  };

  // Query-based preview URL with max TTL 86400
  const previewRes = await worker.fetch(
    new Request('https://local.test/api/preview?key=docs/report.pdf&expiresIn=86400&inline=true', {
      headers: { Authorization: 'Bearer test-auth-password' },
    }),
    env,
    mockCtx
  );
  assert.equal(previewRes.status, 200);
  const { url: queryUrl } = await previewRes.json();
  const dl1 = await worker.fetch(new Request(queryUrl), env, mockCtx);
  assert.equal(dl1.status, 200);
  assert.equal(await dl1.text(), 'pdf-content');

  // Path-based Office preview URL
  const officeRes = await worker.fetch(
    new Request('https://local.test/api/preview?key=docs/slides.pptx&office=true&expiresIn=1', {
      headers: { Authorization: 'Bearer test-auth-password' },
    }),
    env,
    mockCtx
  );
  assert.equal(officeRes.status, 200);
  const { url: officeUrl } = await officeRes.json();
  const dl2 = await worker.fetch(new Request(officeUrl), env, mockCtx);
  assert.equal(dl2.status, 200);
  assert.equal(await dl2.text(), 'pptx-content');

  // Batch download URL
  const batchRes = await worker.fetch(
    new Request('https://local.test/api/batch-download', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-auth-password',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ keys: ['docs/report.pdf'] }),
    }),
    env,
    mockCtx
  );
  assert.equal(batchRes.status, 200);
  const batchBody = await batchRes.json();
  assert.equal(batchBody.success, true);
  assert.equal(batchBody.files.length, 1);
  const dl3 = await worker.fetch(
    new Request(`https://local.test${batchBody.files[0].urlPath}`),
    env,
    mockCtx
  );
  assert.equal(dl3.status, 200);
  assert.equal(await dl3.text(), 'pdf-content');
});

test('download auth failure logs do not leak signatures, tokens, or secrets', async () => {
  const { bucket: mockR2 } = createMockR2();
  const secret = 'super-sensitive-secret-value';
  const badToken = 'forged-signature-token-value-123456789012345';
  const expires = String(Date.now() + 60_000);
  const logged = [];
  const origError = console.error;
  console.error = (...args) => logged.push(args.join(' '));

  try {
    const env = {
      AUTH_PASSWORD: 'test-auth-password',
      PREVIEW_SECRET: secret,
      R2_bucket: mockR2,
      ASSETS: mockAssets,
    };

    const res1 = await worker.fetch(
      new Request(`https://local.test/api/download/${CANARY_KEY}?token=${badToken}&expires=${expires}`),
      env,
      mockCtx
    );
    assert.equal(res1.status, 401);

    const res2 = await worker.fetch(
      new Request(`https://local.test/api/download/${badToken}/${expires}/${CANARY_KEY}`),
      env,
      mockCtx
    );
    assert.equal(res2.status, 401);
  } finally {
    console.error = origError;
  }

  assert.ok(logged.length >= 2);
  for (const line of logged) {
    assert.ok(!line.includes(secret), 'Error log must not contain signing secret');
    assert.ok(!line.includes(badToken), 'Error log must not contain signature/token');
  }
});

test('unit tests for _signing.js helpers and verifySignature edge cases', async () => {
  assert.equal(getSigningSecret({}), null);
  assert.equal(getSigningSecret({ PREVIEW_SECRET: '' }), null);
  assert.equal(getSigningSecret({ PREVIEW_SECRET: '   ' }), null);
  assert.equal(getSigningSecret({ PREVIEW_SECRET: 'valid' }), 'valid');

  assert.deepEqual(parseExpiresIn(null), { valid: true, value: 300 });
  assert.deepEqual(parseExpiresIn(undefined), { valid: true, value: 300 });
  assert.deepEqual(parseExpiresIn('1'), { valid: true, value: 1 });
  assert.deepEqual(parseExpiresIn('86400'), { valid: true, value: 86400 });
  assert.equal(parseExpiresIn('0').valid, false);
  assert.equal(parseExpiresIn('86401').valid, false);
  assert.equal(parseExpiresIn('never').valid, false);

  assert.equal(parseExpiresTimestamp('NaN'), null);
  assert.equal(parseExpiresTimestamp('0'), null);
  assert.equal(parseExpiresTimestamp('-5'), null);
  assert.equal(parseExpiresTimestamp('12345'), 12345);

  const { token, expires } = await generateSignedToken('file.txt', 'my-secret', 60);
  assert.equal(await verifySignature(token, 'file.txt', String(expires), 'my-secret'), true);
  assert.equal(await verifySignature(token, 'other.txt', String(expires), 'my-secret'), false);
  assert.equal(await verifySignature(token, 'file.txt', String(expires), 'wrong-secret'), false);
  assert.equal(await verifySignature('not!valid!base64url', 'file.txt', String(expires), 'my-secret'), false);
  assert.equal(await verifySignature(token.slice(0, -1), 'file.txt', String(expires), 'my-secret'), false);
  assert.equal(await verifySignature(token, 'file.txt', String(expires), ''), false);
});
