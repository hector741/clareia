import { describe, expect, it } from 'vitest';
import { addDays } from '../domain/dates';
import { HouseFailure, type HouseErrorCode } from '../domain/house/rules';
import { isScheduled, occurrencesBetween, ordinalOf, type Cadence } from '../domain/house/routines';
import { A, B, WORLDS } from '../test/houseWorlds';

/**
 * Rotinas de Nossa casa, no simulador e no Postgres com as migrações. As datas são relativas ao
 * "hoje" da casa, porque o Postgres usa o relógio real. IDs CASA* seguem o contrato do prompt.
 */

async function failsWith(promise: Promise<unknown>, code: HouseErrorCode) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HouseFailure);
  expect((error as HouseFailure).code).toBe(code);
}

const daily: Cadence = { kind: 'daily' };

describe('Nossa casa: calendário das rotinas', () => {
  it('dias da semana, intervalo e posição estável da ocorrência', () => {
    const weekly: Cadence = { kind: 'weekly', weekdays: [1, 4] }; // segunda e quinta
    expect(isScheduled(weekly, '2026-11-30', '2026-11-30')).toBe(true); // segunda
    expect(isScheduled(weekly, '2026-11-30', '2026-12-01')).toBe(false);
    expect(ordinalOf(weekly, '2026-11-30', '2026-12-03')).toBe(1);
    expect(ordinalOf(weekly, '2026-11-30', '2026-12-07')).toBe(2);
    expect(ordinalOf(weekly, '2026-11-30', '2026-12-17')).toBe(5);
    const every3: Cadence = { kind: 'interval', days: 3 };
    expect(isScheduled(every3, '2026-11-30', '2026-12-03')).toBe(true);
    expect(isScheduled(every3, '2026-11-30', '2026-12-04')).toBe(false);
    expect(ordinalOf(every3, '2026-11-30', '2026-12-06')).toBe(2);
    expect(isScheduled(daily, '2026-11-30', '2026-11-29')).toBe(false);
  });
});

