import { isValidDateString } from '../dates';
import type { DateString } from '../types';
import { HouseFailure } from './rules';

/**
 * Tarefas de Nossa casa. Responsabilidade (quem faz), negociação (ofertas) e execução são
 * estados separados: uma proposta pendente não torna ninguém responsável, e o silêncio não
 * muda nenhum deles. Regras espelhadas em `house_task_act` (SQL).
 */

export type ExecutionStatus = 'todo' | 'doing' | 'paused' | 'waiting' | 'done' | 'cancelled';
export type OfferKind = 'proposal' | 'transfer';
export type OfferStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'superseded';
export type CreateMode = 'free' | 'mine' | 'propose' | 'together';

export const TASK_TITLE_MAX = 120;
export const TASK_NOTES_MAX = 500;
export const COMMENT_MAX = 500;
export const PART_TITLE_MAX = 80;
export const PARTS_MAX = 12;

/**
 * Parte de uma tarefa, com responsável próprio. Assumir ou ajudar numa parte não transfere o
 * restante da tarefa, e concluir todas as partes não conclui a tarefa sozinho.
 */
export interface TaskPart {
  id: string;
  title: string;
  assigneeId: string | null;
  /** Pedido de ajuda pendente: quem foi convidada a fazer esta parte. */
  askedId: string | null;
  done: boolean;
  doneBy: string | null;
}

/** Pedido de combinado. `doerId` é quem passa a ser responsável se for aceito. */
export interface TaskOffer {
  id: string;
  kind: OfferKind;
  fromId: string;
  toId: string;
  doerId: string;
  dueDate: DateString | null;
  /** Resposta de "Combinar outro momento" a outra oferta. */
  counter: boolean;
  status: OfferStatus;
  createdAt: string;
}

export interface HouseTask {
  id: string;
  title: string;
  /** Pista compartilhada da casa; não é nota pessoal. Alterá-la não reabre combinados. */
  notes: string;
  dueDate: DateString | null;
  createdBy: string;
  createdAt: string;
  assigneeId: string | null;
  execution: ExecutionStatus;
  version: number;
  updatedAt: string;
  updatedBy: string;
  completedBy: string | null;
  /** Só a oferta pendente; as anteriores ficam no histórico. */
  offer: TaskOffer | null;
  /** "Fazemos juntos": sem responsável único; cada parte tem o seu. */
  joint: boolean;
  parts: TaskPart[];
}

