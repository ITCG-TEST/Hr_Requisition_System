/** Level 11 — emails: the wording, the worker and the two ways of sending (test database). */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  graphMailer,
  MailError,
  type Mailer,
  type OutgoingEmail,
} from '../../src/notifications/mailer';
import { htmlToPlain, looksLikeHtml } from '../../src/notifications/plain-text';
import { renderEmail } from '../../src/notifications/render';
import { TEMPLATE_TEXTS } from '../../src/notifications/templates';
import { createEmailWorker, MAX_ATTEMPTS } from '../../src/notifications/worker';
import { testPrisma as prisma } from '../http/helpers';

const ORIGIN = 'https://hr.example.com';

describe('the wording', () => {
  const t = (code: string) => ({
    subjectTemplate: TEMPLATE_TEXTS[code]!.subject,
    bodyHtmlTemplate: TEMPLATE_TEXTS[code]!.body,
  });

  it('fills the values, escapes them, writes codes as words, links into the portal', () => {
    const m = renderEmail(
      t('REFERRAL_STATUS_UPDATED'),
      {
        recipientName: 'Asha <b>R</b>',
        referralNo: 'REF-2026-0009',
        candidateName: 'Ravi & Co',
        status: 'HR_REVIEW',
        path: '/referrals/abc',
      },
      ORIGIN,
    );
    expect(m.subject).toBe('Your referral REF-2026-0009: Under HR review');
    expect(m.html).toContain('Dear Asha &lt;b&gt;R&lt;/b&gt;');
    expect(m.html).toContain('Ravi &amp; Co');
    expect(m.html).toContain(
      '<a href="https://hr.example.com/referrals/abc">https://hr.example.com/referrals/abc</a>',
    );
    expect(m.text).toContain('Open my referral: https://hr.example.com/referrals/abc');
    expect(m.text).toContain('Dear Asha <b>R</b>');
  });

  it('remarks only when there are some, with their line breaks; a path outside the portal is not followed', () => {
    const base = {
      requestNo: 'HR-2026-0001',
      jobRole: 'Tester',
      vacancyCount: 2,
      priority: 'HIGH',
      requesterName: 'Dev Employee',
      managerName: 'Dev Manager',
      recipientName: 'Dev Employee',
    };
    const without = renderEmail(
      t('REQ_MANAGER_REJECTED'),
      { ...base, remarks: null, path: '//evil.example/x' },
      ORIGIN,
    );
    expect(without.html).not.toContain('Reason');
    expect(without.html).toContain('href="https://hr.example.com/evil.example/x"');
    const withRemarks = renderEmail(
      t('REQ_MANAGER_REJECTED'),
      { ...base, remarks: 'Budget\nnext year', path: '/requisitions/1' },
      ORIGIN,
    );
    expect(withRemarks.html).toContain('<p>Reason:<br>Budget<br>next year</p>');
    expect(withRemarks.text).toContain('Reason:\nBudget\nnext year\n\nOpen the requisition:');
    expect(withRemarks.html).toContain('priority high');
    expect(withRemarks.subject).not.toMatch(/[<>\n]/);
  });

  it('every template in use has real wording, in plain text', () => {
    for (const [code, text] of Object.entries(TEMPLATE_TEXTS)) {
      expect(text.subject, code).not.toMatch(/^\[HR Recruitment\]/);
      expect(text.body, code).toContain('{{portalUrl}}');
      expect(looksLikeHtml(text.body), code).toBe(false);
    }
  });

  it('plain text (D-051): typed HTML stays words, only portal addresses become links', () => {
    const m = renderEmail(
      {
        subjectTemplate: 'Hello',
        bodyHtmlTemplate:
          'Dear {{recipientName}},\r\n\r\n\r\n<b>Bold?</b> <script>x()</script>\nOther: https://evil.example/x\n\nOpen: {{portalUrl}}',
      },
      { recipientName: 'Asha', remarks: 'https://evil.example/y', path: '/a' },
      ORIGIN,
    );
    expect(m.html).toContain('&lt;b&gt;Bold?&lt;/b&gt; &lt;script&gt;x()&lt;/script&gt;<br>');
    expect(m.html).toContain('Other: https://evil.example/x</p>');
    expect(m.html).not.toContain('href="https://evil');
    expect(m.html).toContain('<a href="https://hr.example.com/a">');
    expect(m.html).not.toMatch(/<script|<b>/);
    expect(m.text).toMatch(/^Dear Asha,\n\n<b>Bold\?<\/b>/); // three empty lines become one
    expect(m.text).toContain('\n--\nITCG Solutions Pvt Ltd');
  });

  it('htmlToPlain turns the earlier HTML wording into the same plain words', () => {
    expect(
      htmlToPlain(
        '<p>Dear {{recipientName}},</p><p><strong>{{candidateName}}</strong> joined &amp; more<br>next</p>{{#remarks}}<p><strong>Reason:</strong><br>{{remarks}}</p>{{/remarks}}<p><a href="{{portalUrl}}">Open it</a></p>',
      ),
    ).toBe(
      'Dear {{recipientName}},\n\n{{candidateName}} joined & more\nnext\n\n{{#remarks}}Reason:\n{{remarks}}\n\n{{/remarks}}Open it: {{portalUrl}}',
    );
  });
});

