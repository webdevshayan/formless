import type { FormConfig } from '@/lib/forms/schema';

/** contracts/notifications.md §1 — provider interface + dispatcher payloads. */

export interface NotificationPayload {
  formId: string;
  formName: string;
  submissionId: string;
  fields: { label: string; value: string }[];
  spamScore: number;
  receivedAt: Date;
}

export type DeliveryStatus = 'sent' | 'failed' | 'skipped';

export interface SendResult {
  status: DeliveryStatus;
  error?: string;
  attempts: number;
}

export interface NotificationProvider {
  readonly name: 'telegram' | 'email';
  /** env/config check only, no network I/O */
  isConfigured(): boolean;
  send(payload: NotificationPayload, config: FormConfig): Promise<SendResult>;
}

export function chatIdFor(config: FormConfig): string | undefined {
  return config.telegram_chat_id ?? process.env.TELEGRAM_CHAT_ID ?? undefined;
}
