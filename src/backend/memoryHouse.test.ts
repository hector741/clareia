import { describe, expect, it } from 'vitest';
import { HouseFailure, type HouseErrorCode } from '../domain/house/rules';
import { makeTask } from '../test/factories';
import { createMemoryBackend, type KeyValue } from './memory';
import { createMemoryHouse } from './memoryHouse';

/**
 * Regras de Nossa casa no simulador (backend em memória). Os IDs CASA* seguem o contrato do
 * prompt. Isto não comprova RLS nem concorrência do Postgres: ver o teste de integração.
 */

function memoryKv(): KeyValue & { dump(): Record<string, string> } {
  const data = new Map<string, string>();
  return {
    get: (k) => data.get(k) ?? null,
    set: (k, v) => void data.set(k, v),
    remove: (k) => void data.delete(k),
    dump: () => Object.fromEntries(data),
  };
}

/** Um "servidor" e várias pessoas, com relógio controlável. */
function world() {
  const kv = memoryKv();
  let clock = new Date('2026-11-30T12:00:00Z');
  let current: { id: string; email: string } | null = null;
  const house = createMemoryHouse(kv, () => (current ? { ...current, verified: true } : null), () => clock);
  const people = {
    a: { id: 'user-a', email: 'ana@exemplo.com' },
    b: { id: 'user-b', email: 'Bruno.Silva+casa@exemplo.com' },
    c: { id: 'user-c', email: 'carla@exemplo.com' },
  };
  return {
    house,
    kv,
    /** Cliente com identidade fixa sobre o mesmo "servidor", como outro aparelho. */
    clientFor(who: keyof typeof people) {
      return createMemoryHouse(kv, () => ({ ...people[who], verified: true }), () => clock);
    },
    as(who: keyof typeof people | null) {
      current = who ? people[who] : null;
    },
    advance(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
    events(kind: string) {
      const db = JSON.parse(kv.get('clareia-memory:houses') ?? '{}') as { events?: { kind: string }[] };
      return (db.events ?? []).filter((e) => e.kind === kind).length;
    },
  };
}

async function failsWith(promise: Promise<unknown>, code: HouseErrorCode) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HouseFailure);
  expect((error as HouseFailure).code).toBe(code);
}

const DAY = 86_400_000;

async function houseWithInviteForB() {
  const w = world();
  w.as('a');
  await w.house.createHouse('Nossa casa', 'Ana', 'America/Sao_Paulo');
  const issued = await w.house.createInvite('  bruno.silva+casa@EXEMPLO.com ');
  return { w, issued };
}