// ---------------------------------------------------------------------------
function fakeMailer(answer: (e: OutgoingEmail) => void = () => undefined) {
  const sent: OutgoingEmail[] = [];
  const mailer: Mailer = {
    kind: 'smtp',
    from: 'hr@example.com',
    async send(e) {
      answer(e);
      sent.push(e);
      return { messageId: `m-${sent.length}` };
    },
  };
  return { mailer, sent };
}
async function queued(extra: { createdAt?: Date; templateCode?: string } = {}) {
  const to = `${randomUUID().slice(0, 8)}@example.com`;
  return prisma.notificationOutbox.create({
    data: {
      eventKey: `TEST:${randomUUID()}`,
      templateCode: extra.templateCode ?? 'REQ_SUBMITTED',
      recipientEmail: to,
      payload: { requestNo: 'HR-2026-0099', recipientName: 'Made Up', path: '/requisitions/x' },
      ...(extra.createdAt ? { createdAt: extra.createdAt } : {}),
    },
  });
}
const row = (id: string) =>
  prisma.notificationOutbox.findUniqueOrThrow({ where: { id }, include: { logs: true } });
const options = (now?: Date) => ({
  webOrigin: ORIGIN,
  maxAgeHours: 72,
  batch: 1000,
  ...(now ? { now: () => now } : {}),
});

describe('the worker', () => {
  it('sends what waits, once, with a log row; nothing twice when two servers run at the same time', async () => {
    const a = await queued();
    const { mailer, sent } = fakeMailer();
    const w1 = createEmailWorker(prisma, mailer, options());
    const w2 = createEmailWorker(prisma, mailer, options());
    await Promise.all([w1.runOnce(), w2.runOnce()]);
    expect(sent.filter((e) => e.to === a.recipientEmail)).toHaveLength(1);
    const after = await row(a.id);
    expect(after).toMatchObject({
      status: 'SENT',
      attempts: 1,
      providerMessageId: expect.stringMatching(/^m-/),
    });
    expect(after.logs).toHaveLength(1);
    expect(sent.find((e) => e.to === a.recipientEmail)!.subject).toBe(
      'HR-2026-0099 waits for your approval',
    );
    // Nothing left: a second round sends nothing again.
    await w1.runOnce();
    expect(sent.filter((e) => e.to === a.recipientEmail)).toHaveLength(1);
  });

  it('a failure is tried again later, then given up after the last attempt', async () => {
    const a = await queued();
    let clock = new Date();
    const { mailer } = fakeMailer((e) => {
      if (e.to === a.recipientEmail) throw new MailError('SMTP: ECONNREFUSED', true);
    });
    const w = createEmailWorker(prisma, mailer, { ...options(), now: () => clock });
    await w.runOnce();
    let after = await row(a.id);
    expect(after).toMatchObject({ status: 'FAILED', attempts: 1, lastError: 'SMTP: ECONNREFUSED' });
    expect(after.nextAttemptAt.getTime() - clock.getTime()).toBe(60_000);
    // Not yet due: nothing happens.
    await w.runOnce();
    expect((await row(a.id)).attempts).toBe(1);
    for (let i = 2; i <= MAX_ATTEMPTS; i++) {
      clock = new Date(clock.getTime() + 3 * 3_600_000);
      await prisma.notificationOutbox.update({ where: { id: a.id }, data: { createdAt: clock } });
      await w.runOnce();
    }
    after = await row(a.id);
    expect(after).toMatchObject({ status: 'DEAD', attempts: MAX_ATTEMPTS });
    expect(after.logs).toHaveLength(MAX_ATTEMPTS);
  });

  it('a refused address is given up at once', async () => {
    const a = await queued();
    const { mailer } = fakeMailer((e) => {
      if (e.to === a.recipientEmail) throw new MailError('SMTP: 550 (refused)', false);
    });
    await createEmailWorker(prisma, mailer, options()).runOnce();
    expect(await row(a.id)).toMatchObject({
      status: 'DEAD',
      attempts: 1,
      lastError: 'SMTP: 550 (refused)',
    });
  });

  it('never sends what was queued too long ago, nor a switched-off template', async () => {
    const old = await queued({ createdAt: new Date(Date.now() - 80 * 3_600_000) });
    const code = `TEST_${randomUUID().slice(0, 8)}`;
    await prisma.notificationTemplate.create({
      data: { code, name: 'Off', subjectTemplate: 'x', bodyHtmlTemplate: 'x', isActive: false },
    });
    const off = await queued({ templateCode: code });
    const { mailer, sent } = fakeMailer();
    await createEmailWorker(prisma, mailer, options()).runOnce();
    expect(sent.map((e) => e.to)).not.toContain(old.recipientEmail);
    expect(sent.map((e) => e.to)).not.toContain(off.recipientEmail);
    expect(await row(old.id)).toMatchObject({
      status: 'DEAD',
      lastError: 'Not sent: queued more than 72 hours ago',
    });
    expect(await row(off.id)).toMatchObject({
      status: 'DEAD',
      lastError: 'Not sent: the template is switched off',
    });
  });

  it('test mode: only the listed addresses receive emails; the rest are marked not sent', async () => {
    const allowed = await queued();
    const other = await queued();
    const { mailer, sent } = fakeMailer();
    await createEmailWorker(prisma, mailer, {
      ...options(),
      onlyTo: [allowed.recipientEmail.toUpperCase().toLowerCase()],
    }).runOnce();
    expect(sent.map((e) => e.to)).toContain(allowed.recipientEmail);
    expect(sent.map((e) => e.to)).not.toContain(other.recipientEmail);
    expect(await row(other.id)).toMatchObject({
      status: 'DEAD',
      lastError: 'Not sent: test mode (the address is not in EMAIL_ONLY_TO)',
    });
  });

  it('an email left half-done by a stopped server is picked up after 10 minutes', async () => {
    const a = await queued();
    await prisma.notificationOutbox.update({
      where: { id: a.id },
      data: { status: 'PROCESSING', lockedAt: new Date(Date.now() - 11 * 60_000) },
    });
    const { mailer, sent } = fakeMailer();
    await createEmailWorker(prisma, mailer, options()).runOnce();
    expect(sent.map((e) => e.to)).toContain(a.recipientEmail);
  });
});

