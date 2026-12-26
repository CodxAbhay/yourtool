/**
 * Shared URL validation, sanitization, and slug helpers.
 */

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^0\./,
  /^169\.254\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
  /^\[.*\]$/,
  /\.local$/i,
  /\.internal$/i,
];

/**
 * Checks whether a URL is a safe public http/https URL (prevents javascript: and SSRF targets).
 */
export function isSafeHttpUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname) return false;
    // Block numeric-only (decimal/hex/octal) and bracketed IPv6 literal representations
    if (/^\d+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname)) {
      return false;
    }
    if (PRIVATE_HOST_PATTERNS.some((p) => p.test(hostname))) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns the trimmed URL if it uses http/https, otherwise returns fallback '#'.
 */
export function sanitizeClientUrl(rawUrl?: string | null, fallback = '#'): string {
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Normalizes a URL for duplicate detection (lowercase host, strip trailing slash).
 */
export function normalizeUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    u.hostname = u.hostname.toLowerCase();
    return u.toString().replace(/\/+$/, '').toLowerCase();
  } catch {
    return rawUrl.trim().replace(/\/+$/, '').toLowerCase();
  }
}

/**
 * Extracts a clean hostname without www.
 */
export function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    console.warn(`Invalid URL provided to getHostname: ${rawUrl}`);
    return '';
  }
}

/**
 * Generates a URL-safe slug from a title or name.
 */
export function slugify(input: string, suffix?: string): string {
  const base = (input || 'item')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'item';
  return suffix ? `${base}-${suffix}` : base;
}

/**
 * Escapes HTML special characters to prevent XSS in template strings.
 */
export function escapeHtml(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Parses a JSON array string safely, returning an empty array on corrupt or non-array data.
 */
export function safeParseJsonArray<T = any>(raw: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Validates a CSS hex color string (#rgb, #rrggbb, #rrggbbaa) to prevent style injection.
 */
export function sanitizeHexColor(raw?: string | null, fallback = '#6366f1'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return /^#[0-9a-f]{3}([0-9a-f]{3}|[0-9a-f]{5})?$/i.test(trimmed) ? trimmed : fallback;
}

/**
 * Copies text to clipboard safely, returning true on success and false on permission/context failure.
 */
export async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
