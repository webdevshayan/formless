import { describe, expect, it } from 'vitest';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import { siteUrl } from '@/lib/site-url';

/** QA MED (SEO): robots/sitemap contracts, APP_URL-driven. */
describe('SEO metadata routes', () => {
  it('robots: allow /, disallow dashboard/api/login/register, links the sitemap', () => {
    const r = robots();
    expect(r.rules).toHaveLength(1);
    expect(r.rules[0].userAgent).toBe('*');
    expect(r.rules[0].allow).toBe('/');
    expect(r.rules[0].disallow).toEqual(['/dashboard', '/api', '/login', '/register']);
    expect(r.sitemap).toBe(`${siteUrl()}/sitemap.xml`);
  });

  it('sitemap lists only the landing page (form pages are noindex via header)', () => {
    const entries = sitemap();
    expect(entries).toHaveLength(1);
    expect(entries[0].url).toBe(`${siteUrl()}/`);
  });

  it('siteUrl prefers APP_URL and tolerates malformed values', () => {
    const prev = process.env.APP_URL;
    process.env.APP_URL = 'https://app.example.com/';
    expect(siteUrl()).toBe('https://app.example.com');
    process.env.APP_URL = '::::not-a-url';
    expect(siteUrl()).toMatch(/^https:\/\/formless-xi\.vercel\.app$/);
    process.env.APP_URL = prev;
  });
});
