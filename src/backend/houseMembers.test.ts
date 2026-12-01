import { describe, expect, it } from 'vitest';
import { HouseFailure, type HouseErrorCode } from '../domain/house/rules';
import { A, B, PEOPLE, WORLDS } from '../test/houseWorlds';

/** Remoção de pessoa por quem administra, no simulador e no Postgres (CASA20/CASA39/CASA40). */

async function failsWith(promise: Promise<unknown>, code: HouseErrorCode) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HouseFailure);
  expect((error as HouseFailure).code).toBe(code);
}

describe.each(WORLDS)('Nossa casa: remover pessoa ($name)', { timeout: 60_000 }, (world) => {
  it('só quem administra remove; não remove a si; quem foi removido perde o acesso e o que estava com ele volta a Para dividir', async () => {
    const { a, b, c, inviteId } = await world.shared();
    const today = (await a.listRoutines('2026-01-01', '2026-01-01')).today;
    const withBruno = await b.createTask({ title: 'Consertar a torneira', notes: '', dueDate: null, mode: 'mine' });
    const proposed = await a.createTask({ title: 'Lavar o carro', notes: '', dueDate: null, mode: 'propose' });
    const routine = await a.createRoutine({ title: 'Tirar o lixo', notes: '', cadence: { kind: 'daily' }, startDate: today, mode: 'rotation', fixedId: null, firstId: A });
    await b.respondRoutine(routine.id, routine.version, 'accept');

    await failsWith(b.removeMember(A), 'not_admin');
    await failsWith(a.removeMember(A), 'cannot_remove_self');
    await failsWith(a.removeMember(PEOPLE.c.id), 'member_not_found');
    await failsWith(c.removeMember(B), 'no_house');

    const state = await a.removeMember(B);
    expect(state.members.map((m) => m.displayName)).toEqual(['Ana']);
    await failsWith(a.removeMember(B), 'member_not_found');

    expect((await b.getState()).house).toBeNull();
    await failsWith(b.listTasks(), 'no_house');
    await failsWith(b.actOnTask(withBruno.id, withBruno.version, { type: 'status', status: 'done' }), 'no_house');
    await failsWith(b.listRoutines(today, today), 'no_house');

    const tasks = await a.listTasks();
    expect(tasks.find((t) => t.id === withBruno.id)).toMatchObject({ assigneeId: null, execution: 'todo' });
    expect(tasks.find((t) => t.id === proposed.id)?.offer).toBeNull();
    expect((await a.getTask(withBruno.id)).history.map((h) => h.kind)).toContain('returned_on_leave');
    expect((await a.listRoutines(today, today)).routines[0]).toMatchObject({ mode: 'free', rotation: [] });

    // O convite antigo não traz de volta; um convite novo, aceito por Bruno, sim.
    await failsWith(b.acceptInvite(inviteId!, 'Bruno'), 'invite_used');
    const again = await a.createInvite(PEOPLE.b.email);
    const back = await b.acceptInvite(again.invite.id, 'Bruno');
    expect(back.members.map((m) => [m.displayName, m.role])).toEqual([
      ['Ana', 'admin'],
      ['Bruno', 'member'],
    ]);
  });
});
