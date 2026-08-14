import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { env, isProd } from './env.js';
import { authRoutes } from './routes/auth.js';
import { tripRoutes } from './routes/trips.js';
import { syncRoutes } from './routes/sync.js';
import { photoRoutes } from './routes/photos.js';

/**
 * API same-origin (atrás do mesmo domínio da SPA, via proxy/Traefik) —
 * sem CORS de propósito: origem cruzada não é um caso de uso.
 * Erros nunca vazam stack trace (OWASP API8).
 */

declare module 'fastify' {
  interface FastifyInstance {
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    userId: string;
  }
}

const app = Fastify({
  logger: { level: isProd ? 'info' : 'debug' },
  bodyLimit: 1024 * 1024, // JSON: 1 MB (fotos têm parser próprio com teto maior)
  trustProxy: true,
});

await app.register(cookie);
await app.register(jwt, { secret: env.JWT_SECRET });
await app.register(rateLimit, {
  max: 300,
  timeWindow: '1 minute',
});

app.decorateRequest('userId', '');
app.decorate('requireAuth', async (req, reply) => {
  try {
    const payload = await req.jwtVerify<{ sub: string }>();
    req.userId = payload.sub;
  } catch {
    reply.code(401).send({ error: 'unauthorized' });
  }
});

app.addHook('onSend', async (_req, reply) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('Cache-Control', reply.getHeader('Cache-Control') ?? 'no-store');
});

app.setErrorHandler((err: unknown, req, reply) => {
  if (err instanceof ZodError) {
    return reply.code(400).send({ error: 'validation', issues: err.issues.map((i) => i.path.join('.')) });
  }
  const fastifyErr = err as { statusCode?: number; code?: string };
  if (fastifyErr.statusCode && fastifyErr.statusCode < 500) {
    return reply.code(fastifyErr.statusCode).send({ error: fastifyErr.code ?? 'request_error' });
  }
  req.log.error(err);
  return reply.code(500).send({ error: 'internal' });
});

app.get('/api/health', async () => ({ ok: true }));

await app.register(authRoutes);
await app.register(tripRoutes);
await app.register(syncRoutes);
await app.register(photoRoutes);

await app.listen({ port: env.PORT, host: env.HOST });
