import { mkdirSync } from 'node:fs';
import { TEST_DB_URL, TEST_ENCRYPTION_KEY, TMP_DIR } from './paths';

// Tests are hermetic: always the scratch file DB, regardless of any ambient or
// CI-provided DATABASE_URL (libSQL file: URLs need no auth token). The fixed
// 64-hex ENCRYPTION_KEY keeps HMAC outputs deterministic across runs.
mkdirSync(TMP_DIR, { recursive: true });
process.env.DATABASE_URL = TEST_DB_URL;
process.env.ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
delete process.env.DATABASE_AUTH_TOKEN;
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_CHAT_ID;
delete process.env.RESEND_API_KEY;
delete process.env.OPENROUTER_API_KEY;
delete process.env.APP_URL;
