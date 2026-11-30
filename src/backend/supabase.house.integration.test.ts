import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HouseFailure } from '../domain/house/rules';
import { createSupabaseAuth } from './supabase';
import { createSupabaseHouse } from './supabaseHouse';

/**
 * Nossa casa contra um projeto Supabase de TESTE com a migração 20261130120000_houses.sql aplicada.
 * Exige três contas confirmadas (A, B e terceiro C) e CLAREIA_IT_HOUSE=1, para nunca rodar por
 * acidente no projeto de produção. Ainda não executado: ver docs/nossa-casa/TESTES.md.
 */
const url = process.env.CLAREIA_IT_URL;
const key = process.env.CLAREIA_IT_KEY;
const users = JSON.parse(process.env.CLAREIA_IT_USERS ?? '[]') as { email: string; password: string }[];
const enabled = Boolean(url && key) && users.length >= 3 && process.env.CLAREIA_IT_HOUSE === '1';

const newClient = () =>
  createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });

async function person(index: number) {
  const client = newClient();
  await createSupabaseAuth(client).signIn(users[index]!.email, users[index]!.password);
  return { client, house: createSupabaseHouse(client), email: users[index]!.email };
}

async function code(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  return error instanceof HouseFailure ? error.code : String((error as { message?: string } | null)?.message);
}

describe.skipIf(!enabled)('Supabase real: Nossa casa', () => {
  let a: Awaited<ReturnType<typeof person>>;
  let b: Awaited<ReturnType<typeof person>>;
  let c: Awaited<ReturnType<typeof person>>;

  beforeAll(async () => {
    [a, b, c] = await Promise.all([person(0), person(1), person(2)]);
    for (const p of [a, b, c]) await p.house.leaveHouse().catch(() => undefined);
  });

  afterAll(async () => {
    for (const p of [a, b, c]) await p?.house.leaveHouse().catch(() => undefined);
  });

  it('CASA20/CASA21: nenhuma tabela da casa é legível ou gravável diretamente', async () => {
    for (const table of ['houses', 'house_members', 'house_invites', 'house_invite_deliveries', 'house_events']) {
      const read = await a.client.from(table).select('*').limit(1);
      expect(read.error, `select em ${table}`).not.toBeNull();
    }
    const forged = await a.client
      .from('house_members')
      .insert({ house_id: crypto.randomUUID(), user_id: crypto.randomUUID(), display_name: 'X', role: 'admin' });
    expect(forged.error).not.toBeNull();
    const anon = await newClient().rpc('house_get_state');
    expect(anon.error).not.toBeNull();
  });

  it('CASA01/06/07/08/12/13/18: convite só serve à identidade destinatária; aceite idempotente', async () => {
    const created = await a.house.createHouse('Casa de teste', 'Ana', 'America/Sao_Paulo');
    expect(created.myRole).toBe('admin');
    const issued = await a.house.createInvite(b.email);
    expect(JSON.stringify(await a.house.getState())).not.toContain(issued.token);

    expect(await c.house.listReceivedInvites()).toEqual([]);
    expect((await c.house.previewInvite(issued.token)).forYou).toBe(false);
    expect(await code(c.house.acceptInvite(issued.invite.id, 'Carla'))).toBe('invite_not_found');

    await b.house.previewInvite(issued.token);
    expect((await b.house.getState()).house).toBeNull();
    expect((await b.house.listReceivedInvites()).map((i) => i.id)).toEqual([issued.invite.id]);

    const joined = await b.house.acceptInvite(issued.invite.id, 'Bruno');
    expect(joined.members).toHaveLength(2);
    expect((await b.house.acceptInvite(issued.invite.id, 'Bruno')).members).toHaveLength(2);
  });

  it('CASA10/CASA11: capacidade, auto-convite e membro existente', async () => {
    expect(await code(a.house.createInvite(a.email))).toBe('self_invite');
    expect(await code(a.house.createInvite(b.email))).toBe('already_member');
    expect(await code(a.house.createInvite(c.email))).toBe('house_full');
  });

  it('CASA20: terceiro não lê o estado da casa e não consegue sair dela', async () => {
    expect((await c.house.getState()).house).toBeNull();
    expect(await code(c.house.leaveHouse())).toBe('no_house');
  });

  it('CASA39: saída transfere a administração e o último encerra a casa', async () => {
    await a.house.leaveHouse();
    const stays = await b.house.getState();
    expect(stays.myRole).toBe('admin');
    expect(stays.members).toHaveLength(1);
    await b.house.leaveHouse();
    expect((await b.house.getState()).house).toBeNull();
  });
});
