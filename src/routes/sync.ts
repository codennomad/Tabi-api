import type { FastifyInstance } from 'fastify';
import type postgres from 'postgres';
import { z } from 'zod';
import { withUser } from '../db.js';
import { COLLECTIONS, type CollectionSpec } from '../collections.js';

/**
 * Endpoints do protocolo de replicação do RxDB.
 * Pull: incremental por checkpoint (updatedAt, id) — ISO-8601 UTC ordena
 * lexicograficamente, então a comparação de tupla no SQL é direta.
 * Push: detecção de conflito por assumedMasterState.updatedAt; em conflito
 * o servidor devolve seu estado atual e NÃO grava (o cliente resolve).
 */

const PullQuerySchema = z.object({
  updatedAt: z.string().max(40).optional(),
  id: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

const PushRowSchema = z.object({
  newDocumentState: z.record(z.unknown()),
  assumedMasterState: z.record(z.unknown()).optional(),
});
const PushBodySchema = z.array(PushRowSchema).max(500);

type Row = Record<string, unknown>;

function rowToApiDoc(spec: CollectionSpec, row: Row): Row {
  const doc: Row = {
    id: row.id,
    tripId: row.trip_id,
    authorId: row.author_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    _deleted: row.deleted,
  };
  for (const [api, col] of Object.entries(spec.fields)) doc[api] = row[col];
  return doc;
}

function apiDocToRow(spec: CollectionSpec, doc: Row, deleted: boolean): Row {
  const row: Row = {
    id: doc.id,
    trip_id: doc.tripId,
    author_id: doc.authorId,
    created_at: doc.createdAt,
    updated_at: doc.updatedAt,
    deleted,
  };
  for (const [api, col] of Object.entries(spec.fields)) row[col] = doc[api] ?? null;
  return row;
}

async function userTripIds(tx: postgres.TransactionSql, userId: string): Promise<string[]> {
  const rows = await tx`select trip_id from memberships where user_id = ${userId}`;
  return rows.map((r) => r.trip_id as string);
}

export async function syncRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);

  app.get('/api/sync/:collection/pull', async (req, reply) => {
    const name = (req.params as { collection: string }).collection;
    const spec = COLLECTIONS[name];
    if (!spec) return reply.code(404).send({ error: 'unknown_collection' });
    const q = PullQuerySchema.parse(req.query);

    return withUser(req.userId, async (tx) => {
      const trips = await userTripIds(tx, req.userId);
      if (trips.length === 0) return { documents: [], checkpoint: null };

      const rows = q.updatedAt && q.id
        ? await tx`
            select * from ${tx(spec.table)}
            where trip_id = any(${trips})
              and (updated_at, id::text) > (${q.updatedAt}, ${q.id})
            order by updated_at, id
            limit ${q.limit}
          `
        : await tx`
            select * from ${tx(spec.table)}
            where trip_id = any(${trips})
            order by updated_at, id
            limit ${q.limit}
          `;

      const documents = rows.map((r) => rowToApiDoc(spec, r as Row));
      const last = rows.at(-1) as Row | undefined;
      const checkpoint = last
        ? { updatedAt: last.updated_at, id: last.id }
        : ((q.updatedAt && q.id) ? { updatedAt: q.updatedAt, id: q.id } : null);
      return { documents, checkpoint };
    });
  });

  app.post('/api/sync/:collection/push', async (req, reply) => {
    const name = (req.params as { collection: string }).collection;
    const spec = COLLECTIONS[name];
    if (!spec) return reply.code(404).send({ error: 'unknown_collection' });
    const body = PushBodySchema.parse(req.body);

    return withUser(req.userId, async (tx) => {
      const trips = await userTripIds(tx, req.userId);
      const conflicts: Row[] = [];

      for (const { newDocumentState, assumedMasterState } of body) {
        const deleted = Boolean((newDocumentState as { _deleted?: boolean })._deleted);
        const parsed = spec.schema.safeParse(newDocumentState);
        if (!parsed.success) {
          return reply.code(400).send({ error: 'invalid_document', collection: name });
        }
        const doc = parsed.data as Row;

        // autorização a nível de objeto: o trip do doc PRECISA ser do usuário
        // (o RLS barraria também — camada dupla)
        if (!trips.includes(doc.tripId as string)) {
          return reply.code(403).send({ error: 'not_your_trip' });
        }

        const current = await tx`
          select * from ${tx(spec.table)} where id = ${doc.id as string}
        `;

        if (current.length > 0) {
          const serverUpdatedAt = (current[0] as Row).updated_at;
          const assumedUpdatedAt = (assumedMasterState as Row | undefined)?.updatedAt;
          if (!assumedUpdatedAt || assumedUpdatedAt !== serverUpdatedAt) {
            conflicts.push(rowToApiDoc(spec, current[0] as Row));
            continue;
          }
        }

        const row = apiDocToRow(spec, doc, deleted);
        const cols = Object.keys(row);
        await tx`
          insert into ${tx(spec.table)} ${tx(row, ...cols)}
          on conflict (id) do update set ${tx(row, ...cols.filter((c) => c !== 'id'))}
        `;
      }

      return conflicts;
    });
  });
}