describe('sending from a Microsoft 365 mailbox', () => {
  const SECRET = 'secret-never-shown';
  function fake(status: number, code?: string) {
    const calls: { url: string; body: string; auth?: string }[] = [];
    const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = String(input);
      calls.push({
        url,
        body: String(init.body),
        auth: (init.headers as Record<string, string>)?.['Authorization'],
      });
      if (url.includes('/oauth2/'))
        return new Response(JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }));
      return new Response(code ? JSON.stringify({ error: { code } }) : null, { status });
    }) as typeof fetch;
    return { f, calls };
  }
  const fails = (p: Promise<unknown>) =>
    p.then(
      () => {
        throw new Error('was sent');
      },
      (e: unknown) => e as MailError,
    );
  const mailer = (f: typeof fetch) =>
    graphMailer({
      tenantId: 't',
      clientId: 'c',
      clientSecret: SECRET,
      mailbox: 'hr-noreply@example.com',
      fetch: f,
    });

  it('signs in once and sends from the mailbox, not saved to Sent Items', async () => {
    const { f, calls } = fake(202);
    const m = mailer(f);
    await m.send({ to: 'a@example.com', subject: 'S', html: '<p>H</p>', text: 'H' });
    await m.send({ to: 'b@example.com', subject: 'S', html: '<p>H</p>', text: 'H' });
    expect(calls.filter((c) => c.url.includes('/oauth2/'))).toHaveLength(1);
    const send = calls.find((c) => c.url.endsWith('/users/hr-noreply%40example.com/sendMail'))!;
    expect(send.auth).toBe('Bearer tok-1');
    expect(JSON.parse(send.body)).toMatchObject({
      message: { subject: 'S', toRecipients: [{ emailAddress: { address: 'a@example.com' } }] },
      saveToSentItems: false,
    });
  });

  it('missing permission or busy: try again; a refused message: give up; never the secret', async () => {
    const denied = await fails(
      mailer(fake(403, 'ErrorAccessDenied').f).send({
        to: 'a@example.com',
        subject: 'S',
        html: 'H',
        text: 'H',
      }),
    );
    expect(denied).toMatchObject({ retry: true });
    expect(denied.message).toMatch(/Mail\.Send/);
    expect(denied.message).not.toContain(SECRET);
    const busy = await fails(
      mailer(fake(429).f).send({ to: 'a', subject: 'S', html: 'H', text: 'H' }),
    );
    expect(busy.retry).toBe(true);
    const bad = await fails(
      mailer(fake(400, 'ErrorInvalidRecipients').f).send({
        to: 'a',
        subject: 'S',
        html: 'H',
        text: 'H',
      }),
    );
    expect(bad).toMatchObject({
      retry: false,
      message: 'Graph sendMail failed (ErrorInvalidRecipients).',
    });
  });
});
