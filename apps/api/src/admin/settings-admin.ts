/**
 * Admin → Settings (admin.settings) and Email templates (admin.templates), A3 / D-046.
 *
 * Settings: only the known keys, each checked by its own rule (SETTING_RULES); the
 * default currency must be one of the allowed ones; a new consent wording gets a new
 * version by itself (referrals keep the wording and version they were given with).
 *
 * Templates: subject and text may change, but only with the values that email has
 * ({{requestNo}} …), sections that open and close, and no active content (scripts,
 * frames, forms, event attributes, javascript: or data: links). A preview shows the
 * email with made-up values. The standard wording can be put back.
 *
 * Every save carries what the admin saw (updatedAt) and is audited.
 */
import type { Request } from 'express';
import {
  SETTING_KEYS,
  SETTING_RULES,
  settingsChangeSchema,
  templateChangeSchema,
  templatePreviewSchema,
  type CurrentUser,
  type SettingKey,
  type SettingsView,
  type TemplateDetail,
  type TemplateItem,
  type TemplatePreview,
} from '@hr/shared';
import { z } from 'zod';
import { auditData } from '../audit/audit-log';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { conflict, notFound } from '../lib/errors';
import { looksLikeHtml } from '../notifications/plain-text';
import { renderEmail } from '../notifications/render';
import { TEMPLATE_TEXTS } from '../notifications/templates';
import { fieldError } from '../requisitions/requisition-service';

const STALE = 'Someone else changed this meanwhile. Please reload and try again.';
const VERSION_KEY = 'referral.consent_version';

/** Made-up values for previews. */
const SAMPLE: Record<string, unknown> = {
  recipientName: 'Asha Mehta',
  requestNo: 'HR-2026-0042',
  jobRole: 'Software Engineer',
  vacancyCount: 2,
  priority: 'HIGH',
  requesterName: 'Asha Mehta',
  managerName: 'Rahul Shah',
  remarks: 'Please add the budget for the second position.',
  referralNo: 'REF-2026-0007',
  candidateName: 'Neha Patel',
  status: 'SHORTLISTED',
  referrerName: 'Kiran Joshi',
  category: 'ACTIVE_VACANCY',
  round: 1,
  when: '10 Dec 2026, 11:30',
  interviewType: 'Technical',
  joiningDate: '15 Dec 2026',
  filled: 1,
  path: '/',
};

