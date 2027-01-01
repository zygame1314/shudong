export const DEFAULT_EXPIRES_IN_SECONDS = 300;
export const BATCH_DEFAULT_EXPIRES_IN_SECONDS = 86400;
export const MIN_EXPIRES_IN_SECONDS = 1;
export const MAX_EXPIRES_IN_SECONDS = 86400;

const POSITIVE_INT_PATTERN = /^\d+$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const encoder = new TextEncoder();

export function getSigningSecret(env) {
  const secret = env?.PREVIEW_SECRET;
  if (typeof secret !== 'string' || secret.trim().length === 0) {
    return null;
  }
  return secret;
}

export function parseExpiresIn(
  rawValue,
  {
    defaultSeconds = DEFAULT_EXPIRES_IN_SECONDS,
    minSeconds = MIN_EXPIRES_IN_SECONDS,
    maxSeconds = MAX_EXPIRES_IN_SECONDS,
  } = {}
) {
  if (rawValue === null || rawValue === undefined) {
    return { valid: true, value: defaultSeconds };
  }
  if (typeof rawValue !== 'string' || !POSITIVE_INT_PATTERN.test(rawValue)) {
    return {
      valid: false,
      error: `Invalid expiresIn value. Must be an integer between ${minSeconds} and ${maxSeconds}.`,
    };
  }
  const parsed = Number(rawValue);
  if (!Number.isSafeInteger(parsed) || parsed < minSeconds || parsed > maxSeconds) {
    return {
      valid: false,
      error: `Invalid expiresIn value. Must be an integer between ${minSeconds} and ${maxSeconds}.`,
    };
  }
  return { valid: true, value: parsed };
}

export function parseExpiresTimestamp(rawExpires) {
  if (typeof rawExpires !== 'string' || !POSITIVE_INT_PATTERN.test(rawExpires)) {
    return null;
  }
  const expiresMs = Number(rawExpires);
  if (!Number.isSafeInteger(expiresMs) || expiresMs <= 0) {
    return null;
  }
  return expiresMs;
}

function bytesToBase64Url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

function base64UrlToBytes(value) {
  if (typeof value !== 'string' || !BASE64URL_PATTERN.test(value)) {
    return null;
  }
  const remainder = value.length % 4;
  if (remainder === 1) {
    return null;
  }
  const padded =
    value.replace(/-/g, '+').replace(/_/g, '/') +
    (remainder === 0 ? '' : '='.repeat(4 - remainder));
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret, usage) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage]
  );
}

export async function generateSignedToken(
  key,
  secret,
  expiresInSeconds = DEFAULT_EXPIRES_IN_SECONDS
) {
  if (typeof secret !== 'string' || secret.trim().length === 0) {
    throw new Error('PREVIEW_SECRET is not configured.');
  }
  if (
    typeof expiresInSeconds !== 'number' ||
    !Number.isSafeInteger(expiresInSeconds) ||
    expiresInSeconds < MIN_EXPIRES_IN_SECONDS ||
    expiresInSeconds > MAX_EXPIRES_IN_SECONDS
  ) {
    throw new Error('Invalid expiresInSeconds.');
  }
  const expires = Date.now() + expiresInSeconds * 1000;
  const tokenPayload = `${key}:${expires}`;
  const cryptoKey = await importHmacKey(secret, 'sign');
  const signatureData = await crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    encoder.encode(tokenPayload)
  );
  const token = bytesToBase64Url(new Uint8Array(signatureData));
  return { token, expires };
}

export async function verifySignature(signature, key, expires, secret) {
  if (typeof secret !== 'string' || secret.trim().length === 0) {
    return false;
  }
  if (typeof signature !== 'string' || signature.length === 0 || typeof key !== 'string') {
    return false;
  }
  const expiresMs = parseExpiresTimestamp(expires);
  if (expiresMs === null || Date.now() > expiresMs) {
    return false;
  }
  const signatureBytes = base64UrlToBytes(signature);
  if (signatureBytes === null || signatureBytes.byteLength !== 32) {
    return false;
  }
  const tokenPayload = `${key}:${expires}`;
  const cryptoKey = await importHmacKey(secret, 'verify');
  return crypto.subtle.verify(
    'HMAC',
    cryptoKey,
    signatureBytes,
    encoder.encode(tokenPayload)
  );
}
