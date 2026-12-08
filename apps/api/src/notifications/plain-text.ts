/**
 * Email templates are plain text (D-051). This turns a template written in the earlier
 * simple HTML into the same wording as plain text, keeping its {{values}}:
 *   <p>…</p>                → a paragraph (an empty line after it)
 *   <br>                    → a new line
 *   <a href="X">Label</a>   → "Label: X"
 *   <strong>, other tags    → removed (the words stay)
 * Used by the seed for templates still saved as HTML, edited ones included.
 */
const TAG = /<\/?[a-z][a-z0-9]*(\s[^<>]*)?\/?>/i;

export const looksLikeHtml = (text: string) => TAG.test(text);

export function htmlToPlain(html: string): string {
  return html
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '$2: $1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/?[a-z][a-z0-9]*(\s[^<>]*)?\/?>/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
