import nodemailer, { type Transporter } from 'nodemailer'
import type { AppConfig } from '../config/env.ts'

/** The product name shown in every email the platform sends. */
export const PRODUCT_NAME = 'HIRENZO'

/** Escape text placed inside an HTML email. */
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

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
    const info = await this.transport.sendMail({ from: this.cfg.EMAIL_FROM, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, messageId: mail.messageId })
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

export function createEmailSender(cfg: AppConfig): EmailSender {
  return cfg.EMAIL_PROVIDER === 'smtp' ? new SmtpEmailSender(cfg) : new LogEmailSender()
}
