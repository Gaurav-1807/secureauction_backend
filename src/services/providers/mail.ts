import { env } from '../../config/env';
import { logger } from '../../config/logger';

export interface MailProvider {
  send(to: string, subject: string, body: string): Promise<void>;
}

/** Dev/demo provider: logs the message (and any link) instead of sending. */
class ConsoleMailProvider implements MailProvider {
  async send(to: string, subject: string, body: string): Promise<void> {
    logger.info('[mail:console] would send', { to, subject, body });
    recentMails.push({ to, subject, body });
    if (recentMails.length > 20) recentMails.shift();
  }
}

/** Recent messages, for tests and local debugging (capped ring buffer). */
export const recentMails: Array<{ to: string; subject: string; body: string }> = [];

export const mailProvider: MailProvider = new ConsoleMailProvider();

export async function sendVerificationEmail(to: string, token: string): Promise<void> {
  const link = `${env.FRONTEND_URL}/verify-email?token=${token}`;
  await mailProvider.send(to, 'Verify your email', `Confirm your email: ${link}`);
}

export async function sendPasswordResetEmail(to: string, token: string): Promise<void> {
  const link = `${env.FRONTEND_URL}/reset-password?token=${token}`;
  await mailProvider.send(to, 'Reset your password', `Reset your password: ${link}`);
}
