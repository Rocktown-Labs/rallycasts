import { Resend } from "resend";

/** Legacy Resend sender; kept until Cloudflare Email Service cutover is verified live. */
export const EMAIL_FROM = "RallyCasts <noreply@dinks.rallycasts.com>";

/** Cloudflare Email Service sender on the onboarded mail.rallycasts.com subdomain. */
export const CLOUDFLARE_EMAIL_FROM = {
  email: "noreply@mail.rallycasts.com",
  name: "RallyCasts",
} as const;

export interface SendEmailOptions {
  from: string;
  html: string;
  subject: string;
  text: string;
  to: string | string[];
}

export interface TransactionalEmailOptions {
  headers?: Record<string, string>;
  html: string;
  /**
   * Duplicate suppression for the Resend fallback transport. Cloudflare
   * Email Service's `SendEmail` binding has no equivalent option yet, so this
   * key is intentionally ignored on the primary Cloudflare path.
   */
  idempotencyKey?: string;
  replyTo?: string;
  subject: string;
  text: string;
  to: string | string[];
}

export interface EmailTransportEnv {
  EMAIL?: SendEmail;
  RESEND_API_KEY?: string;
}

export interface SendTransactionalEmailResult {
  id: string | null;
  provider: "cloudflare" | "resend";
}

export const createEmailSender = (apiKey: string) => {
  const resend = new Resend(apiKey);

  return {
    send: async (options: SendEmailOptions) => {
      const { data, error } = await resend.emails.send({
        from: options.from,
        html: options.html,
        subject: options.subject,
        text: options.text,
        to: options.to,
      });

      if (error) {
        throw new Error(`Failed to send email: ${error.message}`);
      }

      return data;
    },
  };
};

export type EmailSender = ReturnType<typeof createEmailSender>;

export const hasEmailTransport = (env: EmailTransportEnv): boolean =>
  Boolean(env.EMAIL ?? env.RESEND_API_KEY);

/** Demo players (.demo) and walk-in guests (.invalid) have no real inbox. */
export const isDeliverableEmail = (email: string): boolean => {
  const normalized = email.trim().toLowerCase();
  return !(normalized.endsWith(".demo") || normalized.endsWith(".invalid"));
};

/**
 * Sends transactional email through Cloudflare Email Service when the native
 * `EMAIL` binding is present. Resend remains a fallback only for environments
 * where the binding has not been attached yet.
 */
export const sendTransactionalEmail = async (
  env: EmailTransportEnv,
  options: TransactionalEmailOptions
): Promise<SendTransactionalEmailResult> => {
  if (env.EMAIL) {
    const result = await env.EMAIL.send({
      from: { ...CLOUDFLARE_EMAIL_FROM },
      html: options.html,
      subject: options.subject,
      text: options.text,
      to: options.to,
      ...(options.headers ? { headers: options.headers } : {}),
      ...(options.replyTo ? { replyTo: options.replyTo } : {}),
    });
    return { id: result.messageId ?? null, provider: "cloudflare" };
  }

  if (!env.RESEND_API_KEY) {
    throw new Error("Email service is not configured");
  }

  const resend = new Resend(env.RESEND_API_KEY);
  const { data, error } = await resend.emails.send(
    {
      from: EMAIL_FROM,
      html: options.html,
      subject: options.subject,
      text: options.text,
      to: options.to,
      ...(options.headers ? { headers: options.headers } : {}),
      ...(options.replyTo ? { replyTo: options.replyTo } : {}),
    },
    options.idempotencyKey
      ? { idempotencyKey: options.idempotencyKey }
      : undefined
  );

  if (error) {
    throw new Error(`Failed to send email: ${error.message}`);
  }

  return { id: data?.id ?? null, provider: "resend" };
};
