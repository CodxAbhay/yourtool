import type { APIRoute } from 'astro';
import { isSafeHttpUrl } from '../../lib/url';
import { checkRateLimit, getClientIp } from '../../lib/rateLimit';

const MAX_HTML_BYTES = 512 * 1024; // 512 KB cap to prevent memory exhaustion
const MAX_REDIRECTS = 3;

function decodeEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveAssetUrl(raw: string, base: URL): string {
  if (!raw) return '';
  try {
    const resolved = new URL(raw, base.origin).toString();
    return isSafeHttpUrl(resolved) ? resolved : '';
  } catch {
    return '';
  }
}

async function fetchSafeHtml(targetUrl: string): Promise<{ html: string; finalUrl: URL }> {
  let currentUrl = new URL(targetUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await fetch(currentUrl.toString(), {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (compatible; YourToolBot/1.0; +https://yourtool.in)',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) throw new Error('Invalid redirect');
        const nextUrl = new URL(location, currentUrl.origin);
        if (!isSafeHttpUrl(nextUrl.toString())) {
          throw new Error('Redirect to disallowed URL');
        }
        currentUrl = nextUrl;
        continue;
      }

      if (!response.ok) {
        throw new Error(`Upstream returned ${response.status}`);
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (
        contentType &&
        !contentType.includes('text/html') &&
        !contentType.includes('application/xhtml+xml') &&
        !contentType.includes('text/plain')
      ) {
        throw new Error('URL does not point to an HTML page');
      }

      // Stream up to MAX_HTML_BYTES
      const reader = response.body?.getReader();
      if (!reader) {
        return { html: '', finalUrl: currentUrl };
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          chunks.push(value);
          if (total >= MAX_HTML_BYTES) {
            await reader.cancel().catch(() => {});
            break;
          }
        }
      }

      const combined = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        combined.set(c, offset);
        offset += c.byteLength;
      }
      const html = new TextDecoder('utf-8', { fatal: false }).decode(combined);
      return { html, finalUrl: currentUrl };
    }

    throw new Error('Too many redirects');
  } finally {
    clearTimeout(timeout);
  }
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const ip = getClientIp(request);
    const origin = request.headers.get('origin');
    const allowedOrigin = 'https://yourtool.in';
    if (origin !== allowedOrigin && origin !== null) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const rl = checkRateLimit(`fetch-meta:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return new Response(JSON.stringify({ error: 'Rate limit exceeded. Please wait a moment.' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const body = await request.json().catch(() => ({}));
    const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!rawUrl) {
      return new Response(JSON.stringify({ error: 'URL is required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (!isSafeHttpUrl(rawUrl)) {
      return new Response(
        JSON.stringify({ error: 'Invalid or disallowed URL. Only public HTTP/HTTPS URLs are supported.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const { html, finalUrl } = await fetchSafeHtml(rawUrl);

    const titleMatch =
      html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([\s\S]*?)["'][^>]*\/?>/i) ||
      html.match(/<meta[^>]*content=["']([\s\S]*?)["'][^>]*property=["']og:title["'][^>]*\/?>/i) ||
      html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);

    const descriptionMatch =
      html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([\s\S]*?)["'][^>]*\/?>/i) ||
      html.match(/<meta[^>]*content=["']([\s\S]*?)["'][^>]*name=["']description["'][^>]*\/?>/i) ||
      html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([\s\S]*?)["'][^>]*\/?>/i) ||
      html.match(/<meta[^>]*content=["']([\s\S]*?)["'][^>]*property=["']og:description["'][^>]*\/?>/i) ||
      html.match(/<meta[^>]*name=["']twitter:description["'][^>]*content=["']([\s\S]*?)["'][^>]*\/?>/i);

    const faviconPatterns = [
      /<link[^>]*rel=["']icon["'][^>]*href=["'](.*?)["'][^>]*\/?>/i,
      /<link[^>]*href=["'](.*?)["'][^>]*rel=["']icon["'][^>]*\/?>/i,
      /<link[^>]*rel=["']shortcut icon["'][^>]*href=["'](.*?)["'][^>]*\/?>/i,
      /<link[^>]*href=["'](.*?)["'][^>]*rel=["']shortcut icon["'][^>]*\/?>/i,
      /<link[^>]*rel=["']apple-touch-icon["'][^>]*href=["'](.*?)["'][^>]*\/?>/i,
    ];

    let favicon = '';
    for (const pattern of faviconPatterns) {
      const match = html.match(pattern);
      if (match?.[1]) {
        favicon = resolveAssetUrl(match[1], finalUrl);
        if (favicon) break;
      }
    }

    const ogImageMatch =
      html.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([\s\S]*?)["'][^>]*\/?>/i) ||
      html.match(/<meta[^>]*content=["']([\s\S]*?)["'][^>]*property=["']og:image["'][^>]*\/?>/i);

    const ogImage = ogImageMatch?.[1] ? resolveAssetUrl(ogImageMatch[1], finalUrl) : '';

    return new Response(
      JSON.stringify({
        title: decodeEntities(titleMatch?.[1] || ''),
        description: decodeEntities(descriptionMatch?.[1] || ''),
        favicon_url:
          favicon || `https://www.google.com/s2/favicons?domain=${finalUrl.hostname}&sz=128`,
        og_image: ogImage,
        final_url: finalUrl.toString(),
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'AbortError'
        ? 'Request timed out'
        : error instanceof Error
        ? error.message
        : 'Failed to fetch metadata';
    return new Response(JSON.stringify({ error: message }), {
      status: 422,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
