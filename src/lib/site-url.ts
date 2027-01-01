/**
 * QA MED (SEO): canonical site origin for metadata routes (robots.ts,
 * sitemap.ts) and OG/canonical URLs. APP_URL-driven per plan.md §4.
 *
 * Reads process.env directly instead of getEnv(): robots/sitemap execute at
 * `next build` time, where the full env contract (DATABASE_URL, ENCRYPTION_KEY)
 * is not necessarily present. Fallback order: APP_URL → NEXT_PUBLIC_SITE_URL →
 * the deployed origin (deploy commit 542bb39: formless-xi.vercel.app).
 */
export function siteUrl(): string {
  const raw =
    process.env.APP_URL ?? process.env.NEXT_PUBLIC_SITE_URL ?? 'https://formless-xi.vercel.app';
  try {
    return new URL(raw).origin;
  } catch {
    return 'https://formless-xi.vercel.app';
  }
}