export interface TaskComment {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface TaskHistoryEntry {
  kind: TaskEventKind;
  actorName: string;
  at: string;
}

export interface HouseTaskDetail {
  task: HouseTask;
  comments: TaskComment[];
  history: TaskHistoryEntry[];
}

export type InboxKind =
  | 'offer_received'
  | 'offer_accepted'
  | 'offer_declined'
  | 'offer_withdrawn'
  | 'task_released'
  | 'comment'
  | 'help_requested'
  | 'help_answered'
  | 'routine_proposed'
  | 'routine_answered';

export interface InboxItem {
  id: string;
  kind: InboxKind;
  /** Um dos dois: o aviso é sobre uma tarefa ou sobre uma rotina. */
  taskId: string | null;
  routineId: string | null;
  /** Título da tarefa ou da rotina. */
  taskTitle: string;
  actorName: string;
  /** Avisos repetidos do mesmo tipo e tarefa se acumulam num só. */
  count: number;
  updatedAt: string;
  read: boolean;
}

export interface NewHouseTask {
  title: string;
  notes: string;
  dueDate: DateString | null;
  mode: CreateMode;
  /** Títulos das partes iniciais (usado em "Fazemos juntos"). */
  parts?: string[];
}

/** Ações em partes: não exigem a versão da tarefa; cada uma confere o estado da própria parte. */
export type PartAction =
  | { type: 'part_add'; title: string }
  | { type: 'part_claim'; partId: string }
  | { type: 'part_ask'; partId: string }
  | { type: 'part_answer'; partId: string; answer: 'accept' | 'decline' }
  | { type: 'part_release'; partId: string }
  | { type: 'part_done'; partId: string; done: boolean }
  | { type: 'part_remove'; partId: string };

export type TaskAction =
  | PartAction
  | { type: 'claim' }
  | { type: 'offer'; dueDate: DateString | null }
  | { type: 'respond'; offerId: string; answer: 'accept' | 'decline' }
  | { type: 'counter'; offerId: string; dueDate: DateString }
  | { type: 'withdraw'; offerId: string }
  | { type: 'release' }
  | { type: 'edit'; title: string; notes: string; dueDate: DateString | null }
  | { type: 'status'; status: ExecutionStatus };

export type TaskEventKind =
  | 'created'
  | 'claimed'
  | 'offered'
  | 'countered'
  | 'accepted'
  | 'declined'
  | 'withdrawn'
  | 'superseded'
  | 'released'
  | 'edited'
  | 'started'
  | 'paused'
  | 'waiting'
  | 'resumed'
  | 'done'
  | 'reopened'
  | 'cancelled'
  | 'returned_on_leave'
  | 'part_added'
  | 'part_claimed'
  | 'part_asked'
  | 'part_accepted'
  | 'part_declined'
  | 'part_released'
  | 'part_done'
  | 'part_undone'
  | 'part_removed';

export interface Notice {
  recipientId: string;
  kind: InboxKind;
}

export interface ActionContext {
  actorId: string;
  /** A outra pessoa ativa da casa, se houver. */
  partnerId: string | null;
  now: string;
  newId: () => string;
}

export interface ActionResult {
  task: HouseTask;
  events: TaskEventKind[];
  notices: Notice[];
  /** Repetição de um efeito já aplicado: nada muda nem é registrado de novo. */
  noop: boolean;
}

export const EXECUTION_LABELS: Record<ExecutionStatus, string> = {
  todo: 'A fazer',
  doing: 'Em andamento',
  paused: 'Pausada',
  waiting: 'Aguardando algo',
  done: 'Concluída',
  cancelled: 'Cancelada',
};

const CLOSED: ReadonlySet<ExecutionStatus> = new Set(['done', 'cancelled']);
export const isClosed = (task: Pick<HouseTask, 'execution'>) => CLOSED.has(task.execution);

const STATUS_EVENT: Record<ExecutionStatus, TaskEventKind> = {
  todo: 'reopened',
  doing: 'started',
  paused: 'paused',
  waiting: 'waiting',
  done: 'done',
  cancelled: 'cancelled',
};

export function cleanTitle(title: string): string {
  const value = title.trim().replace(/\s+/g, ' ');
  if (value.length < 1 || value.length > TASK_TITLE_MAX) throw new HouseFailure('invalid_title');
  return value;
}

export function cleanNotes(notes: string): string {
  const value = notes.trim();
  if (value.length > TASK_NOTES_MAX) throw new HouseFailure('invalid_notes');
  return value;
}

export function cleanComment(body: string): string {
  const value = body.trim();
  if (value.length < 1 || value.length > COMMENT_MAX) throw new HouseFailure('invalid_comment');
  return value;
}

export function cleanPartTitle(title: string): string {
  const value = title.trim().replace(/\s+/g, ' ');
  if (value.length < 1 || value.length > PART_TITLE_MAX) throw new HouseFailure('invalid_part');
  return value;
}

export function checkDate(value: DateString | null): DateString | null {
  if (value !== null && !isValidDateString(value)) throw new HouseFailure('invalid_date');
  return value;
}

export function newTask(input: NewHouseTask, ctx: ActionContext): ActionResult {
  const title = cleanTitle(input.title);
  const notes = cleanNotes(input.notes);
  const dueDate = checkDate(input.dueDate);
  if (input.mode === 'propose' && !ctx.partnerId) throw new HouseFailure('no_partner');
  const partTitles = (input.parts ?? []).map((p) => p.trim()).filter(Boolean).map(cleanPartTitle);
  if (partTitles.length > PARTS_MAX) throw new HouseFailure('too_many_parts');
  const task: HouseTask = {
    id: ctx.newId(),
    title,
    notes,
    dueDate,
    createdBy: ctx.actorId,
    createdAt: ctx.now,
    assigneeId: input.mode === 'mine' ? ctx.actorId : null,
    execution: 'todo',
    version: 1,
    updatedAt: ctx.now,
    updatedBy: ctx.actorId,
    completedBy: null,
    offer: null,
    joint: input.mode === 'together',
    parts: partTitles.map((title) => ({ id: ctx.newId(), title, assigneeId: null, askedId: null, done: false, doneBy: null })),
  };
  const events: TaskEventKind[] = ['created'];
  const notices: Notice[] = [];
  if (input.mode === 'mine') events.push('claimed');
  if (input.mode === 'propose') {
    task.offer = offerTo(ctx, 'proposal', ctx.partnerId!, dueDate);
    events.push('offered');
    notices.push({ recipientId: ctx.partnerId!, kind: 'offer_received' });
  }
  return { task, events, notices, noop: false };
}

function offerTo(ctx: ActionContext, kind: OfferKind, toId: string, dueDate: DateString | null): TaskOffer {
  return { id: ctx.newId(), kind, fromId: ctx.actorId, toId, doerId: toId, dueDate, counter: false, status: 'pending', createdAt: ctx.now };
}

/**
 * Aplica uma ação. `expectedVersion` é a versão que a pessoa via: se a tarefa mudou desde então,
 * a ação é recusada (`task_conflict`) em vez de sobrescrever a mudança mais nova. Repetições de
 * um efeito já aplicado pela mesma pessoa voltam como `noop`.
 */
export function applyTaskAction(
  current: HouseTask,
  expectedVersion: number,
  action: TaskAction,
  ctx: ActionContext,
): ActionResult {
  const task: HouseTask = {
    ...current,
    offer: current.offer ? { ...current.offer } : null,
    parts: (current.parts ?? []).map((p) => ({ ...p })),
    joint: current.joint ?? false,
  };
  const me = ctx.actorId;
  const events: TaskEventKind[] = [];
  const notices: Notice[] = [];
  const noop = (): ActionResult => ({ task: current, events: [], notices: [], noop: true });
  const notify = (recipientId: string | null | undefined, kind: InboxKind) => {
    if (recipientId && recipientId !== me) notices.push({ recipientId, kind });
  };
  const closeOffer = (status: OfferStatus) => {
    if (!task.offer) return;
    task.offer = null;
    events.push(status === 'superseded' ? 'superseded' : status === 'withdrawn' ? 'withdrawn' : 'declined');
  };

  const finish = (): ActionResult => {
    task.version += 1;
    task.updatedAt = ctx.now;
    task.updatedBy = me;
    return { task, events, notices, noop: false };
  };

  if (isPartAction(action)) {
    if (isClosed(task)) throw new HouseFailure('task_closed');
    if (action.type === 'part_add') {
      if (task.parts.length >= PARTS_MAX) throw new HouseFailure('too_many_parts');
      task.parts.push({ id: ctx.newId(), title: cleanPartTitle(action.title), assigneeId: null, askedId: null, done: false, doneBy: null });
      events.push('part_added');
      return finish();
    }
    const part = task.parts.find((p) => p.id === action.partId);
    if (!part) throw new HouseFailure('part_not_found');
    switch (action.type) {
      case 'part_claim':
        if (part.assigneeId === me || part.done) return noop();
        if (part.assigneeId) throw new HouseFailure('part_taken');
        part.assigneeId = me;
        part.askedId = null;
        events.push('part_claimed');
        break;
      case 'part_ask':
        if (!ctx.partnerId) throw new HouseFailure('no_partner');
        if (part.askedId === ctx.partnerId || part.done) return noop();
        if (part.assigneeId && part.assigneeId !== me) throw new HouseFailure('part_taken');
        part.askedId = ctx.partnerId;
        events.push('part_asked');
        notify(ctx.partnerId, 'help_requested');
        break;
      case 'part_answer':
        if (part.askedId !== me) {
          if (action.answer === 'accept' && part.assigneeId === me) return noop();
          throw new HouseFailure('offer_stale');
        }
        part.askedId = null;
        if (action.answer === 'accept') part.assigneeId = me;
        events.push(action.answer === 'accept' ? 'part_accepted' : 'part_declined');
        notify(ctx.partnerId, 'help_answered');
        break;
      case 'part_release':
        if (part.assigneeId !== me) throw new HouseFailure('not_assignee');
        part.assigneeId = null;
        events.push('part_released');
        break;
      case 'part_done': {
        if (part.done === action.done) return noop();
        const owner = part.assigneeId ?? (task.joint ? null : task.assigneeId);
        if (owner && owner !== me) throw new HouseFailure('not_assignee');
        part.done = action.done;
        part.doneBy = action.done ? me : null;
        events.push(action.done ? 'part_done' : 'part_undone');
        break;
      }
      case 'part_remove':
        if (part.assigneeId && part.assigneeId !== me) throw new HouseFailure('not_assignee');
        task.parts = task.parts.filter((p) => p.id !== part.id);
        events.push('part_removed');
        break;
    }
    return finish();
  }

  // Efeitos idempotentes avaliados antes da versão: a segunda tentativa vê o estado já aplicado.
  if ((action.type === 'claim' || action.type === 'offer' || action.type === 'release') && task.joint) {
    throw new HouseFailure('invalid_action');
  }
  if (action.type === 'claim') {
    if (task.assigneeId === me) return noop();
    if (task.assigneeId) throw new HouseFailure('task_taken');
  }
  if (action.type === 'status' && task.execution === action.status && (task.assigneeId === me || task.joint)) return noop();
  if ((action.type === 'respond' || action.type === 'counter' || action.type === 'withdraw') && task.offer?.id !== action.offerId) {
    throw new HouseFailure('offer_stale');
  }
  if (task.version !== expectedVersion) throw new HouseFailure('task_conflict');

  switch (action.type) {
    case 'claim': {
      if (isClosed(task)) throw new HouseFailure('task_closed');
      if (task.offer) {
        notify(task.offer.fromId === me ? task.offer.toId : task.offer.fromId, 'offer_withdrawn');
        closeOffer('superseded');
      }
      task.assigneeId = me;
      events.push('claimed');
      break;
    }
    case 'offer': {
      if (isClosed(task)) throw new HouseFailure('task_closed');
      if (!ctx.partnerId) throw new HouseFailure('no_partner');
      if (task.offer) throw new HouseFailure('offer_pending');
      if (task.assigneeId && task.assigneeId !== me) throw new HouseFailure('not_assignee');
      const dueDate = checkDate(action.dueDate);
      task.offer = offerTo(ctx, task.assigneeId === me ? 'transfer' : 'proposal', ctx.partnerId, dueDate);
      events.push('offered');
      notify(ctx.partnerId, 'offer_received');
      break;
    }
    case 'respond': {
      const offer = task.offer!;
      if (offer.toId !== me) throw new HouseFailure('offer_not_for_you');
      if (action.answer === 'accept') {
        task.assigneeId = offer.doerId;
        task.dueDate = offer.dueDate;
        if (task.execution === 'cancelled') task.execution = 'todo';
        task.offer = null;
        events.push('accepted');
        notify(offer.fromId, 'offer_accepted');
      } else {
        closeOffer('declined');
        notify(offer.fromId, 'offer_declined');
      }
      break;
    }
    case 'counter': {
      const offer = task.offer!;
      if (offer.toId !== me) throw new HouseFailure('offer_not_for_you');
      const dueDate = checkDate(action.dueDate);
      // Contraproposta: quem ia assumir propõe outro momento e continua sendo quem faria.
      task.offer = {
        id: ctx.newId(),
        kind: offer.kind,
        fromId: me,
        toId: offer.fromId,
        doerId: offer.doerId,
        dueDate,
        counter: true,
        status: 'pending',
        createdAt: ctx.now,
      };
      events.push('countered');
      notify(offer.fromId, 'offer_received');
      break;
    }
    case 'withdraw': {
      const offer = task.offer!;
      if (offer.fromId !== me) throw new HouseFailure('offer_not_for_you');
      closeOffer('withdrawn');
      notify(offer.toId, 'offer_withdrawn');
      break;
    }
    case 'release': {
      if (task.assigneeId !== me) throw new HouseFailure('not_assignee');
      if (task.offer) {
        notify(task.offer.toId === me ? task.offer.fromId : task.offer.toId, 'offer_withdrawn');
        closeOffer('superseded');
      }
      task.assigneeId = null;
      if (!isClosed(task)) task.execution = 'todo';
      events.push('released');
      notify(ctx.partnerId, 'task_released');
      break;
    }
    case 'edit': {
      const title = cleanTitle(action.title);
      const notes = cleanNotes(action.notes);
      const dueDate = checkDate(action.dueDate);
      if (title === task.title && notes === task.notes && dueDate === task.dueDate) return noop();
      // Título e prazo são materiais: um combinado pendente não pode valer para outra tarefa.
      const material = title !== task.title || dueDate !== task.dueDate;
      if (material && task.offer) {
        notify(task.offer.fromId === me ? task.offer.toId : task.offer.fromId, 'offer_withdrawn');
        closeOffer('superseded');
      }
      Object.assign(task, { title, notes, dueDate });
      events.push('edited');
      break;
    }
    case 'status': {
      const next = action.status;
      const canAct =
        task.assigneeId === me ||
        task.joint ||
        (task.assigneeId === null && task.createdBy === me && (next === 'cancelled' || next === 'todo'));
      if (!canAct) throw new HouseFailure('not_assignee');
      if (task.execution === next) return noop();
      if (isClosed(task) && next !== 'todo') throw new HouseFailure('task_closed');
      const event = next === 'doing' && (task.execution === 'paused' || task.execution === 'waiting') ? 'resumed' : STATUS_EVENT[next];
      if (CLOSED.has(next) && task.offer) {
        notify(task.offer.fromId === me ? task.offer.toId : task.offer.fromId, 'offer_withdrawn');
        closeOffer('superseded');
      }
      task.execution = next;
      task.completedBy = next === 'done' ? me : null;
      events.push(event);
      break;
    }
  }

  return finish();
}

function isPartAction(action: TaskAction): action is PartAction {
  return action.type.startsWith('part_');
}

/**
 * Saída de uma pessoa: o que estava com ela e não terminou volta a "Para dividir", sem ser
 * atribuído a quem fica; combinados e pedidos de ajuda que a envolvem são retirados.
 */
export function returnOnLeave(current: HouseTask, leaverId: string, now: string): ActionResult | null {
  const open = !isClosed(current);
  const holds = current.assigneeId === leaverId && open;
  const involved = current.offer && (current.offer.fromId === leaverId || current.offer.toId === leaverId);
  const parts = current.parts ?? [];
  const holdsParts = open && parts.some((p) => (p.assigneeId === leaverId && !p.done) || p.askedId === leaverId);
  if (!holds && !involved && !holdsParts) return null;
  const task: HouseTask = {
    ...current,
    offer: null,
    parts: parts.map((p) => ({
      ...p,
      assigneeId: open && p.assigneeId === leaverId && !p.done ? null : p.assigneeId,
      askedId: p.askedId === leaverId ? null : p.askedId,
    })),
    version: current.version + 1,
    updatedAt: now,
    updatedBy: leaverId,
  };
  const events: TaskEventKind[] = [];
  if (involved) events.push('withdrawn');
  if (holds) {
    task.assigneeId = null;
    task.execution = 'todo';
  }
  if (holds || holdsParts) events.push('returned_on_leave');
  return { task, events, notices: [], noop: false };
}

export type TaskFilter = 'all' | 'mine' | 'partner' | 'free';

/** Tarefa conjunta conta como "comigo" ou "com a outra pessoa" por quem tem partes nela. */
const hasPartOf = (t: HouseTask, who: (id: string | null) => boolean) => (t.parts ?? []).some((p) => who(p.assigneeId));

export function filterTasks(tasks: HouseTask[], filter: TaskFilter, me: string): HouseTask[] {
  return tasks.filter((t) => {
    if (filter === 'mine') return t.assigneeId === me || (t.joint && hasPartOf(t, (id) => id === me));
    if (filter === 'partner') {
      const other = (id: string | null) => id !== null && id !== me;
      return other(t.assigneeId) || (t.joint && hasPartOf(t, other));
    }
    if (filter === 'free') return t.assigneeId === null && !t.joint && !isClosed(t);
    return true;
  });
}

/**
 * Tarefas da casa que entram em Hoje por referência: abertas, com prazo até hoje ou sem prazo, e
 * aceitas por mim — inteiras ou numa parte ainda aberta (inclusive ajuda aceita em tarefa alheia).
 */
export function houseTasksForToday(tasks: HouseTask[], me: string, today: DateString): HouseTask[] {
  return tasks.filter(
    (t) =>
      !isClosed(t) &&
      (t.dueDate === null || t.dueDate <= today) &&
      (t.assigneeId === me || (t.parts ?? []).some((p) => p.assigneeId === me && !p.done)),
  );
}

export function partsProgress(task: HouseTask): { done: number; total: number } {
  const parts = task.parts ?? [];
  return { done: parts.filter((p) => p.done).length, total: parts.length };
}
