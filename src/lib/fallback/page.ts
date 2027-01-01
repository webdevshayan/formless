/**
 * Iframe fallback page markup (ADR-003). Server-built HTML — every dynamic
 * value is escaped (XSS tests cover hostile form names/ids). The page mounts
 * the same CSP-safe /embed.js script (no inline handlers, no inline script
 * logic), which re-fetches the CSRF token and submits same-origin.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fallbackPageHtml(formId: string, formName: string): string {
  const safeId = escapeHtml(formId);
  const safeName = escapeHtml(formName);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeName} — Formless</title>
<style>
  body{margin:0;padding:24px;background:#fff;color:#171717;font-family:system-ui,-apple-system,sans-serif}
  h1{font-size:18px;margin:0 0 16px}
</style>
</head>
<body>
<h1>${safeName}</h1>
<div id="formless-fallback-root"></div>
<noscript>This form requires JavaScript. Please contact the site owner directly.</noscript>
<script src="/embed.js" data-form-id="${safeId}"></script>
</body>
</html>`;
}
