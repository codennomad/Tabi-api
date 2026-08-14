import postgres from 'postgres';
import { env } from './env.js';

export const sql = postgres(env.DATABASE_URL, {
  max: 10,
  onnotice: () => {},
});

/**
 * Toda operação autenticada roda dentro de withUser: a transação recebe
 * `app.user_id`, que as policies de RLS usam. Mesmo que um handler esqueça
 * um WHERE, o Postgres não devolve linha de trip alheio.
 */
export async function withUser<T>(
  userId: string,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`select set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}