describe('Nossa casa no simulador', () => {
  it('CASA01: criar casa cria a participação de quem cria; dados inválidos não deixam casa órfã', async () => {
    const w = world();
    w.as('a');
    await failsWith(w.house.createHouse('   ', 'Ana', 'America/Sao_Paulo'), 'invalid_name');
    await failsWith(w.house.createHouse('Casa', 'Ana', 'Fuso/Inexistente'), 'invalid_time_zone');
    expect((await w.house.getState()).house).toBeNull();

    const state = await w.house.createHouse('  Nossa   casa ', 'Ana', 'America/Sao_Paulo');
    expect(state.house?.name).toBe('Nossa casa');
    expect(state.myRole).toBe('admin');
    expect(state.members).toEqual([expect.objectContaining({ displayName: 'Ana', role: 'admin', isYou: true })]);
    await failsWith(w.house.createHouse('Outra', 'Ana', 'America/Sao_Paulo'), 'has_house');
  });

  it('CASA11/CASA14: auto-convite, membro e pendente duplicado; conta inexistente não muda a resposta', async () => {
    const { w, issued } = await houseWithInviteForB();
    expect(issued.invite.email).toBe('bruno.silva+casa@exemplo.com');
    expect(issued.invite.deliveryStatus).toBe('not_configured');
    expect(issued.token).toMatch(/^[0-9a-f]{64}$/);
    await failsWith(w.house.createInvite('ANA@exemplo.com'), 'self_invite');
    await failsWith(w.house.createInvite('bruno.silva+casa@exemplo.com'), 'invite_pending');
    // Pontos e "+" não são removidos: outro endereço, outro convite.
    const other = await w.house.createInvite('ninguem-cadastrado@exemplo.com');
    expect(other.invite.status).toBe('pending');
  });

  it('CASA06/CASA12/CASA13: só a identidade destinatária vê e aceita; terceiro com link não entra', async () => {
    const { w, issued } = await houseWithInviteForB();
    w.as('c');
    expect(await w.house.listReceivedInvites()).toEqual([]);
    const preview = await w.house.previewInvite(issued.token);
    expect(preview.forYou).toBe(false);
    expect(preview.emailHint).toBe('b***@exemplo.com');
    await failsWith(w.house.acceptInvite(issued.invite.id, 'Carla'), 'invite_not_found');
    await failsWith(w.house.declineInvite(issued.invite.id), 'invite_not_found');

    w.as('b');
    const received = await w.house.listReceivedInvites();
    expect(received).toEqual([expect.objectContaining({ id: issued.invite.id, houseName: 'Nossa casa', inviterName: 'Ana' })]);
  });

  it('CASA07/CASA08: abrir o convite não o consome; aceite cria uma participação e repetir é idempotente', async () => {
    const { w, issued } = await houseWithInviteForB();
    w.as('b');
    await w.house.previewInvite(issued.token);
    await w.house.previewInvite(issued.token);
    expect((await w.house.getState()).house).toBeNull();
    expect(await w.house.listReceivedInvites()).toHaveLength(1);

    const joined = await w.house.acceptInvite(issued.invite.id, 'Bruno');
    expect(joined.members.map((m) => m.displayName)).toEqual(['Ana', 'Bruno']);
    expect(joined.myRole).toBe('member');
    expect(joined.invites).toEqual([]);
    const again = await w.house.acceptInvite(issued.invite.id, 'Bruno');
    expect(again.members).toHaveLength(2);
    expect(w.events('member_joined')).toBe(1);
  });

  it('CASA09: expirado, cancelado, recusado e token anterior após novo link impedem a entrada', async () => {
    const { w, issued } = await houseWithInviteForB();

    // Novo link: o anterior deixa de valer; rotação tem intervalo mínimo.
    await failsWith(w.house.rotateInvite(issued.invite.id), 'rate_limited');
    w.advance(61_000);
    const rotated = await w.house.rotateInvite(issued.invite.id);
    expect(rotated.invite.version).toBe(2);
    w.as('b');
    await failsWith(w.house.previewInvite(issued.token), 'invite_not_found');
    expect((await w.house.previewInvite(rotated.token)).forYou).toBe(true);

    // Expira em 7 dias.
    w.advance(8 * DAY);
    await failsWith(w.house.acceptInvite(issued.invite.id, 'Bruno'), 'invite_expired');

    // Cancelado.
    w.as('a');
    const renewed = await w.house.rotateInvite(issued.invite.id);
    await w.house.cancelInvite(renewed.invite.id);
    w.as('b');
    await failsWith(w.house.acceptInvite(issued.invite.id, 'Bruno'), 'invite_revoked');

    // Recusado.
    w.as('a');
    const second = await w.house.createInvite('bruno.silva+casa@exemplo.com');
    w.as('b');
    await w.house.declineInvite(second.invite.id);
    await failsWith(w.house.acceptInvite(second.invite.id, 'Bruno'), 'invite_declined');
  });

  it('CASA09: casa encerrada e convite de quem perdeu a administração não valem', async () => {
    const { w, issued } = await houseWithInviteForB();
    w.as('a');
    await w.house.leaveHouse();
    w.as('b');
    expect(await w.house.listReceivedInvites()).toEqual([]);
    expect((await w.house.previewInvite(issued.token)).status).toBe('revoked');
    await failsWith(w.house.acceptInvite(issued.invite.id, 'Bruno'), 'invite_revoked');
  });

  it('CASA10: capacidade da casa e uma casa ativa por pessoa', async () => {
    const { w, issued } = await houseWithInviteForB();
    const forC = await w.house.createInvite('carla@exemplo.com');
    w.as('b');
    await w.house.acceptInvite(issued.invite.id, 'Bruno');
    w.as('c');
    await failsWith(w.house.acceptInvite(forC.invite.id, 'Carla'), 'house_full');
    w.as('a');
    await failsWith(w.house.createInvite('outra@exemplo.com'), 'house_full');

    // Carla cria a própria casa e convida Bruno, que já participa de outra.
    w.as('c');
    await w.house.createHouse('Casa da Carla', 'Carla', 'America/Sao_Paulo');
    const forB = await w.house.createInvite('bruno.silva+casa@exemplo.com');
    w.as('b');
    await failsWith(w.house.acceptInvite(forB.invite.id, 'Bruno'), 'has_house');
    expect((await w.house.getState()).house?.name).toBe('Nossa casa');
  });

  it('CASA10: aceites simultâneos não passam da capacidade', async () => {
    const { w, issued } = await houseWithInviteForB();
    const forC = await w.house.createInvite('carla@exemplo.com');
    // As duas chamadas começam antes de qualquer uma terminar.
    const results = await Promise.allSettled([
      w.clientFor('b').acceptInvite(issued.invite.id, 'Bruno'),
      w.clientFor('c').acceptInvite(forC.invite.id, 'Carla'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    w.as('a');
    expect((await w.house.getState()).members).toHaveLength(2);
  });

  it('CASA39/CASA40: sair transfere a administração; o último encerra; convite antigo não restaura a entrada', async () => {
    const { w, issued } = await houseWithInviteForB();
    w.as('b');
    await w.house.acceptInvite(issued.invite.id, 'Bruno');

    w.as('a');
    await w.house.leaveHouse();
    expect((await w.house.getState()).house).toBeNull();
    w.as('b');
    const stays = await w.house.getState();
    expect(stays.myRole).toBe('admin');
    expect(stays.members.map((m) => m.displayName)).toEqual(['Bruno']);
    expect(w.events('admin_transferred')).toBe(1);

    await w.house.leaveHouse();
    expect((await w.house.getState()).house).toBeNull();
    await failsWith(w.house.acceptInvite(issued.invite.id, 'Bruno'), 'invite_used');
    expect(w.events('house_closed')).toBe(1);
  });

  it('exige sessão para qualquer operação', async () => {
    const w = world();
    w.as(null);
    await failsWith(w.house.getState(), 'not_authenticated');
    await failsWith(w.house.listReceivedInvites(), 'not_authenticated');
  });
});

describe('Nossa casa e os dados pessoais (backend em memória completo)', () => {
  async function signInNew(backend: ReturnType<typeof createMemoryBackend>, email: string) {
    await backend.auth.signUp(email, 'senha-de-teste', 'http://localhost/');
    await backend.auth.verifyLink(`memory:${email}`, 'email');
  }

  it('CASA02/CASA42: entrar na casa não compartilha tarefas, listas nem compras pessoais', async () => {
    const kv = memoryKv();
    const backend = createMemoryBackend(kv);

    await signInNew(backend, 'ana@exemplo.com');
    await backend.remote.saveTask(makeTask({ id: 'tarefa-da-ana', title: 'Consulta particular' }));
    await backend.house.createHouse('Nossa casa', 'Ana', 'America/Sao_Paulo');
    const issued = await backend.house.createInvite('bruno@exemplo.com');
    await backend.auth.signOut();

    await signInNew(backend, 'bruno@exemplo.com');
    await backend.house.acceptInvite(issued.invite.id, 'Bruno');
    const brunoData = await backend.remote.fetchAll();
    expect(brunoData.tasks).toEqual([]);
    expect(brunoData.shopping.lists).toEqual([]);
    expect((await backend.house.getState()).members).toHaveLength(2);
    await backend.auth.signOut();

    await backend.auth.signIn('ana@exemplo.com', 'senha-de-teste');
    expect((await backend.remote.fetchAll()).tasks.map((t) => t.id)).toEqual(['tarefa-da-ana']);
  });

  it('CASA41: dados da casa e tokens não fazem parte do snapshot pessoal (base do backup)', async () => {
    const kv = memoryKv();
    const backend = createMemoryBackend(kv);
    await signInNew(backend, 'ana@exemplo.com');
    await backend.house.createHouse('Nossa casa', 'Ana', 'America/Sao_Paulo');
    const issued = await backend.house.createInvite('bruno@exemplo.com');
    const snapshot = JSON.stringify(await backend.remote.fetchAll());
    expect(snapshot).not.toContain(issued.token);
    expect(snapshot).not.toContain('Nossa casa');
    expect(snapshot).not.toContain('bruno@exemplo.com');
  });
});
