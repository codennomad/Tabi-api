-- TABI — schema self-hosted + RLS (substitui a versão Supabase)
-- Autorização em duas camadas (anti-BOLA / OWASP API1):
--   1. Toda query da API filtra por membership do usuário autenticado.
--   2. RLS no Postgres com current_setting('app.user_id') como backstop —
--      mesmo um handler com bug não vaza dados de outro trip.
-- A API roda `SET LOCAL app.user_id = '<uuid>'` no início de cada transação.
-- FORCE ROW LEVEL SECURITY aplica as policies até ao dono das tabelas.

create extension if not exists pgcrypto;

-- ============================================================== conta & sessão
-- (sem RLS: acessadas apenas pela camada de auth, sempre por chave única)

create table users (
  id             uuid primary key default gen_random_uuid(),
  email          text not null unique check (email = lower(email) and char_length(email) <= 254),
  password_hash  text not null,
  created_at     timestamptz not null default now()
);

create table refresh_tokens (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users (id) on delete cascade,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index on refresh_tokens (user_id);

-- ============================================================ trips & membros

create table trips (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 120),
  created_by  uuid not null references users (id),
  created_at  timestamptz not null default now()
);

create table memberships (
  trip_id     uuid not null references trips (id) on delete cascade,
  user_id     uuid not null references users (id) on delete cascade,
  role        text not null default 'member' check (role in ('owner', 'member')),
  created_at  timestamptz not null default now(),
  primary key (trip_id, user_id)
);

-- Convite de uso único com expiração. Guarda só o HASH sha256 do token.
create table invites (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references trips (id) on delete cascade,
  token_hash  text not null unique,
  created_by  uuid not null references users (id),
  expires_at  timestamptz not null,
  used_by     uuid references users (id),
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

create function app_user_id() returns uuid
language sql stable as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;

create function is_trip_member(t uuid) returns boolean
language sql stable as $$
  select exists (
    select 1 from memberships
    where trip_id = t and user_id = app_user_id()
  );
$$;

-- =============================================================== dados do trip
-- Espelham as coleções RxDB. created_at/updated_at são TEXT ISO-8601 UTC
-- gerados pelo cliente (autor do dado): formato fixo => ordem lexicográfica
-- é ordem cronológica, exatamente o que o checkpoint do sync usa.
-- `deleted` = soft delete (mapeia o _deleted do RxDB).

create table places (
  id             uuid primary key,
  trip_id        uuid not null references trips (id) on delete cascade,
  author_id      uuid not null references users (id),
  name           text not null check (char_length(name) between 1 and 120),
  category       text not null check (char_length(category) <= 30),
  lat            double precision not null check (lat between -90 and 90),
  lng            double precision not null check (lng between -180 and 180),
  city           text not null default '' check (char_length(city) <= 80),
  avg_price_yen  integer check (avg_price_yen >= 0),
  opening_hours  text not null default '' check (char_length(opening_hours) <= 200),
  status         text not null check (status in ('quero_ir', 'favorito', 'fui')),
  deleted        boolean not null default false,
  created_at     text not null,
  updated_at     text not null
);

create table notes (
  id          uuid primary key,
  trip_id     uuid not null references trips (id) on delete cascade,
  author_id   uuid not null references users (id),
  place_id    uuid not null,
  text        text not null check (char_length(text) between 1 and 4000),
  deleted     boolean not null default false,
  created_at  text not null,
  updated_at  text not null
);

create table ratings (
  id          uuid primary key,
  trip_id     uuid not null references trips (id) on delete cascade,
  author_id   uuid not null references users (id),
  place_id    uuid not null,
  score       integer not null check (score between 1 and 5),
  comment     text not null default '' check (char_length(comment) <= 1000),
  deleted     boolean not null default false,
  created_at  text not null,
  updated_at  text not null
);

create table photos (
  id          uuid primary key,
  trip_id     uuid not null references trips (id) on delete cascade,
  author_id   uuid not null references users (id),
  place_id    uuid not null,
  remote_url  text,
  width       integer not null check (width > 0),
  height      integer not null check (height > 0),
  bytes       integer not null check (bytes >= 0),
  deleted     boolean not null default false,
  created_at  text not null,
  updated_at  text not null
);

create table menu_items (
  id          uuid primary key,
  trip_id     uuid not null references trips (id) on delete cascade,
  author_id   uuid not null references users (id),
  place_id    uuid not null,
  item_name   text not null check (char_length(item_name) between 1 and 120),
  price_yen   integer not null check (price_yen >= 0),
  photo_id    uuid,
  deleted     boolean not null default false,
  created_at  text not null,
  updated_at  text not null
);

create table itinerary_stops (
  id            uuid primary key,
  trip_id       uuid not null references trips (id) on delete cascade,
  author_id     uuid not null references users (id),
  place_id      uuid not null,
  day           integer not null check (day between 1 and 60),
  "order"       integer not null check ("order" >= 0),
  planned_time  text not null default '' check (char_length(planned_time) <= 20),
  deleted       boolean not null default false,
  created_at    text not null,
  updated_at    text not null
);

-- Índices do pull incremental por checkpoint (updated_at, id)
create index on places (trip_id, updated_at, id);
create index on notes (trip_id, updated_at, id);
create index on ratings (trip_id, updated_at, id);
create index on photos (trip_id, updated_at, id);
create index on menu_items (trip_id, updated_at, id);
create index on itinerary_stops (trip_id, updated_at, id);

-- ========================================================================= RLS

alter table trips enable row level security;
alter table trips force row level security;
alter table memberships enable row level security;
alter table memberships force row level security;
alter table invites enable row level security;
alter table invites force row level security;

create policy trips_select on trips for select
  using (is_trip_member(id));
create policy trips_insert on trips for insert
  with check (created_by = app_user_id());

create policy memberships_select on memberships for select
  using (user_id = app_user_id() or is_trip_member(trip_id));
-- insert de membership só permite o PRÓPRIO usuário; a validação do convite
-- acontece no código, na mesma transação (defesa em camadas).
create policy memberships_insert on memberships for insert
  with check (user_id = app_user_id());

create policy invites_select on invites for select
  using (is_trip_member(trip_id));
create policy invites_insert on invites for insert
  with check (is_trip_member(trip_id) and created_by = app_user_id());
create policy invites_update on invites for update
  using (used_by is null)
  with check (used_by = app_user_id());

do $$
declare
  t text;
begin
  foreach t in array array['places', 'notes', 'ratings', 'photos', 'menu_items', 'itinerary_stops']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy %I_select on %I for select using (is_trip_member(trip_id))', t, t);
    execute format(
      'create policy %I_insert on %I for insert with check (is_trip_member(trip_id))', t, t);
    execute format(
      'create policy %I_update on %I for update using (is_trip_member(trip_id)) with check (is_trip_member(trip_id))', t, t);
    -- sem policy de DELETE: remoção física bloqueada, só soft delete
  end loop;
end $$;
