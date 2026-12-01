import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Postgres real (PGlite, em processo) com as migrações de `supabase/migrations` e o mínimo do
 * Supabase que elas usam: papéis `anon`/`authenticated` com os privilégios padrão do Supabase,
 * `auth.users` e `auth.uid()` lido do JWT.
 * Uma única conexão: chamadas são serializadas, então `for update` não é exercitado aqui.
 */

const MIGRATIONS = new URL('../../supabase/migrations/', import.meta.url);

const PRELUDE = `
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema extensions;
grant usage on schema public to anon, authenticated;
grant usage on schema auth to anon, authenticated;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated;
-- Como no Supabase: tudo o que for criado em public nasce acessível a anon e authenticated
-- (e funções, a PUBLIC). As migrações precisam revogar isso explicitamente.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
`;

export async function migratedDb(): Promise<PGlite> {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(PRELUDE);
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    try {
      await db.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
    } catch (e) {
      throw new Error(`${file}: ${(e as Error).message}`, { cause: e });
    }
  }
  return db;
}

export async function addUser(db: PGlite, email: string, confirmed = true): Promise<string> {
  const id = crypto.randomUUID();
  await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, $3)', [id, email, confirmed ? new Date() : null]);
  return id;
}

interface Session {
  db: PGlite;
  uid: string | null;
}

/** Roda `sql` como a pessoa (`authenticated` com o `sub` dela) ou como `anon`, numa transação. */
export async function runAs<T>({ db, uid }: Session, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx) => {
    if (uid) {
      await tx.exec('set local role authenticated');
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    } else {
      await tx.exec('set local role anon');
    }
    return tx.query<T>(sql, params);
  });
}

/**
 * Cliente com o mesmo contrato de `client.rpc` do supabase-js: argumentos nomeados, convertidos
 * para os tipos declarados da função, e erro como `{ message }`.
 */
export function rpcClient(db: PGlite, uid: string | null): SupabaseClient {
  const signatures = new Map<string, { types: Map<string, string>; returnsVoid: boolean }>();

  async function signature(fn: string) {
    let found = signatures.get(fn);
    if (!found) {
      const { rows } = await db.query<{ name: string | null; type: string | null; ret: string }>(
        `select a.name, format_type(a.type, null) as type, format_type(p.prorettype, null) as ret
         from pg_proc p
         left join lateral unnest(p.proargnames, p.proargtypes::oid[]) as a(name, type) on true
         where p.pronamespace = 'public'::regnamespace and p.proname = $1`,
        [fn],
      );
      found = {
        types: new Map(rows.filter((r) => r.name && r.type).map((r) => [r.name!, r.type!])),
        returnsVoid: rows[0]?.ret === 'void',
      };
      signatures.set(fn, found);
    }
    return found;
  }

  return {
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      try {
        const { types, returnsVoid } = await signature(fn);
        const names = Object.keys(args);
        const list = names.map((name, i) => {
          const type = types.get(name) ?? 'text';
          const p = `$${i + 1}::jsonb`;
          const value = type === 'jsonb' ? p : type.endsWith('[]') ? `array(select jsonb_array_elements_text(${p}))::${type}` : `(${p} #>> '{}')::${type}`;
          return `${name} => ${value}`;
        });
        const { rows } = await runAs<{ r: unknown }>(
          { db, uid },
          returnsVoid ? `select public.${fn}(${list.join(', ')}), null as r` : `select to_jsonb(public.${fn}(${list.join(', ')})) as r`,
          names.map((n) => JSON.stringify(args[n] ?? null)),
        );
        return { data: rows[0]?.r ?? null, error: null };
      } catch (e) {
        return { data: null, error: { message: (e as Error).message } };
      }
    },
  } as unknown as SupabaseClient;
}
