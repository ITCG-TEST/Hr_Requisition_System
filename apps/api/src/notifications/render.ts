/**
 * Turning a template and an email's values into the message (Level 11).
 *
 * - The template is plain text (D-051). The plain-text email is exactly that text; the
 *   HTML copy escapes all of it (see toHtml), so nothing anyone typed (a template, a
 *   name, remarks) can add formatting, scripts or links.
 * - {{key}}: the value. {{#key}} … {{/key}}: kept only when the value is not empty.
 * - {{portalUrl}}: WEB_ORIGIN + the email's path (only a path inside the portal).
 * - Codes (status, priority, category) are written as words.
 * The subject is one line.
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

const FOOTER =
  'ITCG Solutions Pvt Ltd · HR Recruitment. This email was sent automatically; please do not reply.';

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
  // The column keeps its first name; what it holds is plain text (D-051).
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
  const fill = (t: string) =>
    sections(t).replace(/\{\{(\w+)\}\}/g, (_, key: string) => value(values, key));

  const subject = fill(template.subjectTemplate).replace(/\s+/g, ' ').trim().slice(0, 250);
  const text = fill(template.bodyHtmlTemplate)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const html =
    '<!doctype html><html><body style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2933">' +
    toHtml(text, webOrigin) +
    '<hr style="border:none;border-top:1px solid #d9dee3;margin:24px 0 12px">' +
    `<p style="font-size:12px;color:#6b7785">${escape(FOOTER)}</p></body></html>`;
  return { subject, html, text: `${text}\n\n--\n${FOOTER}` };
}

/**
 * The same words for mail programs that show HTML: everything escaped, paragraphs and
 * line breaks kept, and only addresses inside the portal made clickable.
 */
function toHtml(text: string, webOrigin: string) {
  const origin = escape(new URL(webOrigin).origin);
  return text
    .split(/\n{2,}/)
    .map((paragraph) => {
      const html = escape(paragraph)
        .replace(/https?:\/\/[^\s<]+/g, (url) =>
          url === origin || url.startsWith(`${origin}/`) ? `<a href="${url}">${url}</a>` : url,
        )
        .replace(/\n/g, '<br>');
      return `<p>${html}</p>`;
    })
    .join('');
}
