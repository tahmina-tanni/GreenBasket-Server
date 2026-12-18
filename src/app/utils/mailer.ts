import nodemailer, { Transporter } from "nodemailer";
import { env } from "../../config";

let transporter: Transporter | undefined;

export const isMailerConfigured = (): boolean =>
  Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && env.MAIL_FROM);

const getTransporter = (): Transporter => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    });
  }
  return transporter;
};

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export const sendMail = async (message: MailMessage): Promise<void> => {
  if (!isMailerConfigured()) {
    throw new Error("Mailer is not configured");
  }
  await getTransporter().sendMail({ from: env.MAIL_FROM, ...message });
};
