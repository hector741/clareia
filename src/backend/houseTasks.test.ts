import { describe, expect, it } from 'vitest';
import { HouseFailure, type HouseErrorCode } from '../domain/house/rules';
import { filterTasks, houseTasksForToday, type HouseTask } from '../domain/house/tasks';
import { A, B, WORLDS } from '../test/houseWorlds';

/**
 * Tarefas compartilhadas de Nossa casa, no simulador e no Postgres com as migrações (mesmos
 * cenários, mesmo resultado esperado). IDs CASA* seguem o contrato do prompt.
 */

async function failsWith(promise: Promise<unknown>, code: HouseErrorCode) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HouseFailure);
  expect((error as HouseFailure).code).toBe(code);
}

const base = { notes: '', dueDate: null };

describe.each(WORLDS)('Nossa casa: tarefas compartilhadas ($name)', { timeout: 60_000 }, (world) => {
  it('CASA22: tarefa livre não tem responsável; dois assumindo ao mesmo tempo dão uma só confirmação', async () => {
    const { a, b, events } = await world.shared();
    const task = await a.createTask({ ...base, title: 'Trocar o gás', mode: 'free' });
    expect(task.assigneeId).toBeNull();

    const results = await Promise.allSettled([
      a.actOnTask(task.id, task.version, { type: 'claim' }),
      b.actOnTask(task.id, task.version, { type: 'claim' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(((rejected as PromiseRejectedResult).reason as HouseFailure).code).toBe('task_taken');
    expect(await events('claimed')).toBe(1);

    const [current] = await b.listTasks();
    const winner = current!.assigneeId === A ? a : b;
    expect((await winner.actOnTask(task.id, task.version, { type: 'claim' })).version).toBe(current!.version);
    expect(await events('claimed')).toBe(1);
  });

  it('CASA23: proposta pendente não vira responsabilidade nem aparece em Hoje de quem recebe', async () => {
    const { a, b } = await world.shared();
    const task = await a.createTask({ ...base, title: 'Lavar o banheiro', dueDate: '2026-11-29', mode: 'propose' });
    expect(task.assigneeId).toBeNull();
    expect(task.offer).toMatchObject({ kind: 'proposal', fromId: A, toId: B, status: 'pending' });
    const seen = await b.listTasks();
    expect(houseTasksForToday(seen, B, '2026-11-30')).toEqual([]);
    expect(filterTasks(seen, 'free', B)).toHaveLength(1);
    expect((await b.listInbox()).map((n) => n.kind)).toEqual(['offer_received']);
  });

  it('CASA24: aceitar torna responsável; recusar não pede motivo; contraproposta pede confirmação de quem pediu', async () => {
    const { a, b, events } = await world.shared();
    const task = await a.createTask({ ...base, title: 'Pagar a conta de luz', dueDate: '2026-12-01', mode: 'propose' });

    const declined = await b.actOnTask(task.id, task.version, { type: 'respond', offerId: task.offer!.id, answer: 'decline' });
    expect(declined.offer).toBeNull();
    expect(declined.assigneeId).toBeNull();
    expect((await a.listInbox())[0]?.kind).toBe('offer_declined');

    const again = await a.actOnTask(task.id, declined.version, { type: 'offer', dueDate: '2026-12-01' });
    const counter = await b.actOnTask(task.id, again.version, { type: 'counter', offerId: again.offer!.id, dueDate: '2026-12-03' });
    expect(counter.offer).toMatchObject({ fromId: B, toId: A, doerId: B, counter: true, dueDate: '2026-12-03' });
    expect(counter.assigneeId).toBeNull();
    await failsWith(b.actOnTask(task.id, counter.version, { type: 'respond', offerId: counter.offer!.id, answer: 'accept' }), 'offer_not_for_you');

    const agreed = await a.actOnTask(task.id, counter.version, { type: 'respond', offerId: counter.offer!.id, answer: 'accept' });
    expect(agreed).toMatchObject({ assigneeId: B, dueDate: '2026-12-03', offer: null });
    expect(await events('countered')).toBe(1);
    expect(await events('accepted')).toBe(1);
  });

  it('CASA25: mudar título ou prazo invalida a resposta antiga; mudar só a pista mantém o pedido', async () => {
    const { a, b } = await world.shared();
    const task = await a.createTask({ ...base, title: 'Comprar ração', mode: 'propose' });
    const offerId = task.offer!.id;

    const hint = await a.actOnTask(task.id, task.version, { type: 'edit', title: 'Comprar ração', notes: 'A do saco azul', dueDate: null });
    expect(hint.offer?.id).toBe(offerId);

    const changed = await a.actOnTask(task.id, hint.version, { type: 'edit', title: 'Comprar ração e areia', notes: 'A do saco azul', dueDate: null });
    expect(changed.offer).toBeNull();
    await failsWith(b.actOnTask(task.id, changed.version, { type: 'respond', offerId, answer: 'accept' }), 'offer_stale');
    expect((await b.listInbox()).some((n) => n.kind === 'offer_withdrawn')).toBe(true);
  });

  it('CASA26: transferência mantém o responsável até o aceite; liberar devolve a Para dividir', async () => {
    const { a, b } = await world.shared();
    const task = await a.createTask({ ...base, title: 'Levar o lixo', mode: 'mine' });
    const asked = await a.actOnTask(task.id, task.version, { type: 'offer', dueDate: null });
    expect(asked.offer?.kind).toBe('transfer');
    expect(asked.assigneeId).toBe(A);

    const moved = await b.actOnTask(task.id, asked.version, { type: 'respond', offerId: asked.offer!.id, answer: 'accept' });
    expect(moved.assigneeId).toBe(B);
    await failsWith(b.actOnTask(task.id, asked.version, { type: 'respond', offerId: asked.offer!.id, answer: 'accept' }), 'offer_stale');

    await failsWith(a.actOnTask(task.id, moved.version, { type: 'release' }), 'not_assignee');
    const released = await b.actOnTask(task.id, moved.version, { type: 'release' });
    expect(released.assigneeId).toBeNull();
    expect((await a.listInbox()).some((n) => n.kind === 'task_released')).toBe(true);
  });

  it('CASA28: concluir sem aprovação; repetir não duplica; desfazer não sobrescreve mudança mais nova', async () => {
    const { a, b, events } = await world.shared();
    const task = await a.createTask({ ...base, title: 'Regar as plantas', mode: 'mine' });
    await failsWith(b.actOnTask(task.id, task.version, { type: 'status', status: 'done' }), 'not_assignee');

    const started = await a.actOnTask(task.id, task.version, { type: 'status', status: 'doing' });
    const paused = await a.actOnTask(task.id, started.version, { type: 'status', status: 'paused' });
    const resumed = await a.actOnTask(task.id, paused.version, { type: 'status', status: 'doing' });
    const done = await a.actOnTask(task.id, resumed.version, { type: 'status', status: 'done' });
    expect(done).toMatchObject({ execution: 'done', completedBy: A });
    await a.actOnTask(task.id, resumed.version, { type: 'status', status: 'done' });
    expect(await events('done')).toBe(1);
    expect(await events('resumed')).toBe(1);

    const edited = await b.actOnTask(task.id, done.version, { type: 'edit', title: 'Regar as plantas', notes: 'Também a da varanda', dueDate: null });
    await failsWith(a.actOnTask(task.id, done.version, { type: 'status', status: 'todo' }), 'task_conflict');
    const reopened = await a.actOnTask(task.id, edited.version, { type: 'status', status: 'todo' });
    expect(reopened).toMatchObject({ execution: 'todo', notes: 'Também a da varanda', completedBy: null });
  });

  it('CASA30: Hoje e Nossa casa mostram a mesma tarefa, sem cópia pessoal', async () => {
    const { a, b } = await world.shared();
    const task = await a.createTask({ ...base, title: 'Pagar o condomínio', dueDate: '2026-11-30', mode: 'mine' });
    const fromToday = houseTasksForToday(await a.listTasks(), A, '2026-11-30');
    expect(fromToday.map((t) => t.id)).toEqual([task.id]);
    await a.actOnTask(task.id, task.version, { type: 'status', status: 'done' });
    const seenByB = await b.listTasks();
    expect(seenByB).toHaveLength(1);
    expect(seenByB[0]?.execution).toBe('done');
    expect(houseTasksForToday(await a.listTasks(), A, '2026-11-30')).toEqual([]);
    expect(houseTasksForToday([{ ...task, dueDate: '2026-12-05' } as HouseTask], A, '2026-11-30')).toEqual([]);
  });

  it('CASA20/CASA37: quem não é da casa ou saiu não lê nem altera tarefas', async () => {
    const { a, b, c } = await world.shared();
    const task = await a.createTask({ ...base, title: 'Limpar a geladeira', mode: 'free' });
    await failsWith(c.listTasks(), 'no_house');
    await failsWith(c.actOnTask(task.id, task.version, { type: 'claim' }), 'no_house');
    await failsWith(c.getTask(task.id), 'no_house');
    await b.leaveHouse();
    await failsWith(b.actOnTask(task.id, task.version, { type: 'claim' }), 'no_house');
  });

  it('CASA39: ao sair, o que estava com a pessoa volta a Para dividir, sem ir para quem fica', async () => {
    const { a, b } = await world.shared();
    const mine = await b.createTask({ ...base, title: 'Consertar a torneira', mode: 'mine' });
    await b.actOnTask(mine.id, mine.version, { type: 'status', status: 'doing' });
    const proposed = await a.createTask({ ...base, title: 'Lavar o carro', mode: 'propose' });
    await b.leaveHouse();
    const tasks = await a.listTasks();
    expect(tasks.find((t) => t.id === mine.id)).toMatchObject({ assigneeId: null, execution: 'todo' });
    expect(tasks.find((t) => t.id === proposed.id)?.offer).toBeNull();
    expect((await a.getTask(mine.id)).history.map((h) => h.kind)).toContain('returned_on_leave');
  });

  it('CASA43: comentários repetidos viram um aviso acumulado; ler limpa', async () => {
    const { a, b } = await world.shared();
    const task = await a.createTask({ ...base, title: 'Arrumar a sala', mode: 'free' });
    await a.addComment(task.id, 'Eu faço no sábado');
    await a.addComment(task.id, 'Ou domingo');
    await failsWith(a.addComment(task.id, '   '), 'invalid_comment');
    const inbox = await b.listInbox();
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ kind: 'comment', count: 2, actorName: 'Ana', taskTitle: 'Arrumar a sala', read: false });
    expect((await b.getTask(task.id)).comments.map((c) => c.body)).toEqual(['Eu faço no sábado', 'Ou domingo']);
    await b.markInboxRead();
    expect((await b.listInbox())[0]?.read).toBe(true);
    expect(await a.listInbox()).toEqual([]);
  });

  it('CASA27: tarefa conjunta conserva responsáveis por parte; ajuda numa parte não transfere o resto', async () => {
    const { a, b } = await world.shared();
    const joint = await a.createTask({ ...base, title: 'Limpar a cozinha', mode: 'together', parts: ['Lavar a louça', 'Limpar o fogão', ' '] });
    expect(joint).toMatchObject({ joint: true, assigneeId: null });
    expect(joint.parts.map((p) => p.title)).toEqual(['Lavar a louça', 'Limpar o fogão']);
    await failsWith(b.actOnTask(joint.id, joint.version, { type: 'claim' }), 'invalid_action');

    const [louca, fogao] = joint.parts;
    const results = await Promise.allSettled([
      a.actOnTask(joint.id, joint.version, { type: 'part_claim', partId: louca!.id }),
      b.actOnTask(joint.id, joint.version, { type: 'part_claim', partId: louca!.id }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const owner = (await a.listTasks())[0]!.parts[0]!.assigneeId;
    const other = owner === A ? b : a;
    // Partes diferentes ao mesmo tempo não conflitam, mesmo com versão antiga da tarefa.
    const fogaoTask = await other.actOnTask(joint.id, joint.version, { type: 'part_claim', partId: fogao!.id });
    expect(fogaoTask.parts.map((p) => p.assigneeId).sort()).toEqual([A, B]);
    expect(filterTasks([fogaoTask], 'mine', A)).toHaveLength(1);
    expect(filterTasks([fogaoTask], 'partner', A)).toHaveLength(1);
    expect(filterTasks([fogaoTask], 'free', A)).toHaveLength(0);

    const solo = await a.createTask({ ...base, title: 'Preparar o jantar', mode: 'mine' });
    const withPart = await a.actOnTask(solo.id, solo.version, { type: 'part_add', title: 'Comprar o pão' });
    const asked = await a.actOnTask(solo.id, withPart.version, { type: 'part_ask', partId: withPart.parts[0]!.id });
    expect((await b.listInbox()).some((n) => n.kind === 'help_requested')).toBe(true);
    const helped = await b.actOnTask(solo.id, asked.version, { type: 'part_answer', partId: asked.parts[0]!.id, answer: 'accept' });
    expect(helped.assigneeId).toBe(A);
    expect(helped.parts[0]).toMatchObject({ assigneeId: B, askedId: null });
    expect(houseTasksForToday([helped], B, '2026-11-30').map((t) => t.id)).toEqual([solo.id]);
    await failsWith(a.actOnTask(solo.id, helped.version, { type: 'part_done', partId: helped.parts[0]!.id, done: true }), 'not_assignee');
  });

  it('CASA29: concluir todas as partes não conclui a tarefa; concluir a tarefa é decisão explícita', async () => {
    const { a, b, events } = await world.shared();
    const joint = await a.createTask({ ...base, title: 'Arrumar o quarto', mode: 'together', parts: ['Trocar a roupa de cama'] });
    const part = joint.parts[0]!;
    const done = await b.actOnTask(joint.id, joint.version, { type: 'part_done', partId: part.id, done: true });
    await b.actOnTask(joint.id, joint.version, { type: 'part_done', partId: part.id, done: true });
    expect(await events('part_done')).toBe(1);
    expect(done.parts[0]).toMatchObject({ done: true, doneBy: B });
    expect(done.execution).toBe('todo');
    const closed = await a.actOnTask(joint.id, done.version, { type: 'status', status: 'done' });
    expect(closed.execution).toBe('done');
    await failsWith(b.actOnTask(joint.id, closed.version, { type: 'part_add', title: 'Varrer' }), 'task_closed');
  });

  it('valida título, data e proposta sem outra pessoa', async () => {
    const { a, c } = await world.shared();
    await failsWith(a.createTask({ ...base, title: '  ', mode: 'free' }), 'invalid_title');
    await failsWith(a.createTask({ ...base, title: 'X', dueDate: '2026-02-30', mode: 'free' }), 'invalid_date');
    await c.createHouse('Casa da Carla', 'Carla', 'America/Sao_Paulo');
    await failsWith(c.createTask({ ...base, title: 'Varrer', mode: 'propose' }), 'no_partner');
  });
});
