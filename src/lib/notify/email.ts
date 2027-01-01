import { getEnv } from '@/lib/env';
import type { FormConfig } from '@/lib/forms/schema';
import { postJsonWithPolicy } from './http';
import { renderPlainText } from './template';
import type { NotificationPayload, SendResult } from './types';

/**
 * Resend email provider — interface-conformant stub (notifications.md §3).
 * With RESEND_API_KEY absent → isConfigured() false → dispatcher 'skipped'
 * (N-T8). The live request shape is UNVERIFIED against Resend until a key
 * exists; covered by unit tests with mocked fetch (ADR-001).
 */
export class ResendEmailProvider {
  readonly name = 'email' as const;

  isConfigured(): boolean {
    return getEnv().flags.email;
  }

  async send(payload: NotificationPayload, config: FormConfig): Promise<SendResult> {
    const apiKey = process.env.RESEND_API_KEY;
    const to = config.notify_email;
    if (!apiKey || !to) {
      return { status: 'failed', error: apiKey ? 'no-recipient' : 'no-api-key', attempts: 1 };
    }
    const appDomain = appDomain();
    return postJsonWithPolicy('https://api.resend.com/emails', {
      from: `Formless <notifications@${appDomain}>`,
      to: [to],
      subject: `[Formless] ${payload.formName} — new submission`,
      text: renderPlainText(payload),
    });
  }
}

function appDomain(): string {
  const appUrl = process.env.APP_URL;
  if (appUrl) {
    try {
      return new URL(appUrl).hostname;
    } catch {
      // fall through to default
    }
  }
  return 'formless.dev';
}
