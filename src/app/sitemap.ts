import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site-url';

/**
 * QA MED (SEO): sitemap covers the indexable public surface — the landing
 * page only in v0.1 (form pages are noindex). Defensive: a malformed APP_URL
 * must never break the build.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  try {
    return [
      {
        url: `${siteUrl()}/`,
        lastModified: new Date(),
        changeFrequency: 'weekly',
        priority: 1,
      },
    ];
  } catch {
    return [];
  }
}
