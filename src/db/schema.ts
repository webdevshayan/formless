import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/** Contracts: data.md §1–6. Timestamps are INTEGER unix seconds; IDs are TEXT UUIDs. */

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  planTier: text('plan_tier').notNull().default('free'),
  createdAt: integer('created_at').notNull(),
}, (t) => [uniqueIndex('users_email_uq').on(t.email)]);

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('sess_user_idx').on(t.userId)]);

export const forms = sqliteTable('forms', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  fieldsJson: text('fields_json').notNull(),
  configJson: text('config_json').notNull(),
  quotaUsed: integer('quota_used').notNull().default(0),
  quotaPeriod: text('quota_period').notNull().default(''),
  createdAt: integer('created_at').notNull(),
}, (t) => [
  uniqueIndex('forms_slug_uq').on(t.slug),
  index('forms_user_idx').on(t.userId),
]);

export const submissions = sqliteTable('submissions', {
  id: text('id').primaryKey(),
  formId: text('form_id').notNull().references(() => forms.id, { onDelete: 'cascade' }),
  dataJson: text('data_json').notNull(),
  ipHash: text('ip_hash').notNull(),
  spamScore: integer('spam_score').notNull().default(0),
  spamFlags: text('spam_flags').notNull().default('[]'),
  createdAt: integer('created_at').notNull(),
  notifiedAt: integer('notified_at'),
}, (t) => [
  index('subs_form_created_idx').on(t.formId, t.createdAt),
  index('subs_form_ip_idx').on(t.formId, t.ipHash, t.createdAt),
  index('subs_form_score_idx').on(t.formId, t.spamScore),
]);

export const notificationDeliveries = sqliteTable('notification_deliveries', {
  id: text('id').primaryKey(),
  submissionId: text('submission_id').notNull().references(() => submissions.id, { onDelete: 'cascade' }),
  formId: text('form_id').notNull().references(() => forms.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  status: text('status').notNull(),
  attempts: integer('attempts').notNull().default(1),
  errorText: text('error_text'),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('deliveries_sub_idx').on(t.submissionId)]);

/**
 * QA fix: per-(form, ip) rate-limit hits for the 10/min submit limiter. The
 * hit is recorded by a single conditional INSERT ... SELECT (see
 * ratelimit-db.ts) BEFORE counting, so a parallel burst can never all read a
 * stale count (the old read-count-then-check-then-write pattern never fired
 * under latency). Rows are prunable (created_at); only the current sliding
 * window is ever counted.
 */
export const rateLimitHits = sqliteTable('rate_limit_hits', {
  id: text('id').primaryKey(),
  formId: text('form_id').notNull().references(() => forms.id, { onDelete: 'cascade' }),
  ipHash: text('ip_hash').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('rate_hits_window_idx').on(t.formId, t.ipHash, t.createdAt)]);