/** The values a template may use: those of its standard wording, plus two for all. */
export function placeholdersOf(code: string): string[] {
  const standard = TEMPLATE_TEXTS[code];
  const found = standard
    ? [...`${standard.subject} ${standard.body}`.matchAll(/\{\{[#/]?(\w+)\}\}/g)].map((m) => m[1]!)
    : [];
  return [...new Set(['recipientName', 'portalUrl', ...found])].sort();
}

/** Problems with a subject or text, as field errors (empty = fine). */
export function templateProblems(code: string, subject: string, body: string) {
  const allowed = new Set(placeholdersOf(code));
  const problems: { path: string; message: string }[] = [];
  for (const [path, text] of [
    ['subject', subject],
    ['body', body],
  ] as const) {
    const unknown = [...text.matchAll(/\{\{[#/]?(\w*)\}\}/g)]
      .map((m) => m[1]!)
      .filter((k) => !allowed.has(k));
    if (unknown.length) {
      problems.push({
        path,
        message: `Not a value of this email: ${[...new Set(unknown)].map((k) => `{{${k}}}`).join(', ')}`,
      });
    }
    const opens = [...text.matchAll(/\{\{#(\w+)\}\}/g)].map((m) => m[1]);
    const closes = [...text.matchAll(/\{\{\/(\w+)\}\}/g)].map((m) => m[1]);
    if (opens.sort().join() !== closes.sort().join()) {
      problems.push({ path, message: 'Every {{#name}} needs its {{/name}}' });
    }
  }
  // Plain text (D-051): tags would arrive as written, so they are refused with a hint.
  if (looksLikeHtml(subject))
    problems.push({ path: 'subject', message: 'Write plain text, without HTML tags' });
  if (looksLikeHtml(body)) {
    problems.push({
      path: 'body',
      message:
        'Write plain text, without HTML tags such as <p>. An empty line starts a new paragraph; write a link as its address.',
    });
  }
  return problems;
}

const validTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const nextVersion = (v: unknown) => {
  const m = typeof v === 'string' ? /^v(\d+)$/.exec(v) : null;
  return m ? `v${Number(m[1]) + 1}` : 'v2';
};

export function createSettingsAdmin(prisma: PrismaClient, webOrigin: string) {
  // ---- settings -------------------------------------------------------------
  async function view(): Promise<SettingsView> {
    const rows = await prisma.systemSetting.findMany({
      where: { key: { in: [...SETTING_KEYS, VERSION_KEY] } },
      include: { updatedBy: { select: { fullName: true } } },
    });
    return {
      items: SETTING_KEYS.map((key) => {
        const r = rows.find((x) => x.key === key);
        return {
          key,
          value: r?.value ?? null,
          description: r?.description ?? '',
          updatedAt: r?.updatedAt.toISOString() ?? null,
          updatedBy: r?.updatedBy?.fullName ?? null,
        };
      }),
      consentVersion:
        (rows.find((x) => x.key === VERSION_KEY)?.value as string | undefined) ?? null,
    };
  }

  async function change(req: Request, user: CurrentUser, body: unknown): Promise<SettingsView> {
    const { changes } = settingsChangeSchema.parse(body);
    // Each value by its own rule.
    const bad: { path: string; message: string }[] = [];
    const values = new Map<SettingKey, unknown>();
    for (const c of changes) {
      const parsed = (SETTING_RULES[c.key] as z.ZodType).safeParse(c.value);
      if (!parsed.success) bad.push({ path: c.key, message: parsed.error.issues[0]!.message });
      else values.set(c.key, parsed.data);
    }
    let tz = values.get('default_time_zone');
    // India's zone is saved by its current name, whatever a browser called it.
    if (tz === 'Asia/Calcutta') values.set('default_time_zone', (tz = 'Asia/Kolkata'));
    if (typeof tz === 'string' && !validTimeZone(tz)) {
      bad.push({ path: 'default_time_zone', message: 'Not a time zone, e.g. Asia/Kolkata' });
    }
    if (bad.length) throw fieldError(bad);

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('system_settings', 0))`;
      const rows = await tx.systemSetting.findMany({
        where: { key: { in: [...SETTING_KEYS, VERSION_KEY] } },
      });
      for (const c of changes) {
        const seen = rows.find((r) => r.key === c.key)?.updatedAt.toISOString() ?? null;
        if (seen !== (c.seenUpdatedAt ? new Date(c.seenUpdatedAt).toISOString() : null)) {
          throw conflict(STALE);
        }
      }
      // Together: the default currency must be allowed.
      const current = (key: SettingKey) =>
        values.has(key) ? values.get(key) : rows.find((r) => r.key === key)?.value;
      const allowed = current('allowed_currencies');
      const def = current('default_currency');
      if (Array.isArray(allowed) && typeof def === 'string' && !allowed.includes(def)) {
        throw fieldError([
          { path: 'default_currency', message: 'Must be one of the allowed currencies' },
        ]);
      }
      const audit: Record<string, { from: unknown; to: unknown }> = {};
      for (const [key, value] of values) {
        const before = rows.find((r) => r.key === key)?.value ?? null;
        if (JSON.stringify(before) === JSON.stringify(value)) continue;
        await tx.systemSetting.upsert({
          where: { key },
          update: { value: value as Prisma.InputJsonValue, updatedById: user.id },
          create: { key, value: value as Prisma.InputJsonValue, updatedById: user.id },
        });
        audit[key] =
          key === 'referral.consent_text'
            ? { from: 'previous wording', to: 'new wording' }
            : { from: before, to: value };
        if (key === 'referral.consent_text') {
          const version = nextVersion(rows.find((r) => r.key === VERSION_KEY)?.value);
          await tx.systemSetting.upsert({
            where: { key: VERSION_KEY },
            update: { value: version, updatedById: user.id },
            create: { key: VERSION_KEY, value: version, updatedById: user.id },
          });
          audit[VERSION_KEY] = {
            from: rows.find((r) => r.key === VERSION_KEY)?.value ?? null,
            to: version,
          };
        }
      }
      if (Object.keys(audit).length) {
        await tx.auditLog.create({
          data: auditData(req, {
            action: 'settings.changed',
            entityType: 'system_setting',
            changes: audit as Prisma.InputJsonObject,
          }),
        });
      }
    });
    return view();
  }

  // ---- templates -------------------------------------------------------------
  const include = { updatedBy: { select: { fullName: true } } } as const;
  type Row = Prisma.NotificationTemplateGetPayload<{ include: typeof include }>;
  const toItem = (t: Row): TemplateItem => {
    const standard = TEMPLATE_TEXTS[t.code];
    return {
      code: t.code,
      name: t.name,
      subject: t.subjectTemplate,
      isActive: t.isActive,
      edited: standard
        ? standard.subject !== t.subjectTemplate || standard.body !== t.bodyHtmlTemplate
        : false,
      updatedAt: t.updatedAt.toISOString(),
      updatedBy: t.updatedBy?.fullName ?? null,
    };
  };

  async function templates(): Promise<TemplateItem[]> {
    const rows = await prisma.notificationTemplate.findMany({ include, orderBy: { name: 'asc' } });
    return rows.map(toItem);
  }

  async function template(code: string): Promise<TemplateDetail> {
    const t = await prisma.notificationTemplate.findUnique({ where: { code }, include });
    if (!t) throw notFound('Template not found');
    const standard = TEMPLATE_TEXTS[code];
    return {
      ...toItem(t),
      body: t.bodyHtmlTemplate,
      placeholders: placeholdersOf(code),
      standard: standard ? { subject: standard.subject, body: standard.body } : null,
    };
  }

  async function saveTemplate(
    req: Request,
    user: CurrentUser,
    code: string,
    data: { subject: string; body: string; isActive: boolean },
    updatedAt: string,
    action: string,
  ) {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM notification_templates WHERE code = ${code} FOR UPDATE`;
      const t = await tx.notificationTemplate.findUnique({ where: { code } });
      if (!t) throw notFound('Template not found');
      if (t.updatedAt.toISOString() !== new Date(updatedAt).toISOString()) throw conflict(STALE);
      await tx.notificationTemplate.update({
        where: { code },
        data: {
          subjectTemplate: data.subject,
          bodyHtmlTemplate: data.body,
          isActive: data.isActive,
          updatedById: user.id,
        },
      });
      await tx.auditLog.create({
        data: auditData(req, {
          action,
          entityType: 'notification_template',
          entityId: t.id,
          changes: {
            code,
            subjectChanged: t.subjectTemplate !== data.subject,
            textChanged: t.bodyHtmlTemplate !== data.body,
            isActive: { from: t.isActive, to: data.isActive },
          },
        }),
      });
    });
    return template(code);
  }

  async function updateTemplate(req: Request, user: CurrentUser, code: string, body: unknown) {
    const input = templateChangeSchema.parse(body);
    const problems = templateProblems(code, input.subject, input.body);
    if (problems.length) throw fieldError(problems);
    return saveTemplate(req, user, code, input, input.updatedAt, 'template.changed');
  }

  async function resetTemplate(req: Request, user: CurrentUser, code: string, body: unknown) {
    const { updatedAt } = z.object({ updatedAt: z.iso.datetime({ offset: true }) }).parse(body);
    const standard = TEMPLATE_TEXTS[code];
    if (!standard) throw notFound('This template has no standard wording');
    const t = await prisma.notificationTemplate.findUnique({ where: { code } });
    if (!t) throw notFound('Template not found');
    return saveTemplate(
      req,
      user,
      code,
      { subject: standard.subject, body: standard.body, isActive: t.isActive },
      updatedAt,
      'template.reset',
    );
  }

  async function preview(code: string, body: unknown): Promise<TemplatePreview> {
    const input = templatePreviewSchema.parse(body);
    if (!(await prisma.notificationTemplate.count({ where: { code } }))) {
      throw notFound('Template not found');
    }
    const problems = templateProblems(code, input.subject, input.body);
    if (problems.length) throw fieldError(problems);
    return renderEmail(
      { subjectTemplate: input.subject, bodyHtmlTemplate: input.body },
      SAMPLE,
      webOrigin,
    );
  }

  return { view, change, templates, template, updateTemplate, resetTemplate, preview };
}
export type SettingsAdmin = ReturnType<typeof createSettingsAdmin>;
