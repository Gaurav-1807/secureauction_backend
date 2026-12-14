import winston from 'winston';
import { env } from './env';

/** Fields that must never appear in logs. */
const REDACT = ['password', 'password_hash', 'token', 'refresh_token', 'otp', 'authorization', 'jwt', 'secret'];

const redact = winston.format((info) => {
  for (const key of Object.keys(info)) {
    if (REDACT.includes(key.toLowerCase())) info[key] = '[REDACTED]';
  }
  return info;
});

export const logger = winston.createLogger({
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
  format: winston.format.combine(
    redact(),
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json(),
  ),
  transports: [new winston.transports.Console()],
});
