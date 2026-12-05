/**
 * Sending one email (Level 11): through a mail server (SMTP; in development the local
 * Mailpit inbox) or from a Microsoft 365 mailbox through Microsoft Graph (sendMail with
 * the server's own app, the same one SharePoint uses; it needs Mail.Send).
 *
 * Errors never contain the password, the secret or the access token.
 */
import nodemailer from 'nodemailer';

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface Mailer {
  readonly kind: 'smtp' | 'graph';
  /** Where it is sent from, for the log. */
  readonly from: string;
  send(email: OutgoingEmail): Promise<{ messageId: string | null }>;
}

export class MailError extends Error {
  override name = 'MailError';
  constructor(
    message: string,
    /** Worth trying again later (busy, network); false = the address or the message is refused. */
    readonly retry: boolean,
  ) {
    super(message);
  }
}

export function smtpMailer(o: {
  host: string;
  port: number;
  secure: boolean;
  user?: string | undefined;
  password?: string | undefined;
  from: string;
  fromName: string;
}): Mailer {
  const transport = nodemailer.createTransport({
    host: o.host,
    port: o.port,
    secure: o.secure,
    ...(o.user ? { auth: { user: o.user, pass: o.password ?? '' } } : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  return {
    kind: 'smtp',
    from: o.from,
    async send(email) {
      try {
        const info = await transport.sendMail({
          from: { name: o.fromName, address: o.from },
          to: email.to,
          subject: email.subject,
          html: email.html,
          text: email.text,
        });
        return { messageId: info.messageId ?? null };
      } catch (err) {
        const e = err as { responseCode?: number; code?: string; message?: string };
        // 5xx: the server refuses this message for good (e.g. unknown address).
        const permanent = typeof e.responseCode === 'number' && e.responseCode >= 500;
        throw new MailError(
          `SMTP: ${e.responseCode ?? e.code ?? 'error'}${permanent ? ' (refused)' : ''}`,
          !permanent,
        );
      }
    },
  };
}

export function graphMailer(o: {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  mailbox: string;
  fetch?: typeof fetch;
  now?: () => number;
}): Mailer {
  const doFetch = o.fetch ?? globalThis.fetch.bind(globalThis);
  const now = o.now ?? Date.now;
  let token: { value: string; expires: number } | null = null;

  async function accessToken() {
    if (token && token.expires > now() + 5 * 60_000) return token.value;
    const res = await doFetch(
      `https://login.microsoftonline.com/${encodeURIComponent(o.tenantId)}/oauth2/v2.0/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: o.clientId,
          client_secret: o.clientSecret,
          scope: 'https://graph.microsoft.com/.default',
          grant_type: 'client_credentials',
        }),
      },
    ).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!res?.ok || !body.access_token) {
      throw new MailError(`Graph sign-in failed (${body.error ?? res?.status ?? 'network'})`, true);
    }
    token = { value: body.access_token, expires: now() + (body.expires_in ?? 3600) * 1000 };
    return token.value;
  }

  return {
    kind: 'graph',
    from: o.mailbox,
    async send(email) {
      const res = await doFetch(
        `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(o.mailbox)}/sendMail`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${await accessToken()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              subject: email.subject,
              body: { contentType: 'HTML', content: email.html },
              toRecipients: [{ emailAddress: { address: email.to } }],
            },
            saveToSentItems: false,
          }),
        },
      ).catch(() => null);
      if (!res) throw new MailError('Graph: network error', true);
      if (res.status === 401) token = null;
      if (res.ok) return { messageId: null };
      const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
      const code = body.error?.code ?? String(res.status);
      const hint =
        res.status === 403 ? ' The app needs the Graph permission Mail.Send for this mailbox.' : '';
      // Busy, signed out, permission missing (fixable), or Microsoft unavailable: later.
      // Anything else (e.g. an address Microsoft refuses): refused.
      const retry = [401, 403, 408, 429, 500, 502, 503, 504].includes(res.status);
      throw new MailError(`Graph sendMail failed (${code}).${hint}`, retry);
    },
  };
}

/** The mailer the settings ask for; null = EMAIL_PROVIDER=off. */
export function mailerFromEnv(env: {
  EMAIL_PROVIDER: 'off' | 'smtp-dev' | 'smtp' | 'graph';
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_SECURE: boolean;
  SMTP_USER?: string | undefined;
  SMTP_PASSWORD?: string | undefined;
  EMAIL_FROM?: string | undefined;
  EMAIL_FROM_NAME: string;
  GRAPH_SENDER_MAILBOX?: string | undefined;
  SHAREPOINT_TENANT_ID?: string | undefined;
  ENTRA_TENANT_ID?: string | undefined;
  SHAREPOINT_CLIENT_ID?: string | undefined;
  GRAPH_CLIENT_ID?: string | undefined;
  SHAREPOINT_CLIENT_SECRET?: string | undefined;
  GRAPH_CLIENT_SECRET?: string | undefined;
}): Mailer | null {
  switch (env.EMAIL_PROVIDER) {
    case 'off':
      return null;
    case 'graph':
      // Presence checked by loadEnv.
      return graphMailer({
        tenantId: (env.SHAREPOINT_TENANT_ID ?? env.ENTRA_TENANT_ID)!,
        clientId: (env.SHAREPOINT_CLIENT_ID ?? env.GRAPH_CLIENT_ID)!,
        clientSecret: (env.SHAREPOINT_CLIENT_SECRET ?? env.GRAPH_CLIENT_SECRET)!,
        mailbox: env.GRAPH_SENDER_MAILBOX!,
      });
    default:
      return smtpMailer({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        user: env.SMTP_USER,
        password: env.SMTP_PASSWORD,
        from: env.EMAIL_FROM ?? 'hr-recruitment@localhost.test',
        fromName: env.EMAIL_FROM_NAME,
      });
  }
}
