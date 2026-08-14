import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { sql } from '../db.js';
import { isProd } from '../env.js';

/**
 * Access token: JWT 15 min, vive só em memória no cliente.
 * Refresh token: aleatório 384 bits, sha256 no banco, cookie httpOnly
 * (o JS do cliente nunca vê), rotacionado a cada uso — nada de token
 * válido esquecido em localStorage (brief §7.4).
 */

const REFRESH_COOKIE = 'tabi_refresh';
const REFRESH_DAYS = 30;

const CredentialsSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    password: z.string().min(8).max(200),
  })
  .strict();

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function issueSession(app: FastifyInstance, userId: string) {
  const accessToken = app.jwt.sign({ sub: userId }, { expiresIn: '15m' });
  const refreshToken = randomBytes(48).toString('hex');
  const expiresAt = new Date(Date.now() + REFRESH_DAYS * 24 * 60 * 60 * 1000);
  await sql`
    insert into refresh_tokens (user_id, token_hash, expires_at)
    values (${userId}, ${hashToken(refreshToken)}, ${expiresAt})
  `;
  return { accessToken, refreshToken };
}

const cookieOpts = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: isProd,
  path: '/api/auth',
  maxAge: REFRESH_DAYS * 24 * 60 * 60,
};

export async function authRoutes(app: FastifyInstance) {
  const strictLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };

  app.post('/api/auth/register', { config: strictLimit }, async (req, reply) => {
    const body = CredentialsSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(body.password, 10);
    const inserted = await sql`
      insert into users (email, password_hash)
      values (${body.email}, ${passwordHash})
      on conflict (email) do nothing
      returning id
    `;
    if (inserted.length === 0) {
      // resposta idêntica a credencial errada — não confirma existência de e-mail
      return reply.code(401).send({ error: 'invalid_credentials' });
    }
    const { accessToken, refreshToken } = await issueSession(app, inserted[0].id);
    reply.setCookie(REFRESH_COOKIE, refreshToken, cookieOpts);
    return { accessToken, user: { id: inserted[0].id, email: body.email } };
  });

  app.post('/api/auth/login', { config: strictLimit }, async (req, reply) => {
    const body = CredentialsSchema.parse(req.body);
    const rows = await sql`
      select id, password_hash from users where email = ${body.email}
    `;
    const ok = rows.length > 0 && (await bcrypt.compare(body.password, rows[0].password_hash));
    if (!ok) return reply.code(401).send({ error: 'invalid_credentials' });
    const { accessToken, refreshToken } = await issueSession(app, rows[0].id);
    reply.setCookie(REFRESH_COOKIE, refreshToken, cookieOpts);
    return { accessToken, user: { id: rows[0].id, email: body.email } };
  });

  app.post('/api/auth/refresh', { config: strictLimit }, async (req, reply) => {
    const token = req.cookies[REFRESH_COOKIE];
    if (!token) return reply.code(401).send({ error: 'no_session' });
    // rotação: revoga o antigo e emite novo na mesma operação
    const rows = await sql`
      update refresh_tokens
      set revoked_at = now()
      where token_hash = ${hashToken(token)}
        and revoked_at is null
        and expires_at > now()
      returning user_id
    `;
    if (rows.length === 0) {
      reply.clearCookie(REFRESH_COOKIE, cookieOpts);
      return reply.code(401).send({ error: 'invalid_session' });
    }
    const userId = rows[0].user_id;
    const { accessToken, refreshToken } = await issueSession(app, userId);
    reply.setCookie(REFRESH_COOKIE, refreshToken, cookieOpts);
    const user = await sql`select id, email from users where id = ${userId}`;
    return { accessToken, user: user[0] };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[REFRESH_COOKIE];
    if (token) {
      await sql`
        update refresh_tokens set revoked_at = now()
        where token_hash = ${hashToken(token)} and revoked_at is null
      `;
    }
    reply.clearCookie(REFRESH_COOKIE, cookieOpts);
    return { ok: true };
  });
}
