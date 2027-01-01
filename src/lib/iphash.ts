import { createHmac } from 'node:crypto';
import { getEnv } from '@/lib/env';

/**
 * data.md §4.1: ip_hash = hex(HMAC-SHA256(ENCRYPTION_KEY, client_ip)).slice(0, 32)
 * → exactly 32 hex chars (128-bit truncated MAC). Raw IPs are never stored or
 * logged; stable per-IP hashes power the rate limit + velocity heuristic.
 */
export function ipHash(ip: string): string {
  return createHmac('sha256', getEnv().encryptionKey).update(ip).digest('hex').slice(0, 32);
}
