import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { getDb } from '@/db/client';
import { notificationDeliveries, submissions } from '@/db/schema';
import { nowSeconds } from '@/lib/auth/store';
import type { FormConfig } from '@/lib/forms/schema';
import type { NotificationProvider, NotificationPayload, SendResult } from './types';
import { SPAM_THRESHOLDS } from '@/lib/spam/scorer';

/**
 * Dispatcher (notifications.md §1): fan out to ALL providers via
 * Promise.allSettled — one failing provider must not block another. Every
 * outcome writes a notification_deliveries row; notified_at set when ≥ 1
 * 'sent'. spamScore ≥ 70 → skipped entirely (N-T7) with reason=spam-suppressed.
 */

export async function dispatchNotifications(
  payload: NotificationPayload,
  providers: NotificationProvider[],
  config: FormConfig,
): Promise<void> {
  if (payload.spamScore >= SPAM_THRESHOLDS.DELIVERY_BLOCK_MIN) {
    console.log(`[notify] skipped provider=all submission=${payload.submissionId} reason=spam-suppressed`);
    for (const provider of providers) {
      await recordDelivery(payload, provider.name, 'skipped', 0, 'spam-suppressed');
    }
    return;
  }
  const results = await Promise.allSettled(
    providers.map(async (provider) => ({ provider, result: await sendOne(provider, payload, config) })),
  );
  let anySent = false;
  for (const outcome of results) {
    if (outcome.status === 'rejected') continue;
    const { provider, result } = outcome.value;
    if (result.status === 'sent') anySent = true;
    await recordDelivery(payload, provider.name, result.status, result.attempts, result.error?.slice(0, 500));
  }
  if (anySent) {
    await getDb()
      .update(submissions)
      .set({ notifiedAt: nowSeconds() })
      .where(eq(submissions.id, payload.submissionId));
  }
}

async function sendOne(
  provider: NotificationProvider,
  payload: NotificationPayload,
  config: FormConfig,
): Promise<SendResult> {
  if (!provider.isConfigured()) {
    console.log(`[notify] skipped provider=${provider.name} submission=${payload.submissionId} reason=not-configured`);
    return { status: 'skipped', attempts: 0 };
  }
  try {
    return await provider.send(payload, config);
  } catch (e) {
    console.error(`[notify] provider=${provider.name} threw:`, e);
    return { status: 'failed', error: 'provider-exception', attempts: 1 };
  }
}

async function recordDelivery(
  payload: NotificationPayload,
  provider: string,
  status: string,
  attempts: number,
  errorText: string | undefined,
): Promise<void> {
  try {
    await getDb().insert(notificationDeliveries).values({
      id: randomUUID(),
      submissionId: payload.submissionId,
      formId: payload.formId,
      provider,
      status,
      attempts,
      errorText: errorText ?? null,
      createdAt: nowSeconds(),
    });
  } catch (e) {
    console.error('[notify] delivery row write failed:', e);
  }
}

export function defaultProviders(): NotificationProvider[] {
  // lazy requires to keep route modules light
  const { TelegramProvider } = require('@/lib/notify/telegram') as typeof import('@/lib/notify/telegram');
  const { ResendEmailProvider } = require('@/lib/notify/email') as typeof import('@/lib/notify/email');
  return [new TelegramProvider(), new ResendEmailProvider()];
}
