import { z } from 'zod';

/**
 * fields_json + config_json contracts (data.md §3.1/§3.2).
 * Unknown config keys are dropped by validation, never stored (§3.2).
 */

const FIELD_TYPES = ['name', 'email', 'message', 'text', 'select'] as const;

export const fieldSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'id must be 1..64 url-safe chars'),
    type: z.enum(FIELD_TYPES),
    label: z.string().min(1).max(120),
    required: z.boolean(),
    placeholder: z.string().max(200).optional(),
    options: z.array(z.string().min(1).max(200)).min(1).max(50).optional(),
  })
  .refine((f) => f.type !== 'select' || (f.options !== undefined && f.options.length > 0), {
    message: 'select fields require 1..50 options (F-T2)',
  })
  .refine((f) => f.type === 'select' || f.options === undefined, {
    message: 'options are only allowed on select fields',
  });

export const fieldsSchema = z
  .array(fieldSchema)
  .min(1, 'at least one field is required')
  .max(20, 'at most 20 fields')
  .refine((fields) => new Set(fields.map((f) => f.id)).size === fields.length, {
    message: 'duplicate field ids are not allowed',
  });

/** http/https only — `javascript:` and other schemes rejected (F-T5). */
export const httpUrlSchema = z
  .string()
  .max(2000)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'must be an http(s) URL');

export const configSchema = z
  .object({
    redirect_url: httpUrlSchema.optional(),
    telegram_chat_id: z.string().min(1).max(100).optional(),
    notify_email: z.string().email().max(200).optional(),
    honeypot_enabled: z.boolean().optional(),
    submit_label: z.string().min(1).max(60).optional(),
  })
  .strip();

export const formCreateSchema = z.object({
  name: z.string().min(1).max(120),
  fields: fieldsSchema,
  config: configSchema.default({}),
});

export const formUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  fields: fieldsSchema.optional(),
  config: configSchema.optional(),
});

export type FormField = z.infer<typeof fieldSchema>;
export type FormConfig = z.infer<typeof configSchema>;

export function validateFormCreate(body: unknown) {
  return formCreateSchema.safeParse(body);
}

export function validateFormUpdate(body: unknown) {
  return formUpdateSchema.safeParse(body);
}
