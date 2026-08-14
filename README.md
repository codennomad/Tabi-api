<div align="center">

# 旅 TABI API

### Self-hosted sync backend for TABI — Fastify + PostgreSQL, no Supabase, no compromises on isolation.

<p>
  <img src="https://img.shields.io/github/stars/codennomad/Tabi-api?style=for-the-badge&color=e0533d" alt="Stars" />
  <img src="https://img.shields.io/github/forks/codennomad/Tabi-api?style=for-the-badge&color=e0533d" alt="Forks" />
  <img src="https://img.shields.io/github/license/codennomad/Tabi-api?style=for-the-badge&color=e0533d" alt="License" />
  <img src="https://img.shields.io/github/last-commit/codennomad/Tabi-api?style=for-the-badge&color=e0533d" alt="Last commit" />
  <img src="https://img.shields.io/github/languages/top/codennomad/Tabi-api?style=for-the-badge&color=e0533d" alt="Top language" />
</p>

<p>
  <img src="https://img.shields.io/badge/Fastify_5-000000?style=for-the-badge&logo=fastify&logoColor=white" alt="Fastify" />
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL" />
  <img src="https://img.shields.io/badge/Node.js-5FA04E?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/Zod-3E67B1?style=for-the-badge&logo=zod&logoColor=white" alt="Zod" />
</p>

