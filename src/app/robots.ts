import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site-url';

/**
 * QA MED (SEO): crawlers get the landing page only. Auth, dashboard and API
 * surfaces are disallowed. /f/{form-id} is deliberately NOT disallowed here —
 * those pages answer with X-Robots-Tag: noindex (f/[formId]/route.ts), and
 * robots.txt disallow would prevent crawlers from ever fetching (and thus
 * honoring) that header.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/dashboard', '/api', '/login', '/register'],
      },
    ],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
