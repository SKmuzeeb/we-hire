import nodemailer, { type Transporter } from 'nodemailer'
import type { AppConfig } from '../config/env.ts'
import { EMAIL_LOGO_CID, emailLogoAttachment } from './logo.ts'

/** The product name shown in every email the platform sends. */
export const PRODUCT_NAME = 'HIRENZO'

/** Escape text placed inside an HTML email. */
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/**
 * Every email's body is placed in the branded layout: the Hire Target logo and product name on top, a footer below.
 * The logo is an inline attachment (cid), so it shows even when the mail app blocks remote images.
 */
export function brandEmailHtml(body: string): string {
  if (/<html[\s>]/i.test(body)) return body
  const font = "font-family:Inter,'Segoe UI',Arial,sans-serif"
  return `<!doctype html><html><body style="margin:0;padding:0;background:#ededed">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ededed;padding:32px 12px;${font}"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e6e6e6">
  <tr><td style="background:#000000;padding:20px 32px">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="width:40px"><img src="cid:${EMAIL_LOGO_CID}" width="40" height="40" alt="${PRODUCT_NAME}" style="display:block;width:40px;height:40px;border:0;border-radius:10px"></td>
      <td style="padding-left:12px"><div style="color:#ffffff;font-size:20px;font-weight:800;letter-spacing:-0.3px">${PRODUCT_NAME}</div><div style="color:#a3a3a3;font-size:12px">AI interviews by Hire Target</div></td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:28px 32px;color:#222222;font-size:15px;line-height:1.6">${body}</td></tr>
  <tr><td style="background:#f5f5f5;border-top:1px solid #e6e6e6;padding:16px 32px;color:#8a8a8a;font-size:12px;line-height:1.5">${PRODUCT_NAME} by Hire Target · contact@hiretarget.in</td></tr>
</table></td></tr></table></body></html>`
}

export interface OutgoingEmail {
  to: string
  subject: string
  text: string
  html: string
  /** Stable id so a retried send can be recognised by the receiving server. */
  messageId: string
}

export interface EmailSender {
  readonly provider: 'smtp' | 'log'
  send(mail: OutgoingEmail): Promise<{ providerMessageId: string | null }>
  verify(): Promise<{ ok: boolean; detail: string }>
}

/** Default: records the email without delivering it. Safe for development and tests. */
export class LogEmailSender implements EmailSender {
  readonly provider = 'log' as const
  readonly sent: OutgoingEmail[] = []
  async send(mail: OutgoingEmail) {
    this.sent.push(mail)
    return { providerMessageId: null }
  }
  async verify() {
    return { ok: true, detail: 'Log only — emails are recorded, not delivered. Set EMAIL_PROVIDER=smtp to send.' }
  }
}

/** Any SMTP server: Gmail (app password), Brevo, Mailtrap, Outlook… Credentials stay in backend/.env. */
export class SmtpEmailSender implements EmailSender {
  readonly provider = 'smtp' as const
  private readonly transport: Transporter
  constructor(private readonly cfg: Pick<AppConfig, 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_SECURE' | 'SMTP_USER' | 'SMTP_PASS' | 'EMAIL_FROM'>) {
    this.transport = nodemailer.createTransport({
      host: cfg.SMTP_HOST,
      port: cfg.SMTP_PORT,
      secure: cfg.SMTP_SECURE,
      auth: cfg.SMTP_USER ? { user: cfg.SMTP_USER, pass: cfg.SMTP_PASS } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 20_000,
    })
  }
  async send(mail: OutgoingEmail) {
    const info = await this.transport.sendMail({
      ...resolveSender(this.cfg.EMAIL_FROM, this.cfg.SMTP_USER),
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: brandEmailHtml(mail.html),
      attachments: [emailLogoAttachment()],
      messageId: mail.messageId,
    })
    return { providerMessageId: info.messageId ?? null }
  }
  async verify() {
    try {
      await this.transport.verify()
      return { ok: true, detail: `SMTP ${this.cfg.SMTP_HOST}:${this.cfg.SMTP_PORT} ready` }
    } catch (err) {
      return { ok: false, detail: `SMTP not reachable or login failed (${(err as Error).message.slice(0, 120)})` }
    }
  }
}

/**
 * The From address must be on the SMTP login's domain (Titan refuses others: "550 mailfrom domain must match
 * authenticated account domain"). A mismatched EMAIL_FROM is replaced by the login address, keeping the display name;
 * replies still go to EMAIL_FROM.
 */
export function resolveSender(emailFrom: string, smtpUser: string): { from: string; replyTo?: string } {
  const m = emailFrom.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/)
  const name = (m?.[1] || PRODUCT_NAME).trim()
  const address = (m?.[2] ?? emailFrom).trim()
  const domain = (a: string) => a.split('@')[1]?.toLowerCase() ?? ''
  if (!smtpUser.includes('@') || domain(smtpUser) === domain(address)) return { from: emailFrom }
  return { from: `${name} <${smtpUser.trim()}>`, replyTo: address }
}

export function createEmailSender(cfg: AppConfig): EmailSender {
  return cfg.EMAIL_PROVIDER === 'smtp' ? new SmtpEmailSender(cfg) : new LogEmailSender()
}
