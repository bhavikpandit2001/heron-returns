import { hostname } from 'node:os';
import { pino } from 'pino';

export const INSTANCE_ID = process.env.INSTANCE_ID || hostname();

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { instance: INSTANCE_ID },
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.address'],
    censor: '[redacted]',
  },
});
