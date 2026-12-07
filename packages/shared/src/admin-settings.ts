/**
 * Admin → Settings and Email templates (A3).
 * Only known settings can be changed, each with its own rule; every change is audited.
 */
import { z } from 'zod';

const currency = z.string().regex(/^[A-Z]{3}$/, 'Three capital letters, e.g. INR');
const hours = z.number().int().min(1, 'At least 1').max(720, 'At most 720 (30 days)');
export const UPLOAD_TYPES = {
  'application/pdf': 'PDF',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word (.docx)',
} as const;

/** The settings Admin can change, and the rule for each. */
export const SETTING_RULES = {
  default_time_zone: z.string().min(1).max(60),
  default_currency: currency,
  allowed_currencies: z.array(currency).min(1, 'Keep at least one currency').max(10),
  max_upload_mb: z.number().int().min(1, 'At least 1 MB').max(25, 'At most 25 MB'),
  allowed_upload_types: z
    .array(z.enum(Object.keys(UPLOAD_TYPES) as [keyof typeof UPLOAD_TYPES]))
    .min(1, 'Allow at least one kind of file'),
  'import.max_upload_mb': z.number().int().min(1, 'At least 1 MB').max(25, 'At most 25 MB'),
  'import.max_rows': z.number().int().min(100, 'At least 100').max(20_000, 'At most 20,000'),
  'referral.enabled': z.boolean(),
  'referral.consent_text': z
    .string()
    .trim()
    .min(20, 'Write the full consent wording')
    .max(2000, 'This is too long'),
  approval_reminder_hours: hours,
  verification_reminder_hours: hours,
} as const;
export type SettingKey = keyof typeof SETTING_RULES;
export const SETTING_KEYS = Object.keys(SETTING_RULES) as SettingKey[];

export interface SettingItem {
  key: SettingKey;
  value: unknown;
  description: string;
  updatedAt: string | null;
  updatedBy: string | null;
}
export interface SettingsView {
  items: SettingItem[];
  /** The consent wording's version (changes by itself when the wording changes). */
  consentVersion: string | null;
}

/** PATCH /admin/settings — the changed settings, each with the updatedAt seen (null: new). */
export const settingsChangeSchema = z.object({
  changes: z
    .array(
      z.object({
        key: z.enum(SETTING_KEYS as [SettingKey, ...SettingKey[]]),
        value: z.unknown(),
        seenUpdatedAt: z.string().nullable(),
      }),
    )
    .min(1, 'Nothing to save'),
});
export type SettingsChange = z.input<typeof settingsChangeSchema>;

// ---- email templates ----------------------------------------------------------
export interface TemplateItem {
  code: string;
  name: string;
  subject: string;
  isActive: boolean;
  /** Differs from the standard wording. */
  edited: boolean;
  updatedAt: string;
  updatedBy: string | null;
}
export interface TemplateDetail extends TemplateItem {
  body: string;
  /** The values this email can show, e.g. {{requestNo}}. */
  placeholders: string[];
  standard: { subject: string; body: string } | null;
}

export const templateChangeSchema = z.object({
  subject: z
    .string()
    .trim()
    .min(3, 'Write a subject')
    .max(300, 'At most 300 characters')
    .refine((s) => !/[\r\n]/.test(s), 'One line only'),
  body: z.string().trim().min(10, 'Write the email text').max(20_000, 'This is too long'),
  isActive: z.boolean(),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type TemplateChange = z.input<typeof templateChangeSchema>;

export const templatePreviewSchema = z.object({
  subject: z.string().max(300),
  body: z.string().max(20_000),
});
export interface TemplatePreview {
  subject: string;
  html: string;
  text: string;
}
