import 'dotenv/config';
import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().default(8011),
  HOST: z.string().default('127.0.0.1'),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET precisa de >= 32 chars'),
  PHOTOS_DIR: z.string().default('./photos-data'),
  NODE_ENV: z.enum(['development', 'production']).default('development'),
});

export const env = EnvSchema.parse(process.env);
export const isProd = env.NODE_ENV === 'production';
