/**
 * Recursive input sanitization middleware to guard against stored/reflected XSS
 * and dangerous URI schemes across all JSON bodies, query params, and route params.
 *
 * Preserves passwords/tokens unmodified and keeps plain text characters such as
 * "<3", apostrophes, ampersands, and Markdown syntax intact while stripping
 * executable HTML tags, event handlers, and unsafe URI schemes.
 */

const SKIP_KEYS = new Set([
  'password',
  'currentPassword',
  'newPassword',
  'confirmPassword',
  'token',
  'idToken',
  'accessToken',
  'refreshToken',
  'verificationToken',
  'resetToken',
]);

function sanitizeString(value) {
  if (typeof value !== 'string') return value;

  let clean = value.replace(/\0/g, '');

  // Strip executable / embedded blocks entirely
  clean = clean
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, '')
    .replace(/<embed\b[^>]*>/gi, '')
    .replace(/<link\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '');

  // Strip remaining HTML tags (only tags starting with a letter or '/', preserving "<3" or "a < b")
  clean = clean.replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[^>]*)?>/g, '');

  // Neutralize inline event handlers and dangerous URI schemes
  clean = clean
    .replace(/\bon[a-z]{2,}\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi, '');

  return clean;
}

function sanitizeValue(input, keyName = '', depth = 0) {
  if (depth > 15 || input === null || input === undefined) return input;
  if (SKIP_KEYS.has(keyName)) return input;

  if (typeof input === 'string') {
    return sanitizeString(input);
  }

  if (Array.isArray(input)) {
    return input.map((item) => sanitizeValue(item, '', depth + 1));
  }

  if (typeof input === 'object' && !(input instanceof Date) && !Buffer.isBuffer(input)) {
    const out = {};
    for (const [k, v] of Object.entries(input)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = sanitizeValue(v, k, depth + 1);
    }
    return out;
  }

  return input;
}

function sanitizeMiddleware(req, res, next) {
  try {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      req.body = sanitizeValue(req.body);
    }
    if (req.params && typeof req.params === 'object') {
      for (const k of Object.keys(req.params)) {
        if (typeof req.params[k] === 'string') {
          req.params[k] = sanitizeString(req.params[k]);
        }
      }
    }
    if (req.query && typeof req.query === 'object') {
      for (const k of Object.keys(req.query)) {
        const val = req.query[k];
        if (typeof val === 'string' || Array.isArray(val)) {
          try {
            req.query[k] = sanitizeValue(val, k);
          } catch {
            // Express 5 req.query property may be non-writable in certain cases
          }
        }
      }
    }
  } catch (err) {
    console.warn('Sanitize middleware warning:', err?.message);
  }
  next();
}

module.exports = {
  sanitizeString,
  sanitizeValue,
  sanitizeMiddleware,
};

