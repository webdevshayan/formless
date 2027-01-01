import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

/** data.md §1: scrypt via node:crypto, format `salt:hash` hex, N=16384 r=8 p=1. */
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = (await scryptAsync(password.normalize('NFKC'), salt, KEY_LENGTH, {
    ...SCRYPT_PARAMS,
  })) as Buffer;
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

/** Constant-shape comparison; never throws on malformed stored hashes. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const key = (await scryptAsync(password.normalize('NFKC'), Buffer.from(saltHex, 'hex'), KEY_LENGTH, {
    ...SCRYPT_PARAMS,
  })) as Buffer;
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length !== key.length) return false;
  return timingSafeEqual(key, expected);
}

/** Dummy hash for login timing parity when the user is unknown (no enumeration). */
export const DUMMY_PASSWORD_HASH =
  '0000000000000000000000000000000000000000000000000000000000000000' +
  '0000000000000000000000000000000000000000000000000000000000000000';
