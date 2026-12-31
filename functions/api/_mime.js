export const DEFAULT_BINARY_MIME = 'application/octet-stream';
export const INLINE_SANDBOX_CSP = "default-src 'none'; sandbox";

export const DANGEROUS_ACTIVE_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/javascript',
  'application/javascript',
  'application/x-javascript',
  'text/ecmascript',
  'application/ecmascript',
  'text/xml',
  'application/xml',
  'multipart/related',
]);

export const DANGEROUS_ACTIVE_EXTENSIONS = new Set([
  'html',
  'htm',
  'xhtml',
  'shtml',
  'svg',
  'svgz',
  'mhtml',
  'mht',
]);

export const EXTENSION_TO_MIME = Object.freeze({
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  zip: 'application/zip',
  rar: 'application/x-rar-compressed',
  '7z': 'application/x-7z-compressed',
  gz: 'application/gzip',
  tar: 'application/x-tar',
});

export const SAFE_INLINE_EXACT_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/bmp',
  'image/webp',
  'image/avif',
]);

const SAFE_MEDIA_MIME_PATTERN = /^(?:video|audio)\/[a-z0-9.+-]+$/;

export function normalizeMimeType(rawMime) {
  if (typeof rawMime !== 'string') {
    return '';
  }
  return rawMime.split(';')[0].trim().toLowerCase();
}

export function getFileExtension(filename) {
  if (typeof filename !== 'string') {
    return '';
  }
  const baseName = filename.split('/').pop() || '';
  const dotIndex = baseName.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === baseName.length - 1) {
    return '';
  }
  return baseName.slice(dotIndex + 1).toLowerCase();
}

export function getSafeInlineMimeType(rawMime) {
  const normalized = normalizeMimeType(rawMime);
  if (!normalized || DANGEROUS_ACTIVE_MIME_TYPES.has(normalized)) {
    return null;
  }
  if (SAFE_INLINE_EXACT_MIMES.has(normalized) || SAFE_MEDIA_MIME_PATTERN.test(normalized)) {
    return normalized;
  }
  return null;
}

export function isSafeInlineMimeType(rawMime) {
  return getSafeInlineMimeType(rawMime) !== null;
}

function startsWithBytes(bytes, signature, offset = 0) {
  if (!bytes || bytes.length < offset + signature.length) {
    return false;
  }
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[offset + i] !== signature[i]) {
      return false;
    }
  }
  return true;
}

function matchesAscii(bytes, text, offset = 0) {
  if (!bytes || bytes.length < offset + text.length) {
    return false;
  }
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

export function verifyMagicBytes(extension, bytes) {
  if (!(bytes instanceof Uint8Array)) {
    return false;
  }
  switch (extension) {
    case 'pdf':
      return matchesAscii(bytes, '%PDF-');
    case 'png':
      return startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'jpg':
    case 'jpeg':
      return startsWithBytes(bytes, [0xff, 0xd8, 0xff]);
    case 'gif':
      return matchesAscii(bytes, 'GIF87a') || matchesAscii(bytes, 'GIF89a');
    case 'bmp':
      return matchesAscii(bytes, 'BM');
    case 'webp':
      return matchesAscii(bytes, 'RIFF', 0) && matchesAscii(bytes, 'WEBP', 8);
    case 'mp4':
    case 'mov':
    case 'm4a':
      return (
        matchesAscii(bytes, 'ftyp', 4) ||
        matchesAscii(bytes, 'moov', 4) ||
        matchesAscii(bytes, 'mdat', 4) ||
        matchesAscii(bytes, 'wide', 4) ||
        matchesAscii(bytes, 'free', 4)
      );
    case 'webm':
    case 'mkv':
      return startsWithBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3]);
    case 'avi':
      return matchesAscii(bytes, 'RIFF', 0) && matchesAscii(bytes, 'AVI ', 8);
    case 'wav':
      return matchesAscii(bytes, 'RIFF', 0) && matchesAscii(bytes, 'WAVE', 8);
    case 'ogg':
      return matchesAscii(bytes, 'OggS');
    case 'flac':
      return matchesAscii(bytes, 'fLaC');
    case 'mp3':
      return (
        matchesAscii(bytes, 'ID3') ||
        (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
      );
    default:
      return true;
  }
}

export function validateAndCanonicalizeUpload(filename, rawClientMime, bytes) {
  const clientMime = normalizeMimeType(rawClientMime);
  if (clientMime && DANGEROUS_ACTIVE_MIME_TYPES.has(clientMime)) {
    return {
      ok: false,
      status: 415,
      error: `Disallowed file MIME type: ${clientMime}`,
    };
  }

  const extension = getFileExtension(filename);
  if (extension && DANGEROUS_ACTIVE_EXTENSIONS.has(extension)) {
    return {
      ok: false,
      status: 415,
      error: `Disallowed file extension: .${extension}`,
    };
  }

  const canonicalMime = EXTENSION_TO_MIME[extension] || DEFAULT_BINARY_MIME;

  if (isSafeInlineMimeType(canonicalMime)) {
    if (!verifyMagicBytes(extension, bytes)) {
      return {
        ok: false,
        status: 400,
        error: `File content does not match expected .${extension} format.`,
      };
    }
  }

  return {
    ok: true,
    contentType: canonicalMime,
  };
}

export function resolveDownloadHeadersPolicy(storedContentType, isInlineRequested) {
  const safeInlineMime = getSafeInlineMimeType(storedContentType);
  if (safeInlineMime) {
    return {
      contentType: safeInlineMime,
      disposition: isInlineRequested ? 'inline' : 'attachment',
      contentSecurityPolicy: INLINE_SANDBOX_CSP,
      xContentTypeOptions: 'nosniff',
    };
  }

  return {
    contentType: DEFAULT_BINARY_MIME,
    disposition: 'attachment',
    contentSecurityPolicy: INLINE_SANDBOX_CSP,
    xContentTypeOptions: 'nosniff',
  };
}
