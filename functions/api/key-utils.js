const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

/**
 * Escapes SQL LIKE wildcards (%, _) and the escape character (\)
 * for use with `LIKE ? ESCAPE '\'`.
 */
export function escapeLikePattern(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

/**
 * Validates a single file or directory name segment.
 * Rejects empty/whitespace-only strings, `.`, `..`, `/`, `\`, and ASCII control characters.
 */
export function isValidNameSegment(value) {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.trim().length === 0) return false;
  if (value === '.' || value === '..') return false;
  if (value.includes('/') || value.includes('\\')) return false;
  if (CONTROL_CHAR_REGEX.test(value)) return false;
  return true;
}

/**
 * Validates a destination directory path for move operations.
 * Must be "" (root) or a normalized slash-terminated relative path
 * without leading `/`, `\`, empty segments (`//`), `.`, `..`, or control characters.
 */
export function isValidDestinationPath(value) {
  if (typeof value !== 'string') return false;
  if (value === '') return true;
  if (value.startsWith('/') || !value.endsWith('/')) return false;
  if (value.includes('\\') || CONTROL_CHAR_REGEX.test(value)) return false;
  const segments = value.slice(0, -1).split('/');
  return segments.length > 0 && segments.every(isValidNameSegment);
}

/**
 * Validates a file or directory key.
 * Must be a non-empty relative path (optional single trailing `/` for directories)
 * without leading `/`, `\`, empty segments (`//`), `.`, `..`, or control characters.
 */
export function isValidKey(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (value.startsWith('/') || value.includes('\\') || CONTROL_CHAR_REGEX.test(value)) {
    return false;
  }
  const trimmed = value.endsWith('/') ? value.slice(0, -1) : value;
  if (trimmed.length === 0) return false;
  const segments = trimmed.split('/');
  return segments.every(isValidNameSegment);
}
