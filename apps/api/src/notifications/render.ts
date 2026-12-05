/**
 * Turning a template and an email's values into the message (Level 11).
 *
 * - {{key}}: the value, HTML-escaped (a name can never add HTML or a link).
 * - {{#key}} … {{/key}}: kept only when the value is not empty.
 * - {{portalUrl}}: WEB_ORIGIN + the email's path (only a path inside the portal).
 * - Codes (status, priority, category) are written as words.
 * The subject is plain text: no HTML, no line breaks.
 */
const WORDS: Record<string, Record<string, string>> = {
  status: {
    SUBMITTED: 'Submitted',
    HR_REVIEW: 'Under HR review',
    SHORTLISTED: 'Shortlisted',
    INTERVIEW: 'Interview',
    SELECTED: 'Selected',
    JOINED: 'Joined',
    REJECTED: 'Not selected',
    WITHDRAWN: 'Withdrawn',
  },
  priority: { LOW: 'low', MEDIUM: 'medium', HIGH: 'high', CRITICAL: 'critical', URGENT: 'urgent' },
  category: { ACTIVE_VACANCY: 'for an open vacancy', GENERAL: 'a general recommendation' },
};

const escape = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function value(values: Record<string, unknown>, key: string): string {
  const v = values[key];
  if (v === null || v === undefined) return '';
  const text = typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  return WORDS[key]?.[text] ?? text;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export function renderEmail(
  template: { subjectTemplate: string; bodyHtmlTemplate: string },
  payload: Record<string, unknown>,
  webOrigin: string,
): RenderedEmail {
  const path =
    typeof payload['path'] === 'string' && payload['path'].startsWith('/') ? payload['path'] : '/';
  const values: Record<string, unknown> = {
    ...payload,
    portalUrl: new URL(path.replace(/^\/+/, '/'), webOrigin).toString(),
  };
  const sections = (t: string) =>
    t.replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_, key: string, inner: string) =>
      value(values, key).trim() ? inner : '',
    );
  const fill = (t: string, html: boolean) =>
    sections(t).replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
      const v = value(values, key);
      if (!html) return v;
      return key === 'portalUrl' ? escape(v) : escape(v).replace(/\r?\n/g, '<br>');
    });

  const subject = fill(template.subjectTemplate, false).replace(/\s+/g, ' ').trim().slice(0, 250);
  const body = fill(template.bodyHtmlTemplate, true);
  const html = `<!doctype html><html><body style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2933">${body}<hr style="border:none;border-top:1px solid #d9dee3;margin:24px 0 12px"><p style="font-size:12px;color:#6b7785">ITCG Solutions Pvt Ltd · HR Recruitment. This email was sent automatically; please do not reply.</p></body></html>`;
  return { subject, html, text: toText(body) };
}

/** A plain-text copy for mail programs that do not show HTML. */
function toText(html: string) {
  return html
    .replace(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g, '$2: $1')
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/<\/p>/g, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
