import type { FastifyInstance } from 'fastify';
import { createReadStream } from 'node:fs';
import { mkdir, stat, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { withUser } from '../db.js';
import { env } from '../env.js';

/**
 * Blobs de foto no disco do servidor (fora do banco), nomeados por UUID
 * validado — sem path traversal possível. Só webp (o cliente re-encoda tudo),
 * teto de 8 MB, e sempre atrás da membership do trip.
 */

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const IdSchema = z.string().uuid();

function blobPath(tripId: string, photoId: string): string {
  return path.join(env.PHOTOS_DIR, tripId, `${photoId}.webp`);
}

export async function photoRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);

  app.addContentTypeParser('image/webp', { parseAs: 'buffer', bodyLimit: MAX_PHOTO_BYTES },
    (_req, body, done) => done(null, body));

  app.put('/api/photos/:id/blob', async (req, reply) => {
    const photoId = IdSchema.parse((req.params as { id: string }).id);
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      return reply.code(415).send({ error: 'expected_webp' });
    }
    // valida o content-type REAL, não o header: magic bytes RIFF....WEBP
    if (body.length < 12 || body.toString('ascii', 0, 4) !== 'RIFF' || body.toString('ascii', 8, 12) !== 'WEBP') {
      return reply.code(415).send({ error: 'not_webp' });
    }

    return withUser(req.userId, async (tx) => {
      const rows = await tx`
        select trip_id from photos where id = ${photoId} and deleted = false
      `;
      if (rows.length === 0) return reply.code(404).send({ error: 'not_found' });
      const tripId = rows[0].trip_id as string;

      await mkdir(path.join(env.PHOTOS_DIR, tripId), { recursive: true });
      await writeFile(blobPath(tripId, photoId), body);
      await tx`
        update photos set remote_url = ${'/api/photos/' + photoId + '/blob'}
        where id = ${photoId}
      `;
      return { ok: true };
    });
  });

  app.get('/api/photos/:id/blob', async (req, reply) => {
    const photoId = IdSchema.parse((req.params as { id: string }).id);
    return withUser(req.userId, async (tx) => {
      const rows = await tx`
        select trip_id from photos where id = ${photoId} and deleted = false
      `;
      if (rows.length === 0) return reply.code(404).send({ error: 'not_found' });
      const file = blobPath(rows[0].trip_id as string, photoId);
      try {
        await stat(file);
      } catch {
        return reply.code(404).send({ error: 'blob_missing' });
      }
      reply.header('Content-Type', 'image/webp');
      reply.header('Cache-Control', 'private, max-age=31536000, immutable');
      return reply.send(createReadStream(file));
    });
  });

  app.delete('/api/photos/:id/blob', async (req, reply) => {
    const photoId = IdSchema.parse((req.params as { id: string }).id);
    return withUser(req.userId, async (tx) => {
      const rows = await tx`select trip_id from photos where id = ${photoId}`;
      if (rows.length === 0) return reply.code(404).send({ error: 'not_found' });
      try {
        await unlink(blobPath(rows[0].trip_id as string, photoId));
      } catch {
        // blob já não existe — ok
      }
      return { ok: true };
    });
  });
}
