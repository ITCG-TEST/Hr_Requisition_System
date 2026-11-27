/**
 * System settings stored in the database (`system_settings`, D-007), so they
 * can be changed by Admin without a code change. Safe fallbacks if missing.
 */
import type { PrismaClient } from '../db/client';

export interface CompanySettings {
  timeZone: string;
  defaultCurrency: string;
  allowedCurrencies: string[];
}

const FALLBACK: CompanySettings = {
  timeZone: 'Asia/Kolkata',
  defaultCurrency: 'INR',
  allowedCurrencies: ['INR'],
};

export async function loadCompanySettings(prisma: PrismaClient): Promise<CompanySettings> {
  const rows = await prisma.systemSetting.findMany({
    where: { key: { in: ['default_time_zone', 'default_currency', 'allowed_currencies'] } },
  });
  const value = (key: string) => rows.find((r) => r.key === key)?.value;

  const timeZone = value('default_time_zone');
  const defaultCurrency = value('default_currency');
  const allowed = value('allowed_currencies');
  return {
    timeZone: typeof timeZone === 'string' ? timeZone : FALLBACK.timeZone,
    defaultCurrency:
      typeof defaultCurrency === 'string' ? defaultCurrency : FALLBACK.defaultCurrency,
    allowedCurrencies:
      Array.isArray(allowed) && allowed.every((c) => typeof c === 'string')
        ? (allowed as string[])
        : FALLBACK.allowedCurrencies,
  };
}

export interface ImportSettings {
  maxUploadMb: number;
  maxRows: number;
}

export async function loadImportSettings(prisma: PrismaClient): Promise<ImportSettings> {
  const rows = await prisma.systemSetting.findMany({
    where: { key: { in: ['import.max_upload_mb', 'import.max_rows'] } },
  });
  const number = (key: string, fallback: number, max: number) => {
    const value = rows.find((r) => r.key === key)?.value;
    return typeof value === 'number' && value > 0 ? Math.min(value, max) : fallback;
  };
  return {
    maxUploadMb: number('import.max_upload_mb', 10, 25),
    maxRows: number('import.max_rows', 5000, 20_000),
  };
}

export interface ReferralSettings {
  enabled: boolean;
  consentText: string;
  consentVersion: string;
  maxUploadMb: number;
  /** MIME types, as detected from the file's content. */
  allowedTypes: string[];
}

export async function loadReferralSettings(prisma: PrismaClient): Promise<ReferralSettings> {
  const rows = await prisma.systemSetting.findMany({
    where: {
      key: {
        in: [
          'referral.enabled',
          'referral.consent_text',
          'referral.consent_version',
          'max_upload_mb',
          'allowed_upload_types',
        ],
      },
    },
  });
  const value = (key: string) => rows.find((r) => r.key === key)?.value;
  const consentText = value('referral.consent_text');
  const consentVersion = value('referral.consent_version');
  const maxUploadMb = value('max_upload_mb');
  const allowed = value('allowed_upload_types');
  const hasConsent = typeof consentText === 'string' && typeof consentVersion === 'string';
  return {
    // Without a consent wording nobody can consent, so referrals are off.
    enabled: value('referral.enabled') === true && hasConsent,
    consentText: hasConsent ? consentText : '',
    consentVersion: hasConsent ? consentVersion : '',
    maxUploadMb:
      typeof maxUploadMb === 'number' && maxUploadMb > 0 ? Math.min(maxUploadMb, 25) : 10,
    allowedTypes: Array.isArray(allowed)
      ? allowed.filter((t): t is string => typeof t === 'string')
      : [],
  };
}
