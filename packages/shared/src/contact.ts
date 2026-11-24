/** Phone and email in ONE comparable form, so the same person is recognised (design §candidates). */

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

/**
 * Digits only, with country code (default India, 91). Returns null if it can't be a phone number.
 *   "98765 43210", "098765-43210", "+91 98765 43210" → "919876543210"
 */
export function normalizePhone(phone: string): string | null {
  const text = phone.trim();
  if (!/^\+?[\d\s().-]+$/.test(text)) return null;
  let digits = text.replace(/\D/g, '');
  if (text.startsWith('+')) {
    // already international
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = `91${digits.slice(1)}`;
  } else if (digits.length === 10) {
    digits = `91${digits}`;
  }
  if (digits.startsWith('91') && digits.length !== 12) return null;
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}
