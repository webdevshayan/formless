# Formless

Formless is a privacy-conscious form backend for static sites. Point an HTML
form (or the embed script) at your Formless endpoint, and it stores
submissions, fires notifications, and gives you a dashboard to manage forms
and review entries.

## What it does

- Multiple forms per account, each with its own field schema and config
- Submission capture with CSRF/session signing
- Notification delivery via Telegram and Resend email, with per-form
  overrides. A missing provider token degrades gracefully: deliveries are
  recorded as "skipped" and logged, nothing crashes
- Embed script generation for static sites
- Rate limiting on public submit endpoints backed by the database, so limits
  hold across serverless instances

## Stack

Next.js (App Router) + Drizzle ORM on libSQL/Turso. Auth is session-cookie
based; sessions and IP hashing are signed with `ENCRYPTION_KEY`.

## Getting started

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env` and fill in the values:
   - `DATABASE_URL` (use `file:./local.db` for local dev; remote libsql/Turso
     URLs also need `DATABASE_AUTH_TOKEN`)
   - `ENCRYPTION_KEY`, 32 bytes as a 64-char hex string
   - `APP_URL`, the public base URL
   - Optional: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, and the Resend key
     for notifications (absent tokens mean notifications are skipped)
3. Run `npm run db:migrate` to apply the Drizzle migrations
4. `npm run dev` and open the app

## Scripts

- `npm run dev`, `npm run build`, `npm run start`: the usual Next.js trio
- `npm test`: vitest suite
- `npm run lint`, `npm run typecheck`
- `npm run db:generate`, `npm run db:migrate`: Drizzle schema migrations

## Live

Production runs at https://formless-xi.vercel.app
