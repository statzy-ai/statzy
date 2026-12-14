/**
 * One look for the platform's emails: a card on a light page, in inline
 * styles that mail programs keep. `mailHtml` draws the plain ones (a heading,
 * a few lines, an optional quote, one button and a footer); deliveries and
 * scheduled questions draw their own rows (figures, an alert's banner, an
 * answer) on the same page with `mailShell`, `mailButton` and `mailFooter`.
 * Each message has its plain text too, for programs that show no HTML.
 */

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The layout's accent: the platform's emerald. */
export const ACCENT = '#047857';

/** The page every email is drawn on: a white card of rows (each a `<tr>`), 600 px wide unless said otherwise. */
export function mailShell(p: { lang: string; title: string; rows: string[]; width?: number }): string {
  return `<!doctype html>
<html lang="${esc(p.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(p.title)}</title></head>
<body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${p.width ?? 600}px;margin:0 auto;background:#ffffff;border-radius:12px;">
${p.rows.filter(Boolean).join('\n')}
</table>
</body></html>`;
}

/** The card's button, to what the email is about. */
export const mailButton = (label: string, url: string) =>
  `<a href="${esc(url)}" style="display:inline-block;padding:10px 16px;background:${ACCENT};color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:600;">${esc(label)}</a>`;

/** The card's last row: why the person gets the email and, for what comes on a schedule, the link to stop it. */
export function mailFooter(text: string, stop?: { label: string; url: string } | null): string {
  const link = stop ? ` <a href="${esc(stop.url)}" style="color:#6b7280;">${esc(stop.label)}</a>` : '';
  return `<tr><td style="padding:16px 24px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;">${esc(text)}${link}</td></tr>`;
}

/** The headers that let a mail program stop what comes on a schedule with one click (RFC 8058): it posts to the same link. */
export const stopHeaders = (url: string | null | undefined): { headers?: Record<string, string> } =>
  url ? { headers: { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {};

export interface MailParts {
  /** The language of the text, for the page and for screen readers. */
  lang: string;
  heading: string;
  /** A short line under the heading. */
  meta?: string;
  /** Paragraphs, as plain text. */
  lines: string[];
  /** A quoted text (a comment). */
  quote?: string;
  action?: { label: string; url: string };
  /** Lines after the button: until when a link works, what to do if it was not you. */
  after?: string[];
  footer?: string;
}

export function mailHtml(p: MailParts): string {
  const paragraph = (t: string) => `<p style="margin:0 0 12px;font-size:15px;line-height:22px;">${esc(t)}</p>`;
  const quote = p.quote
    ? `\n<blockquote style="margin:0;padding:10px 14px;border-left:3px solid ${ACCENT};background:#f9fafb;font-size:15px;line-height:22px;white-space:pre-wrap;">${esc(p.quote)}</blockquote>`
    : '';
  return mailShell({
    lang: p.lang,
    title: p.heading,
    rows: [
      `<tr><td style="padding:24px 24px 8px;">
<h1 style="margin:0 0 6px;font-size:18px;line-height:25px;">${esc(p.heading)}</h1>
${p.meta ? `<p style="margin:0;font-size:13px;color:#6b7280;">${esc(p.meta)}</p>\n` : ''}</td></tr>`,
      `<tr><td style="padding:8px 24px;">
${p.lines.map(paragraph).join('\n')}${quote}
</td></tr>`,
      p.action
        ? `<tr><td style="padding:8px 24px 16px;">
${mailButton(p.action.label, p.action.url)}
<p style="margin:10px 0 0;font-size:12px;line-height:18px;color:#6b7280;word-break:break-all;">${esc(p.action.url)}</p>
</td></tr>`
        : '',
      p.after?.length ? `<tr><td style="padding:0 24px 16px;">${p.after.map((t) => `<p style="margin:0 0 8px;font-size:13px;line-height:19px;color:#374151;">${esc(t)}</p>`).join('')}</td></tr>` : '',
      p.footer ? mailFooter(p.footer) : '',
    ],
  });
}
