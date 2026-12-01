/**
 * cera/smtp — sends Cera's emails (form alerts and confirmations, approval
 * notices) by SMTP, through nodemailer (install it in the site):
 *
 *   createCera({ contentTypes, Client, mail: smtpMail() })
 *
 * The server is SMTP_URL (smtp://user:password@host:port; smtps:// for TLS),
 * the sender CERA_EMAIL_FROM. Locally SMTP_URL points at the Supabase
 * stack's test inbox, so nothing leaves the machine. Without SMTP_URL it
 * returns undefined: form emails are logged and skipped, and approvals send none.
 */
import nodemailer from 'nodemailer';

/** One email Cera sends. */
export interface OutgoingEmail {
  to: string[];
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

/** Sends emails; createCera's `mail`. */
export type Mailer = (emails: OutgoingEmail[]) => Promise<void>;

export function smtpMail(options: { url?: string; from?: string } = {}): Mailer | undefined {
  const url = options.url ?? process.env.SMTP_URL;
  if (!url) return undefined;
  const from = options.from ?? (process.env.CERA_EMAIL_FROM || 'Cera <no-reply@localhost>');
  return async (emails) => {
    const transport = nodemailer.createTransport(url);
    for (const email of emails) {
      await transport.sendMail({ from, to: email.to, replyTo: email.replyTo, subject: email.subject, text: email.text, html: email.html });
    }
  };
}
