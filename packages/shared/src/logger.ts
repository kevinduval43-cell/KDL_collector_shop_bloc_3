import { pino, type DestinationStream, type Logger } from 'pino';

export type { Logger };

/** Journal JSON sur la sortie standard. Les secrets connus sont masqués. */
export function createLogger(service: string, level = 'info', destination?: DestinationStream): Logger {
  const options = {
    level,
    base: { service },
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
    formatters: { level: (label: string) => ({ level: label }) },
    redact: ['authorization', 'headers.authorization', 'req.headers.authorization', 'password', 'token'],
  };
  return destination ? pino(options, destination) : pino(options);
}
