import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as fallbackGet } from '@/app/f/[formId]/route';
import { GET as aliasGet } from '@/app/embed/[formId]/route';
import { createTestUser, VALID_FIELDS, type TestUser } from './helpers/api';
import { makeRequest, paramsOf } from './helpers/http';
import { resetTables } from './helpers/db';
import { resetRateLimitsForTests } from '@/lib/ratelimit';

const EMBED_SOURCE = readFileSync(resolve(__dirname, '../public/embed.js'), 'utf8');

let user: TestUser;
let formId: string;

beforeEach(async () => {
  await resetTables();
  resetRateLimitsForTests();
  user = await createTestUser('embed-owner@example.com');
  const { POST: createForm } = await import('@/app/api/forms/route');
  const created = await createForm(
    makeRequest('/api/forms', {
      method: 'POST',
      body: { name: 'Embed Form', fields: VALID_FIELDS, config: {} },
      cookies: user.cookies,
    }),
  );
  formId = ((await created.json()).form as { id: string }).id;
});

describe('EMB-T1 — gzip size budget (failing test above 15KB)', () => {
  it('embed.js gzips to ≤ 15KB', () => {
    const gz = gzipSync(Buffer.from(EMBED_SOURCE, 'utf8'));
    expect(gz.length).toBeLessThanOrEqual(15 * 1024);
    // Report the real number for the gates table:
    console.log(`[emb-t1] public/embed.js gzip size: ${gz.length} bytes (raw ${EMBED_SOURCE.length})`);
  });
});

