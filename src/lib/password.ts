import { scrypt, timingSafeEqual, randomBytes } from 'node:crypto';

/** data.md §1: scrypt via node:crypto, format `salt:hash` hex, N=16384 r=8 p=1. */
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

function scryptKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, SCRYPT_PARAMS, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = await scryptKey(password, salt);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

/** Constant-shape comparison; never throws on malformed stored hashes. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  if (salt.length !== SALT_LENGTH) return false;
  const key = await scryptKey(password, salt);
  if (expected.length !== key.length) return false;
  return timingSafeEqual(key, expected);
}

/** Dummy hash for login timing parity when the user is unknown (no enumeration). */
export const DUMMY_PASSWORD_HASH =
  '0000000000000000000000000000000000000000000000000000000000000000' +
  '0000000000000000000000000000000000000000000000000000000000000000';
