import type { APIRoute } from 'astro';
import { supabase } from '../lib/supabase';
import { slugify } from '../lib/url';

export const prerender = false;

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export const GET: APIRoute = async () => {
  interface SitemapEntry {
    path: string;
    priority: string;
    changefreq: string;
    lastmod?: string;
  }

  const staticPages: SitemapEntry[] = [
    { path: '', priority: '1.0', changefreq: 'daily' },
    { path: 'directory', priority: '0.9', changefreq: 'daily' },
    { path: 'about-us', priority: '0.7', changefreq: 'monthly' },
    { path: 'contact-us', priority: '0.6', changefreq: 'monthly' },
    { path: 'how-to-use', priority: '0.8', changefreq: 'weekly' },
    { path: 'save', priority: '0.7', changefreq: 'monthly' },
    { path: 'submit', priority: '0.8', changefreq: 'weekly' },
    { path: 'submit/tool', priority: '0.7', changefreq: 'weekly' },
    { path: 'submit/website', priority: '0.7', changefreq: 'weekly' },
    { path: 'privacy-policy', priority: '0.4', changefreq: 'yearly' },
    { path: 'terms-and-conditions', priority: '0.4', changefreq: 'yearly' },
  ];

  const baseUrl = 'https://yourtool.in';
  const dynamicUrls: SitemapEntry[] = [];

  try {
    const { data: tools } = await supabase
      .from('tools_directory')
      .select('id, title, slug, created_at')
      .order('upvotes', { ascending: false })
      .limit(1000);

    if (tools) {
      for (const tool of tools) {
        const toolSlug = (tool as any).slug || slugify(tool.title || 'tool', String(tool.id).slice(0, 6));
        dynamicUrls.push({
          path: `tools/${encodeURIComponent(toolSlug)}`,
          priority: '0.8',
          changefreq: 'weekly',
          lastmod: tool.created_at ? new Date(tool.created_at).toISOString().split('T')[0] : undefined,
        });
      }
    }
  } catch {
    // Graceful fallback to static pages
  }

  try {
    const { data: publicCols } = await supabase
      .from('categories')
      .select('id, slug, created_at')
      .eq('is_public', true)
      .limit(500);

    if (publicCols) {
      for (const col of publicCols) {
        const colSlug = (col as any).slug || col.id;
        dynamicUrls.push({
          path: `c/${encodeURIComponent(colSlug)}`,
          priority: '0.7',
          changefreq: 'weekly',
          lastmod: col.created_at ? new Date(col.created_at).toISOString().split('T')[0] : undefined,
        });
      }
    }
  } catch {
    // is_public column may not be migrated yet; ignore cleanly
  }

  const allEntries = [...staticPages, ...dynamicUrls];

  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
        xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9 http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd">
${allEntries
  .map(
    (entry) => `  <url>
    <loc>${escapeXml(`${baseUrl}/${entry.path}`)}</loc>
    ${entry.lastmod ? `<lastmod>${entry.lastmod}</lastmod>` : ''}
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>`;

  return new Response(sitemapXml.trim(), {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
    },
  });
};
