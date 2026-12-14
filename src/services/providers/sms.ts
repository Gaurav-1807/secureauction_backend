import { logger } from '../../config/logger';

export interface SmsProvider {
  send(toE164: string, message: string): Promise<void>;
}

/** Dev/demo provider: logs the OTP instead of sending. */
class MockSmsProvider implements SmsProvider {
  async send(toE164: string, message: string): Promise<void> {
    logger.info('[sms:mock] would send', { to: toE164, message });
  }
}

export const smsProvider: SmsProvider = new MockSmsProvider();

export async function sendOtpSms(toE164: string, code: string): Promise<void> {
  await smsProvider.send(toE164, `Your Secure Auction verification code is ${code}. It expires in 10 minutes.`);
}