describe('EMB-T2/EMB-T3 — CSP-safe static analysis', () => {
  it('bans eval, Function constructor, document.write', () => {
    expect(EMBED_SOURCE).not.toMatch(/\beval\s*\(/);
    expect(EMBED_SOURCE).not.toMatch(/new\s+Function\s*\(/);
    expect(EMBED_SOURCE).not.toMatch(/document\.write\s*\(/);
    expect(EMBED_SOURCE).not.toMatch(/innerHTML\s*=\s*[^;]*(<|script)/);
  });

  it('bans inline event handlers (on*= attributes); addEventListener only', () => {
    expect(EMBED_SOURCE).not.toMatch(/\son(click|submit|load|error)=/);
    expect(EMBED_SOURCE).toContain('addEventListener');
  });

  it('reads data-form-id and talks only to the /f/ endpoints', () => {
    expect(EMBED_SOURCE).toContain('data-form-id');
    expect(EMBED_SOURCE).toContain('/csrf');
    expect(EMBED_SOURCE).toContain('/submit');
  });

  it('degrades to the iframe fallback', () => {
    expect(EMBED_SOURCE).toContain('iframe');
  });
});

describe('EMB-T5/EMB-T6 — iframe fallback page (GET /f/{id} + /embed alias)', () => {
  it('returns HTML that mounts /embed.js with data-form-id, sets the csrf cookie', async () => {
    const res = await fallbackGet(makeRequest(`/f/${formId}`), paramsOf({ formId }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html).toContain(`data-form-id="${formId}"`);
    expect(html).toContain('src="/embed.js"');
    expect(html).not.toContain('<script>alert');
    expect(res.headers.getSetCookie().some((l) => l.startsWith('formless_csrf='))).toBe(true);
    // QA MED (SEO): public form pages are not indexable — header-based noindex
    // (the /f/ surface is a route handler, so page metadata does not apply).
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('/embed/{formId} returns the identical page (alias, ruling 1)', async () => {
    const viaF = await fallbackGet(makeRequest(`/f/${formId}`), paramsOf({ formId }));
    const viaEmbed = await aliasGet(makeRequest(`/embed/${formId}`), paramsOf({ formId }));
    expect(viaEmbed.status).toBe(200);
    expect(await viaEmbed.text()).toBe(await viaF.text());
  });

  it('unknown form id → 404 envelope', async () => {
    const res = await fallbackGet(makeRequest('/f/missing'), paramsOf({ formId: 'missing' }));
    expect(res.status).toBe(404);
  });

  it('hostile form name is escaped (no raw HTML reaches the page)', async () => {
    const { POST: createForm } = await import('@/app/api/forms/route');
    const res = await createForm(
      makeRequest('/api/forms', {
        method: 'POST',
        cookies: user.cookies,
        body: {
          name: '<script>alert(1)</script>',
          fields: VALID_FIELDS,
          config: {},
        },
      }),
    );
    const evilId = ((await res.json()).form as { id: string }).id;
    const page = await fallbackGet(makeRequest(`/f/${evilId}`), paramsOf({ formId: evilId }));
    const html = await page.text();
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('EMB-T4 — fixture-page e2e submit through the embed flow', () => {
  it('csrf fetch → POST submit with x-csrf-token header is the exact wire flow', async () => {
    // Simulates the embed script's two fetches against the real routes.
    const csrfRes = await (await import('@/app/f/[formId]/csrf/route')).GET(
      makeRequest(`/f/${formId}/csrf`),
      paramsOf({ formId }),
    );
    const meta = (await csrfRes.json()) as { token: string };
    const cookies: Record<string, string> = {};
    for (const line of csrfRes.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const eqIdx = pair.indexOf('=');
      cookies[pair.slice(0, eqIdx)] = pair.slice(eqIdx + 1);
    }
    const { POST: submitPost } = await import('@/app/f/[formId]/submit/route');
    const submitted = await submitPost(
      makeRequest(`/f/${formId}/submit`, {
        method: 'POST',
        headers: { 'x-csrf-token': meta.token },
        cookies,
        body: { data: { name: 'Visitor', message: 'From the embed', email: '' } },
      }),
      paramsOf({ formId }),
    );
    expect(submitted.status).toBe(202);
    const { countRows } = await import('./helpers/db');
    expect(await countRows('submissions')).toBe(1);
  });
});

describe('embed script executes against a fixture DOM', () => {
  it('renders fields from the csrf metadata without eval (stub DOM)', async () => {
    const meta = {
      token: 'tok',
      fields: [
        { id: 'name', type: 'name', label: 'Your name', required: true },
        { id: 'source', type: 'select', label: 'Source', required: false, options: ['web', 'friend'] },
      ],
      submitLabel: 'Send',
      honeypotEnabled: true,
    };
    const created: Array<{ tag: string; attrs: Record<string, string> }> = [];
    const elementStub = () => {
      const node = {
        className: '',
        textContent: '',
        value: '',
        id: '',
        name: '',
        type: '',
        required: false,
        placeholder: '',
        tabIndex: 0,
        style: {} as Record<string, string>,
        children: [] as unknown[],
        appendChild(child: unknown) {
          this.children.push(child);
          return child;
        },
        setAttribute(k: string, v: string) {
          (this.attrs ??= {})[k] = v;
        },
        getAttribute(k: string) {
          return (this.attrs ?? {})[k] ?? null;
        },
        addEventListener() {},
        reset() {},
        querySelector() {
          return { textContent: '', className: '' };
        },
        attrs: {} as Record<string, string>,
        parentNode: null as unknown,
      };
      // Model the real DOM: assigning innerHTML = '' empties the children list.
      // Without this, a test could not catch mount() wiping the stylesheet.
      let html = '';
      Object.defineProperty(node, 'innerHTML', {
        get: () => html,
        set: (v: string) => {
          html = v;
          if (v === '') node.children.length = 0;
        },
      });
      return node;
    };
    let rootStub: ReturnType<typeof elementStub> | undefined;
    const scriptNode = { ...elementStub(), src: 'https://app.test/embed.js' };
    scriptNode.attrs = { 'data-form-id': formId };
    scriptNode.parentNode = { insertBefore: () => {} };
    const fakeDocument = {
      currentScript: scriptNode,
      readyState: 'complete',
      createElement: (tag: string) => {
        const node = elementStub();
        if (tag === 'div' && !rootStub) rootStub = node; // boot() creates the root container first
        created.push({ tag, attrs: node.attrs });
        return node;
      },
      querySelector: () => null,
      body: { appendChild: () => {} },
      addEventListener: () => {},
    };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => meta });
    const windowStub: Record<string, unknown> = {};
    const fn = new Function('window', 'document', 'fetch', EMBED_SOURCE);
    expect(() => fn(windowStub, fakeDocument, fetchMock)).not.toThrow();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toContain(`/f/${formId}/csrf`);
    // The form mounts in a later tick than the csrf fetch resolves — wait for
    // the actual render, not just for the fetch call.
    await vi.waitFor(() => {
      expect(
        rootStub?.children.some(
          (c) => typeof c === 'object' && c !== null && (c as { className?: string }).className === 'fl-form',
        ),
      ).toBe(true);
    });
    expect(rootStub).toBeDefined();
    // Cycle-safe walk over the rendered tree; collect every node.
    const nodes: Array<{ name?: string; className?: string; textContent?: string; children?: unknown[] }> = [];
    const walk = (node: unknown, seen: Set<object>): void => {
      if (!node || typeof node !== 'object' || seen.has(node)) return;
      seen.add(node);
      const n = node as { name?: string; children?: unknown[] };
      nodes.push(n as { name?: string; className?: string; textContent?: string; children?: unknown[] });
      for (const child of n.children ?? []) walk(child, seen);
    };
    walk(rootStub, new Set<object>());
    // honeypot input exists and is named _formless_check
    const names = nodes.map((n) => n.name).filter((v): v is string => Boolean(v));
    expect(names).toContain('_formless_check');
    expect(names).toContain('source');

    // QA fix (HIGH): the injected stylesheet must survive mount()'s root wipe —
    // without it every embedded form rendered unstyled and the honeypot was
    // visibly exposed to humans.
    const styleSurvived = rootStub?.children.some((c) => {
      const t = (c as { textContent?: unknown })?.textContent;
      return typeof t === 'string' && t.includes('.fl-hp{position:absolute');
    });
    expect(styleSurvived).toBe(true);
    // the honeypot input sits inside a wrapper carrying the hidden-position class
    const hpWrapper = nodes.find((n) => n.className === 'fl-hp');
    expect(hpWrapper).toBeDefined();
    expect(
      hpWrapper?.children?.some(
        (c) => typeof c === 'object' && c !== null && (c as { name?: string }).name === '_formless_check',
      ),
    ).toBe(true);
  });
});
