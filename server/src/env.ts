import { randomInt } from 'node:crypto';
import { z } from 'zod';
import cron from 'node-cron';
import 'dotenv/config';
import { getLogger } from './logger';

const logger = getLogger('Env');

const Env = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_PATH: z.string().min(1),
  SCAN_SCHEDULE: z
    .string()
    .default(() => `${randomInt(0, 60)} */6 * * *`)
    .refine((val) => cron.validate(val)),
  DOCKER_HOST: z.string().min(1).optional(),
  DOCKER_SOCKET: z.string().default('/var/run/docker.sock'),
  IGNORE_CONTAINER_LABEL: z.string().default('konttivahti.ignore'),
  TRACK_TAG_LABEL: z.string().default('konttivahti.track-tag'),

  SESSION_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(7 * 24 * 60 * 60 * 1000),
  SESSION_CLEANUP_SCHEDULE: z
    .string()
    .default('0 */1 * * *')
    .refine((val) => cron.validate(val)),

  SHOUTRRR_BINARY: z.string().min(1).optional(),
});
export type Env = z.infer<typeof Env>;

let envCache: Env | null = null;

export function getEnv(): Env {
  if (envCache) return envCache;

  const result = Env.safeParse(process.env);

  if (!result.success) {
    logger.error({ err: result.error }, 'Environment validation failed');
    throw new Error('Invalid environment variables');
  }

  envCache = result.data;
  return envCache;
}
