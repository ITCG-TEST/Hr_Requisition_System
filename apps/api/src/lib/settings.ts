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
