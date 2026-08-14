import { z } from 'zod';

/**
 * Registro coleção RxDB ↔ tabela Postgres.
 * O Zod de push é um ALLOWLIST estrito (anti mass-assignment / OWASP API3):
 * campo fora do schema derruba a linha. `fields` mapeia apiName → coluna.
 */

const baseDoc = {
  id: z.string().uuid(),
  tripId: z.string().uuid(),
  authorId: z.string().uuid(),
  createdAt: z.string().max(40),
  updatedAt: z.string().max(40),
  _deleted: z.boolean().optional(),
};

export type CollectionSpec = {
  table: string;
  schema: z.ZodType;
  /** apiField → column (além dos comuns id/trip_id/author_id/created_at/updated_at/deleted) */
  fields: Record<string, string>;
};

export const COLLECTIONS: Record<string, CollectionSpec> = {
  places: {
    table: 'places',
    fields: {
      name: 'name',
      category: 'category',
      lat: 'lat',
      lng: 'lng',
      city: 'city',
      avgPriceYen: 'avg_price_yen',
      openingHours: 'opening_hours',
      status: 'status',
    },
    schema: z
      .object({
        ...baseDoc,
        name: z.string().min(1).max(120),
        category: z.string().max(30),
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        city: z.string().max(80).default(''),
        avgPriceYen: z.number().int().nonnegative().nullable().default(null),
        openingHours: z.string().max(200).default(''),
        status: z.enum(['quero_ir', 'favorito', 'fui']),
      })
      .strict(),
  },
  notes: {
    table: 'notes',
    fields: { placeId: 'place_id', text: 'text' },
    schema: z
      .object({
        ...baseDoc,
        placeId: z.string().uuid(),
        text: z.string().min(1).max(4000),
      })
      .strict(),
  },
  ratings: {
    table: 'ratings',
    fields: { placeId: 'place_id', score: 'score', comment: 'comment' },
    schema: z
      .object({
        ...baseDoc,
        placeId: z.string().uuid(),
        score: z.number().int().min(1).max(5),
        comment: z.string().max(1000).default(''),
      })
      .strict(),
  },
  photos: {
    table: 'photos',
    fields: {
      placeId: 'place_id',
      remoteUrl: 'remote_url',
      width: 'width',
      height: 'height',
      bytes: 'bytes',
    },
    schema: z
      .object({
        ...baseDoc,
        placeId: z.string().uuid(),
        remoteUrl: z.string().max(500).nullable().default(null),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        bytes: z.number().int().nonnegative(),
      })
      .strict(),
  },
  menuitems: {
    table: 'menu_items',
    fields: {
      placeId: 'place_id',
      itemName: 'item_name',
      priceYen: 'price_yen',
      photoId: 'photo_id',
    },
    schema: z
      .object({
        ...baseDoc,
        placeId: z.string().uuid(),
        itemName: z.string().min(1).max(120),
        priceYen: z.number().int().nonnegative(),
        photoId: z.string().uuid().nullable().default(null),
      })
      .strict(),
  },
  itinerarystops: {
    table: 'itinerary_stops',
    fields: {
      placeId: 'place_id',
      day: 'day',
      order: 'order',
      plannedTime: 'planned_time',
    },
    schema: z
      .object({
        ...baseDoc,
        placeId: z.string().uuid(),
        day: z.number().int().min(1).max(60),
        order: z.number().int().min(0),
        plannedTime: z.string().max(20).default(''),
      })
      .strict(),
  },
};
