import type {
  EmailConfigs,
  EmailMessage,
  EmailProvider,
  EmailSendResult,
} from '.';

/**
 * Resend email provider configs
 * @docs https://resend.com/docs/api-reference/emails/send-email
 */
export interface ResendConfigs extends EmailConfigs {
  apiKey: string;
  defaultFrom?: string;
}

const RESEND_API_URL = 'https://api.resend.com/emails';

/**
 * Resend email provider implementation using native fetch.
 */
export class ResendProvider implements EmailProvider {
  readonly name = 'resend';
  configs: ResendConfigs;

  constructor(configs: ResendConfigs) {
    this.configs = configs;
  }

  async sendEmail(email: EmailMessage): Promise<EmailSendResult> {
    try {
      const payload: Record<string, unknown> = {
        from: email.from || this.configs.defaultFrom || '',
        to: Array.isArray(email.to) ? email.to : [email.to],
        subject: email.subject,
      };

      if (email.cc) {
        payload.cc = Array.isArray(email.cc) ? email.cc : [email.cc];
      }
      if (email.bcc) {
        payload.bcc = Array.isArray(email.bcc) ? email.bcc : [email.bcc];
      }
      if (email.text) {
        payload.text = email.text;
      }
      if (email.html) {
        payload.html = email.html;
      }
      if (email.replyTo) {
        payload.reply_to = email.replyTo;
      }
      if (email.attachments) {
        payload.attachments = email.attachments.map((att) => ({
          filename: att.filename,
          content:
            typeof att.content === 'string'
              ? att.content
              : att.content.toString('base64'),
          ...(att.contentType ? { content_type: att.contentType } : {}),
        }));
      }
      if (email.tags) {
        payload.tags = email.tags.map((tag) => ({
          name: 'category',
          value: tag,
        }));
      }
      if (email.headers) {
        payload.headers = email.headers;
      }

      const resp = await fetch(RESEND_API_URL, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.configs.apiKey}`,
        },
        body: JSON.stringify(payload),
      });

      const data = (await resp.json().catch(() => ({}))) as {
        id?: string;
      };

      if (!resp.ok || typeof data?.id !== 'string' || !data.id) {
        return {
          success: false,
          error: `Resend API error (${resp.status})`,
          provider: this.name,
        };
      }

      return {
        success: true,
        messageId: data?.id,
        provider: this.name,
      };
    } catch {
      return {
        success: false,
        error: 'Resend request failed',
        provider: this.name,
      };
    }
  }
}

/**
 * Create Resend provider with configs
 */
export function createResendProvider(configs: ResendConfigs): ResendProvider {
  return new ResendProvider(configs);
}