**Frontend / PWA:** [`codennomad/Tabi`](https://github.com/codennomad/Tabi)

</div>

---

## Overview

**TABI API** is the optional sync server behind [TABI](https://github.com/codennomad/Tabi), the offline-first Japan travel PWA. It lets two people share one itinerary — places, notes, ratings, menu items, itinerary stops, and EXIF-free photos — replicated from each phone's local RxDB store.

It is deliberately **self-hosted**: Fastify 5 + TypeScript + PostgreSQL, following the workspace's `0xPray-api` pattern. **No Supabase**, no third-party BaaS. You own the database, the photos, and the auth.

Security is the headline feature, not an afterthought.

## ✨ Features

- 🛡️ **Two-layer authorization (anti-BOLA)** — every query filters by the authenticated user's trip membership, **and** PostgreSQL enforces Row-Level Security via `current_setting('app.user_id')` as a backstop (`FORCE ROW LEVEL SECURITY`, so it applies even to the table owner). A buggy handler still can't leak someone else's trip.
- 🔑 **Rotating-refresh JWT auth** — short-lived access token (15 min, memory-only on the client) + a 384-bit refresh token stored as its SHA-256 hash, delivered as an httpOnly `SameSite=Strict` cookie scoped to `/api/auth`. Logout revokes.
- 🎟️ **Single-use, hashed invites** — 48-hour, one-time trip invites; the database only ever stores `sha256(token)`, and joining is gated through a `security definer` `accept_invite` function.
- 🔁 **RxDB replication endpoints** — pull/push per collection with `updatedAt,id` checkpoints; push validates each doc with a Zod `.strict()` schema (anti mass-assignment), checks the doc's trip against memberships, and returns the server state on conflict instead of writing.
- 🖼️ **Hardened photo blobs** — WebP only, validated by **magic bytes** (not the header), 8 MB cap, filename must be a valid UUID (no path traversal); blobs live on disk, outside git.
- 🚧 **No CORS by design** — the API is same-origin behind the SPA's domain (Vite proxy in dev, Traefik in prod). Errors never leak stack traces. Global rate limit (300/min) + strict auth limit (10/min).

## 🛠️ Tech Stack

| Concern | Choice |
|---|---|
| **Runtime** | Node.js 20+ (ESM, `"type": "module"`) |
| **Framework** | Fastify 5 |
| **Language** | TypeScript 5.8 (`tsx` in dev) |
| **Database** | PostgreSQL (with RLS) via the `postgres` driver |
| **Auth** | `@fastify/jwt` + `@fastify/cookie`, `bcryptjs` password hashing |
| **Validation** | Zod (`.strict()` per collection) |
| **Rate limiting** | `@fastify/rate-limit` |

## 🏗️ Architecture

```
        RxDB (on each phone)
              │  pull/push by checkpoint (updatedAt,id)
              ▼   same-origin /api  (Vite proxy dev · Traefik prod)
┌─────────────────────── Fastify 5 ───────────────────────┐
│  routes/auth    register · login · refresh · logout      │
│  routes/trips   mine · create · invites                  │
│  routes/sync    :collection/pull · :collection/push      │
│  routes/photos  :id/blob  PUT · GET · DELETE (WebP only)  │
│                                                          │
│  Zod .strict() validation ─ membership check ─ rate limit│
└──────────────────────────────┬───────────────────────────┘
                               │  sets app.user_id per request
                               ▼
┌──────────────────────── PostgreSQL ──────────────────────┐
│  RLS: current_setting('app.user_id') + FORCE ROW LEVEL   │
│  SECURITY on every data table (backstop against BOLA)    │
│  invites store sha256(token) · accept_invite() definer   │
└──────────────────────────────────────────────────────────┘
                               │
                Photo blobs → disk (PHOTOS_DIR, outside git)
```

**Collections:** `places`, `notes`, `ratings`, `photos`, `menuitems`, `itinerarystops`.

## 🚀 Getting Started

**Prerequisites:** Node.js 20+ and a reachable PostgreSQL 16/17 instance.

```bash
# 1. Install
npm install

# 2. Configure environment — copy the example and fill in the blanks
cp .env.example .env
#   Generate a JWT secret (>= 32 chars):
#   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"

# 3. Apply migrations (idempotent, runs migrations/*.sql)
npm run migrate

# 4. Run the dev server (hot reload)
npm run dev          # tsx watch → http://127.0.0.1:8011

# Production
npm run build        # tsc → dist/
npm start            # node dist/index.js
```

**Environment** (`.env` — see [`.env.example`](./.env.example)). Secrets live **here on the server**, never in the client bundle:

| Key | Description |
|---|---|
| `PORT` | Listen port (default `8011`) |
| `HOST` | Bind address (default `127.0.0.1`) |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | **≥ 32 chars** — sign/verify access tokens |
| `PHOTOS_DIR` | Directory for photo blobs (kept outside git) |
| `NODE_ENV` | `production` enables Secure cookies |

> ⚠️ `.env` is git-ignored and must **never** be committed. Only `.env.example` (keys, no values) belongs in the repo.

### Endpoints

| Route | Auth | Description |
|---|---|---|
| `POST /api/auth/register\|login\|refresh\|logout` | — | Session; refresh via httpOnly cookie |
| `GET /api/trips/mine` · `POST /api/trips` | ✔ | The user's trips |
| `POST /api/trips/:id/invites` | ✔ | Generate a single-use invite (plaintext token returned once) |
| `POST /api/invites/accept` | ✔ | Join a trip |
| `GET /api/sync/:collection/pull` | ✔ | RxDB replication (checkpoint `updatedAt,id`) |
| `POST /api/sync/:collection/push` | ✔ | RxDB replication (returns conflicts) |
| `PUT/GET/DELETE /api/photos/:id/blob` | ✔ | WebP photo blobs |

## 📁 Project Structure

```
Tabi-api/
├── src/
│   ├── index.ts          # Fastify bootstrap, plugin registration
│   ├── env.ts            # Zod-validated environment
│   ├── db.ts             # postgres driver + per-request app.user_id
│   ├── collections.ts    # shared collection definitions
│   └── routes/
│       ├── auth.ts       # register / login / refresh / logout
│       ├── trips.ts      # trips + invites
│       ├── sync.ts       # RxDB pull / push
│       └── photos.ts     # WebP blob PUT / GET / DELETE
├── migrations/           # 0001_init.sql, RLS + accept_invite fixes
├── scripts/migrate.ts    # applies migrations/*.sql
└── .env.example
```

## 🔐 Privacy & Security

- **Self-hosted, not Supabase** — the database, the auth, and the photo blobs are entirely yours.
- **RLS as a backstop** — application-layer membership checks *and* PostgreSQL `FORCE ROW LEVEL SECURITY`, so isolation holds even if a handler has a bug.
- **Secrets stay server-side** — the SPA talks to the API same-origin; nothing sensitive is ever bundled into the client.
- **Hashed everything sensitive** — passwords via bcrypt, refresh tokens and invites stored only as SHA-256 hashes.
- **Photos arrive already stripped** — the client re-encodes to metadata-free WebP; the server additionally validates by magic bytes and caps size.

## 📸 Screenshots

> Screenshots coming soon.

## 📝 License

Released under the [MIT License](./LICENSE) — © 2026 codennomad.

---

<div align="center">
<sub>旅 — <em>your trip, your server.</em></sub>
</div>