describe.each(WORLDS)('Nossa casa: rotinas ($name)', { timeout: 60_000 }, (world) => {
  async function setup() {
    const w = await world.shared();
    const today = (await w.a.listRoutines('2026-01-01', '2026-01-01')).today;
    const d = (n: number) => addDays(today, n);
    const base = { notes: '', cadence: daily, startDate: today, fixedId: null, firstId: null };
    return { ...w, today, d, base };
  }

  it('CASA32: revezamento só vale após um aceite; não há aceite diário; mudar a frequência pede novo acordo', async () => {
    const { a, b, d, base } = await setup();
    const routine = await a.createRoutine({ ...base, title: 'Tirar o lixo', mode: 'rotation', firstId: A });
    expect(routine).toMatchObject({ agreement: 'pending', awaitingId: B, rotation: [A, B] });
    await failsWith(a.actOnOccurrence(routine.id, d(0), 0, 'done'), 'routine_pending');
    expect((await b.listInbox()).map((n) => [n.kind, n.routineId, n.taskTitle])).toEqual([['routine_proposed', routine.id, 'Tirar o lixo']]);
    await failsWith(a.respondRoutine(routine.id, routine.version, 'accept'), 'offer_stale');

    const agreed = await b.respondRoutine(routine.id, routine.version, 'accept');
    expect(agreed.agreement).toBe('agreed');
    expect((await b.respondRoutine(routine.id, routine.version, 'accept')).version).toBe(agreed.version);
    const board = await a.listRoutines(d(0), d(5));
    const occ = occurrencesBetween(board.routines[0]!, board.records, d(0), d(5));
    expect(occ.map((o) => o.assigneeId)).toEqual([A, B, A, B, A, B]);

    const renamed = await a.changeRoutine(routine.id, agreed.version, { ...base, title: 'Tirar o lixo reciclável', mode: 'rotation', firstId: A });
    expect(renamed.agreement).toBe('agreed');
    await failsWith(a.changeRoutine(routine.id, agreed.version, { ...base, title: 'Outro', mode: 'free' }), 'task_conflict');
    const changed = await a.changeRoutine(routine.id, renamed.version, {
      ...base,
      title: 'Tirar o lixo reciclável',
      cadence: { kind: 'weekly', weekdays: [4, 1] },
      mode: 'rotation',
      firstId: A,
    });
    expect(changed).toMatchObject({ agreement: 'pending', awaitingId: B, cadence: { kind: 'weekly', weekdays: [1, 4] } });
    await failsWith(a.createRoutine({ ...base, title: 'X', mode: 'free', cadence: { kind: 'weekly', weekdays: [] } }), 'invalid_cadence');
    await failsWith(a.createRoutine({ ...base, title: 'X', mode: 'free', cadence: { kind: 'interval', days: 1 } }), 'invalid_cadence');
  });

  it('CASA32: responsável fixo em si mesmo não pede aceite; na outra pessoa, pede', async () => {
    const { a, b, base } = await setup();
    const mine = await a.createRoutine({ ...base, title: 'Regar as plantas', mode: 'fixed', fixedId: A });
    expect(mine.agreement).toBe('agreed');
    const theirs = await a.createRoutine({ ...base, title: 'Passear com o cachorro', mode: 'fixed', fixedId: B });
    expect(theirs).toMatchObject({ agreement: 'pending', awaitingId: B });
    const declined = await b.respondRoutine(theirs.id, theirs.version, 'decline');
    expect(declined).toMatchObject({ agreement: 'declined', awaitingId: null });
    expect((await a.listInbox()).map((n) => n.kind)).toEqual(['routine_answered']);
    const free = await a.createRoutine({ ...base, title: 'Varrer a varanda', mode: 'free' });
    expect(free.agreement).toBe('agreed');
  });

  it('CASA33/CASA34: conclusão repetida ou fora de ordem, pulo e cobertura não mudam a vez seguinte', async () => {
    const { a, b, d, base } = await setup();
    const created = await a.createRoutine({ ...base, startDate: d(-3), title: 'Lavar a louça do jantar', mode: 'rotation', firstId: A });
    await b.respondRoutine(created.id, created.version, 'accept');

    // Bruno conclui a dele (d-2) depois da de Ana (d-1): fora de ordem.
    await failsWith(a.actOnOccurrence(created.id, d(-2), 0, 'done'), 'not_assignee');
    const anaDone = await a.actOnOccurrence(created.id, d(-1), 0, 'done');
    await a.actOnOccurrence(created.id, d(-1), 0, 'done');
    expect(anaDone).toMatchObject({ status: 'done', doneBy: A, version: 1 });
    await b.actOnOccurrence(created.id, d(-2), 0, 'done');
    // Ana pula a vez de d-3 e cobre a de Bruno hoje.
    await a.actOnOccurrence(created.id, d(-3), 0, 'skip');
    const covered = await a.actOnOccurrence(created.id, d(0), 0, 'cover');
    expect(covered.coveredBy).toBe(A);
    await failsWith(b.actOnOccurrence(created.id, d(0), covered.version, 'done'), 'not_assignee');
    await failsWith(b.actOnOccurrence(created.id, d(0), 0, 'skip'), 'task_conflict');
    await a.actOnOccurrence(created.id, d(0), covered.version, 'done');
    await failsWith(a.actOnOccurrence(created.id, d(1), 0, 'done'), 'occurrence_future');
    await failsWith(a.actOnOccurrence(created.id, `${d(0)}T00`, 0, 'done'), 'occurrence_not_found');
    await failsWith(a.actOnOccurrence(created.id, d(-4), 0, 'done'), 'occurrence_not_found');

    const board = await b.listRoutines(d(-3), d(3));
    const occ = occurrencesBetween(board.routines[0]!, board.records, d(-3), d(3));
    expect(occ.map((o) => [o.date, o.assigneeId, o.doerId, o.status])).toEqual([
      [d(-3), A, A, 'skipped'],
      [d(-2), B, B, 'done'],
      [d(-1), A, A, 'done'],
      [d(0), B, A, 'done'],
      [d(1), A, A, 'open'],
      [d(2), B, B, 'open'],
      [d(3), A, A, 'open'],
    ]);
    expect(board.records).toHaveLength(4);

    const undone = await a.actOnOccurrence(created.id, d(0), board.records.find((r) => r.date === d(0))!.version, 'undo');
    expect(undone).toMatchObject({ status: 'open', doneBy: null, coveredBy: A });
  });

  it.skipIf(!world.controlsClock)('CASA33: data civil no fuso da casa, não no UTC', async () => {
    const { a, setClock } = await world.shared();
    // 01/12 às 01h UTC ainda é 30/11 às 22h em São Paulo.
    setClock!('2026-12-01T01:00:00Z');
    const routine = await a.createRoutine({ notes: '', cadence: daily, startDate: '2026-11-30', firstId: null, title: 'Fechar as janelas', mode: 'fixed', fixedId: A });
    expect((await a.listRoutines('2026-11-30', '2026-12-01')).today).toBe('2026-11-30');
    await failsWith(a.actOnOccurrence(routine.id, '2026-12-01', 0, 'done'), 'occurrence_future');
    expect((await a.actOnOccurrence(routine.id, '2026-11-30', 0, 'done')).status).toBe('done');
  });

  it('CASA39: ao sair, os acordos da pessoa viram rotina livre, sem passar a vez para quem fica', async () => {
    const { a, b, d, base } = await setup();
    const created = await a.createRoutine({ ...base, title: 'Trocar a areia do gato', mode: 'rotation', firstId: B });
    await b.respondRoutine(created.id, created.version, 'accept');
    const pending = await b.createRoutine({ ...base, title: 'Limpar o box', mode: 'fixed', fixedId: A });
    await b.leaveHouse();
    const after = (await a.listRoutines(d(0), d(1))).routines;
    expect(after.find((r) => r.id === created.id)).toMatchObject({ mode: 'free', rotation: [], fixedId: null, agreement: 'agreed', active: true });
    expect(after.find((r) => r.id === pending.id)).toMatchObject({ mode: 'free', awaitingId: null, agreement: 'agreed' });
    await failsWith(b.listRoutines(d(0), d(1)), 'no_house');
  });

  it('encerrar não gera novas ocorrências e mantém o que foi feito', async () => {
    const { a, c, d, base } = await setup();
    const routine = await a.createRoutine({ ...base, title: 'Limpar o filtro', mode: 'free' });
    const done = await a.actOnOccurrence(routine.id, d(0), 0, 'done');
    expect(done.doneBy).toBe(A);
    const ended = await a.endRoutine(routine.id, routine.version);
    const board = await a.listRoutines(d(0), d(3));
    const occ = occurrencesBetween(board.routines[0]!, board.records, d(0), d(3));
    expect(ended.active).toBe(false);
    expect(occ.map((o) => o.date)).toEqual([d(0)]);
    await failsWith(a.actOnOccurrence(routine.id, d(1), 0, 'done'), 'routine_ended');
    await failsWith(a.listRoutines(d(-31), d(1)), 'invalid_date');
    await failsWith(c.actOnOccurrence(routine.id, d(0), 1, 'undo'), 'no_house');
  });
});
