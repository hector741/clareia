import type { PGlite } from '@electric-sql/pglite';
import type { KeyValue } from '../backend/memory';
import { createMemoryHouse } from '../backend/memoryHouse';
import { createSupabaseHouse } from '../backend/supabaseHouse';
import type { HouseApi } from '../backend/types';
import { migratedDb, rpcClient } from './pgHouse';

/**
 * Mesmo cenário de Nossa casa sobre dois "servidores": o simulador em memória e o Postgres real com
 * as migrações (via o adaptador Supabase). Ana (a) e Bruno (b) dividem uma casa; Carla (c) é de fora.
 */

export const PEOPLE = {
  a: { id: '00000000-0000-4000-8000-00000000000a', email: 'ana@exemplo.com' },
  b: { id: '00000000-0000-4000-8000-00000000000b', email: 'bruno@exemplo.com' },
  c: { id: '00000000-0000-4000-8000-00000000000c', email: 'carla@exemplo.com' },
};
export const A = PEOPLE.a.id;
export const B = PEOPLE.b.id;
type Who = keyof typeof PEOPLE;

export interface HouseWorld {
  a: HouseApi;
  b: HouseApi;
  c: HouseApi;
  /** Convite que Bruno aceitou para entrar. */
  inviteId?: string;
  /** Quantos eventos de tarefa deste tipo foram gravados. */
  events: (kind: string) => Promise<number>;
  /** Só no simulador: o Postgres usa o relógio real. */
  setClock?: (iso: string) => void;
}

export interface WorldKind {
  name: string;
  controlsClock: boolean;
  /** Casa de Ana e Bruno já formada. */
  shared: () => Promise<HouseWorld>;
}

function kv(): KeyValue {
  const data = new Map<string, string>();
  return { get: (k) => data.get(k) ?? null, set: (k, v) => void data.set(k, v), remove: (k) => void data.delete(k) };
}

async function formHouse(world: HouseWorld) {
  await world.a.createHouse('Nossa casa', 'Ana', 'America/Sao_Paulo');
  const { invite } = await world.a.createInvite(PEOPLE.b.email);
  await world.b.acceptInvite(invite.id, 'Bruno');
  return { ...world, inviteId: invite.id };
}

/** Relógio às 12h UTC = 9h em São Paulo: a data civil da casa é a mesma do relógio. */
export const memoryWorld: WorldKind = {
  name: 'simulador',
  controlsClock: true,
  shared: async () => {
    const store = kv();
    let clock = new Date('2026-11-30T12:00:00Z');
    const client = (who: Who) => createMemoryHouse(store, () => ({ ...PEOPLE[who], verified: true }), () => clock);
    return formHouse({
      a: client('a'),
      b: client('b'),
      c: client('c'),
      events: async (kind) => {
        const db = JSON.parse(store.get('clareia-memory:houses') ?? '{}') as { taskEvents?: { kind: string }[] };
        return (db.taskEvents ?? []).filter((e) => e.kind === kind).length;
      },
      setClock: (iso) => (clock = new Date(iso)),
    });
  },
};

let shared: Promise<PGlite> | null = null;
export const pgDb = () => (shared ??= migratedDb());

export const postgresWorld: WorldKind = {
  name: 'Postgres com as migrações',
  controlsClock: false,
  shared: async () => {
    const db = await pgDb();
    await db.exec('truncate auth.users cascade');
    for (const p of Object.values(PEOPLE)) {
      await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [p.id, p.email]);
    }
    const client = (who: Who) => createSupabaseHouse(rpcClient(db, PEOPLE[who].id));
    return formHouse({
      a: client('a'),
      b: client('b'),
      c: client('c'),
      events: async (kind) =>
        (await db.query<{ n: number }>('select count(*)::int as n from public.house_task_events where kind = $1', [kind])).rows[0]!.n,
    });
  },
};

export const WORLDS = [memoryWorld, postgresWorld];
