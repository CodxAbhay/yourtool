import type { APIRoute } from 'astro';
import { isSafeHttpUrl } from '../../lib/url';
import { checkRateLimit, getClientIp } from '../../lib/rateLimit';

async function checkSingleUrl(url: string): Promise<{ url: string; ok: boolean; status: number }> {
  if (!isSafeHttpUrl(url)) {
    return { url, ok: false, status: 400 };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    let res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; YourToolLinkChecker/1.0; +https://yourtool.in)',
      },
      signal: controller.signal,
    });

    // Many sites block HEAD (405/403); retry lightweight GET
    if (res.status === 405 || res.status === 403 || res.status === 400) {
      res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; YourToolLinkChecker/1.0; +https://yourtool.in)',
        },
        signal: controller.signal,
      });
      await res.body?.cancel().catch(() => {});
    }

    return {
      url,
      ok: res.status >= 200 && res.status < 400,
      status: res.status,
    };
  } catch {
    return { url, ok: false, status: 0 };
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
    const rl = checkRateLimit(`check-links:${ip}`, 10, 60_000);
    if (!rl.allowed) {
      return new Response(JSON.stringify({ error: 'Rate limit exceeded. Try again in a minute.' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const body = await request.json().catch(() => ({}));
    const rawUrls = Array.isArray(body?.urls) ? body.urls : [];
    const urls: string[] = rawUrls
      .filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0)
      .slice(0, 15);

    if (urls.length === 0) {
      return new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const results = await Promise.all(urls.map(checkSingleUrl));
    return new Response(JSON.stringify({ results }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Link health check failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
