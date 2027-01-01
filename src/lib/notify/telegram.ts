import { getEnv } from '@/lib/env';
import type { FormConfig } from '@/lib/forms/schema';
import { postJsonWithPolicy } from './http';
import { renderPlainText } from './template';
import { chatIdFor, type NotificationPayload, type SendResult } from './types';

/**
 * Telegram provider (notifications.md §2). parse_mode OMITTED — plain text
 * only (N-T3). chat_id resolution: config_json.telegram_chat_id →
 * TELEGRAM_CHAT_ID env → 'failed' with error 'no-chat-id' (no retry).
 */
export class TelegramProvider {
  readonly name = 'telegram' as const;

  isConfigured(): boolean {
    return getEnv().flags.telegram;
  }

  async send(payload: NotificationPayload, config: FormConfig): Promise<SendResult> {
    const token = getEnv().flags.telegram ? process.env.TELEGRAM_BOT_TOKEN : undefined;
    const chatId = chatIdFor(config);
    if (!token || !chatId) {
      return { status: 'failed', error: token ? 'no-chat-id' : 'no-token', attempts: 1 };
    }
    return postJsonWithPolicy(`https://api.telegram.org/bot${token}/sendMessage`, {
      chat_id: chatId,
      text: renderPlainText(payload),
      disable_web_page_preview: true,
    });
  }
}
