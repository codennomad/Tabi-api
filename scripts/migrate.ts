import 'dotenv/config';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import postgres from 'postgres';

/**
 * Runner de migração mínimo: aplica migrations/*.sql em ordem, uma vez cada,
 * registrando em schema_migrations. Sem down-migrations (roll forward).
 */
const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

await sql`
  create table if not exists schema_migrations (
    name text primary key,
    applied_at timestamptz not null default now()
  )
`;

const dir = path.join(import.meta.dirname, '..', 'migrations');
const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();

for (const file of files) {
  const done = await sql`select 1 from schema_migrations where name = ${file}`;
  if (done.length > 0) {
    console.log(`skip  ${file}`);
    continue;
  }
  const body = await readFile(path.join(dir, file), 'utf8');
  await sql.begin(async (tx) => {
    await tx.unsafe(body);
    await tx`insert into schema_migrations (name) values (${file})`;
  });
  console.log(`apply ${file}`);
}

await sql.end();
console.log('migrations ok');
