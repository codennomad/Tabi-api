import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { withUser } from '../db.js';

const MAX_TRIPS_PER_USER = 5;
const INVITE_HOURS = 48;

const CreateTripSchema = z.object({ name: z.string().trim().min(1).max(120) }).strict();
const AcceptInviteSchema = z.object({ token: z.string().min(32).max(200) }).strict();

export async function tripRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);

  app.get('/api/trips/mine', async (req) => {
    return withUser(req.userId, async (tx) => {
      const trips = await tx`
        select t.id, t.name, m.role, t.created_at as "createdAt"
        from trips t
        join memberships m on m.trip_id = t.id and m.user_id = ${req.userId}
        order by t.created_at
      `;
      return { trips };
    });
  });

  app.post('/api/trips', async (req, reply) => {
    const body = CreateTripSchema.parse(req.body);
    return withUser(req.userId, async (tx) => {
      const count = await tx`
        select count(*)::int as n from memberships where user_id = ${req.userId}
      `;
      if (count[0].n >= MAX_TRIPS_PER_USER) {
        return reply.code(429).send({ error: 'trip_limit' });
      }
      const trip = await tx`
        insert into trips (name, created_by)
        values (${body.name}, ${req.userId})
        returning id, name
      `;
      await tx`
        insert into memberships (trip_id, user_id, role)
        values (${trip[0].id}, ${req.userId}, 'owner')
      `;
      return { trip: trip[0] };
    });
  });

  app.post('/api/trips/:tripId/invites', async (req, reply) => {
    const tripId = z.string().uuid().parse((req.params as { tripId: string }).tripId);
    // token em claro sai UMA vez na resposta; o banco só vê o hash
    const token = randomBytes(24).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + INVITE_HOURS * 60 * 60 * 1000);
    return withUser(req.userId, async (tx) => {
      const member = await tx`
        select 1 from memberships where trip_id = ${tripId} and user_id = ${req.userId}
      `;
      if (member.length === 0) return reply.code(404).send({ error: 'not_found' });
      await tx`
        insert into invites (trip_id, token_hash, created_by, expires_at)
        values (${tripId}, ${tokenHash}, ${req.userId}, ${expiresAt})
      `;
      return { token, expiresAt: expiresAt.toISOString() };
    });
  });

  app.post('/api/invites/accept', async (req, reply) => {
    const body = AcceptInviteSchema.parse(req.body);
    const tokenHash = createHash('sha256').update(body.token).digest('hex');
    return withUser(req.userId, async (tx) => {
      // security definer: valida token + cria membership atomicamente
      const rows = await tx`select accept_invite(${tokenHash}) as trip_id`;
      if (!rows[0]?.trip_id) return reply.code(400).send({ error: 'invalid_invite' });
      const trip = await tx`select id, name from trips where id = ${rows[0].trip_id}`;
      return { trip: trip[0] };
    });
  });
}
