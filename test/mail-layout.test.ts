import { describe, expect, it } from 'vitest';
import { commentMail } from '../src/dashboards/comment-mail.js';
import { invitationMail, resetMail, twoFactorAlertMail } from '../src/mail.js';
import { investigationMail } from '../src/investigations/mail.js';
import { deliveryMail } from '../src/schedules/mail.js';

/** The platform's emails share one look, with a button and the link written out, and their plain text. */

const l = { locale: 'en-US', timeZone: 'UTC' };

describe('emails', () => {
  it('give an invitation, a new password and a two-step alert a button, in the reader’s language', () => {
    const invite = invitationMail(
      { to: 'eva@demo.com', url: 'https://bi.example.com/invite/abc?x=1&y=2', invitedBy: 'Ana <ana>', kind: 'team', team: 'Spain', organization: 'Demo', role: 'editor', expiresAt: new Date('2026-12-20T10:00:00Z') },
      l,
    );
    expect(invite.html).toContain('>Accept the invitation</a>');
    expect(invite.html).toContain('href="https://bi.example.com/invite/abc?x=1&amp;y=2"');
    // What people typed is never markup.
    expect(invite.html).toContain('Ana &lt;ana&gt;');
    expect(invite.html).not.toContain('<ana>');
    expect(invite.text).toContain('https://bi.example.com/invite/abc?x=1&y=2');

    const reset = resetMail({ to: 'eva@demo.com', url: 'https://bi.example.com/reset/xyz', expiresAt: new Date('2026-12-20T10:00:00Z') }, { ...l, language: 'es' });
    expect(reset.html).toContain('lang="es"');
    expect(reset.html).toContain('>Elegir una contraseña nueva</a>');

    const alert = twoFactorAlertMail({ to: 'eva@demo.com', at: new Date('2026-12-10T10:00:00Z'), address: '203.0.113.5', url: 'https://bi.example.com/security' }, l);
    expect(alert.html).toContain('>Change my password</a>');
    expect(alert.html).toContain('203.0.113.5');
  });

  it('quote a comment in the same layout', () => {
    const m = commentMail({ to: 'ana@demo.com', why: 'mention', author: 'Luis', dashboard: 'Sales', block: 'By campaign', body: '@Ana <b>why</b>?', url: 'https://bi.example.com/d/sales?comments=1', language: 'en' });
    expect(m.html).toContain('<blockquote');
    expect(m.html).toContain('@Ana &lt;b&gt;why&lt;/b&gt;?');
    expect(m.html).toContain('href="https://bi.example.com/d/sales?comments=1"');
  });

  it('draw deliveries and scheduled questions on the same page, with the link to stop them in the footer and for the mail program', () => {
    const page = (html: string | undefined) => (html ?? '').split('\n')[2] ?? '';
    const plain = resetMail({ to: 'eva@demo.com', url: 'https://bi.example.com/reset/xyz', expiresAt: new Date('2026-12-20T10:00:00Z') }, l);
    const when = { frequency: 'weekly', weekday: 1, month_day: null, hour: 8 } as const;
    const delivery = deliveryMail(
      {
        to: 'a@b.c',
        title: 'Sales',
        team: 'Spain',
        url: 'https://bi.example.com/d/sales',
        periods: [],
        figures: [{ label: 'Total', value: '240', change: null, failed: false, mixed: false }],
        loadedAt: new Date('2026-12-01T07:00:00Z'),
        scheduledBy: 'Ana',
        when,
        timeZone: 'UTC',
        failedSources: 0,
        attachments: [],
        test: false,
        stopUrl: 'https://bi.example.com/unsubscribe/k1',
      },
      l,
    );
    const question = investigationMail({
      to: 'ana@demo.com',
      question: 'Did returns rise?',
      alertWhen: null,
      answer: { conclusion: 'They did not.', findings: [], unverified: [], next_step: '', tables: [], charts: [] } as never,
      url: null,
      team: 'Spain',
      scheduledBy: 'Ana',
      when,
      timeZone: 'UTC',
      ranAt: new Date('2026-12-07T07:05:00Z'),
      stopUrl: 'https://bi.example.com/unsubscribe/k2',
      language: 'en',
      locale: 'en-GB',
    });
    for (const [m, key] of [
      [delivery, 'k1'],
      [question, 'k2'],
    ] as const) {
      expect(page(m.html)).toBe(page(plain.html));
      expect(m.html).toContain('max-width:640px');
      expect(m.html).toContain(`<a href="https://bi.example.com/unsubscribe/${key}" style="color:#6b7280;">`);
      expect(m.headers).toEqual({ 'List-Unsubscribe': `<https://bi.example.com/unsubscribe/${key}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    }
    expect(delivery.html).toContain('>Open the dashboard</a>');
    expect(plain.headers).toBeUndefined();
  });
});
