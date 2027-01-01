import { randomBytes } from 'node:crypto';

/**
 * Slug contract (data.md §3): `{name-slug}-{6 nanoid-alphabet chars}`, unique,
 * immutable after create. Collision retry lives in the create path (F-T6).
 */

// nanoid's default url-safe alphabet.
const ALPHABET = 'useandom-26T198340PX75pxJACKVERYMINDBUSHWOLFGQZbfghjklqvwyzrict';
const SUFFIX_LENGTH = 6;
const MAX_NAME_PART = 40;

export function slugSuffix(length = SUFFIX_LENGTH): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

export function slugifyName(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_NAME_PART)
    .replace(/-+$/g, '');
  return cleaned.length > 0 ? cleaned : 'form';
}

export function makeSlug(name: string): string {
  return `${slugifyName(name)}-${slugSuffix()}`;
}
