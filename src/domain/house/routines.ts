import { addDays, diffDays, isValidDateString } from '../dates';
import type { DateString } from '../types';
import { HouseFailure } from './rules';
import { cleanNotes, cleanTitle } from './tasks';

/**
 * Rotinas (acordos recorrentes) de Nossa casa. Regras espelhadas em SQL
 * (`20261130140000_house_routines.sql`):
 *
 * - Concordância: rotina que põe a outra pessoa como responsável (fixa ou em revezamento) só vale
 *   depois de ela aceitar uma vez; não há aceite diário. Mudar frequência, início ou quem faz pede
 *   novo acordo; título e pista não.
 * - Ocorrência: identificada por rotina + data civil no fuso da casa. Só é gravada quando alguém
 *   age (concluir, pular, cobrir); as demais são calculadas.
 * - Revezamento: a vez é dada pela posição da ocorrência no calendário (`ordinal`). Concluir de
 *   novo, concluir fora de ordem, pular ou cobrir uma vez não muda de quem é a próxima.
 */

export type Cadence = { kind: 'daily' } | { kind: 'weekly'; weekdays: number[] } | { kind: 'interval'; days: number };
export type RoutineMode = 'free' | 'fixed' | 'rotation';
export type Agreement = 'pending' | 'agreed' | 'declined';
export type OccurrenceStatus = 'open' | 'done' | 'skipped';

/** Quantos dias para trás mostrar ocorrências abertas ao voltar ao app. */
export const OVERDUE_WINDOW_DAYS = 7;
export const RANGE_MAX_DAYS = 31;

export interface HouseRoutine {
  id: string;
  title: string;
  notes: string;
  cadence: Cadence;
  startDate: DateString;
  mode: RoutineMode;
  /** Responsável fixo (modo `fixed`). */
  fixedId: string | null;
  /** Ordem do revezamento (modo `rotation`): a ocorrência de ordinal n é de `rotation[n % length]`. */
  rotation: string[];
  agreement: Agreement;
  /** Quem precisa aceitar o acordo atual, se pendente. */
  awaitingId: string | null;
  proposedBy: string;
  active: boolean;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** Ocorrência gravada: só existe quando alguém agiu sobre ela. */
export interface OccurrenceRecord {
  routineId: string;
  date: DateString;
  status: OccurrenceStatus;
  /** Quem cobriu esta vez (não altera a próxima). */
  coveredBy: string | null;
  doneBy: string | null;
  version: number;
}

export interface Occurrence {
  routineId: string;
  date: DateString;
  ordinal: number;
  /** Responsável pelo acordo; `null` em rotina livre ou acordo não aceito. */
  assigneeId: string | null;
  /** Quem faz esta vez: quem cobriu ou o responsável. */
  doerId: string | null;
  status: OccurrenceStatus;
  coveredBy: string | null;
  doneBy: string | null;
  version: number;
}

export interface NewRoutine {
  title: string;
  notes: string;
  cadence: Cadence;
  startDate: DateString;
  mode: RoutineMode;
  fixedId: string | null;
  /** Em revezamento, quem começa; a outra pessoa vem em seguida. */
  firstId: string | null;
}

export type RoutineChange = Omit<NewRoutine, 'firstId'> & { firstId: string | null };

export type OccurrenceAction = 'done' | 'undo' | 'skip' | 'unskip' | 'cover' | 'uncover';

export interface RoutineContext {
  actorId: string;
  partnerId: string | null;
  /** Data civil de hoje no fuso da casa. */
  today: DateString;
  now: string;
  newId: () => string;
}

export type RoutineEventKind =
  | 'routine_created'
  | 'routine_agreed'
  | 'routine_declined'
  | 'routine_changed'
  | 'routine_renamed'
  | 'routine_ended'
  | 'occurrence_done'
  | 'occurrence_undone'
  | 'occurrence_skipped'
  | 'occurrence_unskipped'
  | 'occurrence_covered'
  | 'occurrence_uncovered';

export interface RoutineNotice {
  recipientId: string;
  kind: 'routine_proposed' | 'routine_answered';
}

const isoWeekday = (date: DateString) => {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
};

export function checkCadence(cadence: Cadence): Cadence {
  if (cadence.kind === 'daily') return { kind: 'daily' };
  if (cadence.kind === 'weekly') {
    const days = [...new Set(cadence.weekdays)].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort();
    if (days.length === 0 || days.length !== cadence.weekdays.length) throw new HouseFailure('invalid_cadence');
    return { kind: 'weekly', weekdays: days };
  }
  if (cadence.kind === 'interval' && Number.isInteger(cadence.days) && cadence.days >= 2 && cadence.days <= 60) {
    return { kind: 'interval', days: cadence.days };
  }
  throw new HouseFailure('invalid_cadence');
}

export function isScheduled(cadence: Cadence, start: DateString, date: DateString): boolean {
  const offset = diffDays(date, start);
  if (offset < 0) return false;
  if (cadence.kind === 'daily') return true;
  if (cadence.kind === 'interval') return offset % cadence.days === 0;
  return cadence.weekdays.includes(isoWeekday(date));
}

/** Posição da ocorrência `date` entre as ocorrências da rotina desde o início (a primeira é 0). */
export function ordinalOf(cadence: Cadence, start: DateString, date: DateString): number {
  const offset = diffDays(date, start);
  if (cadence.kind === 'daily') return offset;
  if (cadence.kind === 'interval') return Math.floor(offset / cadence.days);
  const fullWeeks = Math.floor(offset / 7);
  let count = fullWeeks * cadence.weekdays.length;
  for (let d = fullWeeks * 7; d < offset; d++) if (cadence.weekdays.includes(isoWeekday(addDays(start, d)))) count++;
  return count;
}

export function scheduledAssignee(routine: HouseRoutine, ordinal: number): string | null {
  if (routine.agreement !== 'agreed') return null;
  if (routine.mode === 'fixed') return routine.fixedId;
  if (routine.mode === 'rotation' && routine.rotation.length > 0) return routine.rotation[ordinal % routine.rotation.length] ?? null;
  return null;
}

export function occurrenceAt(routine: HouseRoutine, record: OccurrenceRecord | undefined, date: DateString): Occurrence {
  const ordinal = ordinalOf(routine.cadence, routine.startDate, date);
  const assigneeId = scheduledAssignee(routine, ordinal);
  const coveredBy = record?.coveredBy ?? null;
  return {
    routineId: routine.id,
    date,
    ordinal,
    assigneeId,
    doerId: coveredBy ?? assigneeId,
    status: record?.status ?? 'open',
    coveredBy,
    doneBy: record?.doneBy ?? null,
    version: record?.version ?? 0,
  };
}

/** Ocorrências entre `from` e `to` (inclusive). Rotina encerrada não gera novas ocorrências. */
export function occurrencesBetween(
  routine: HouseRoutine,
  records: OccurrenceRecord[],
  from: DateString,
  to: DateString,
): Occurrence[] {
  if (diffDays(to, from) > RANGE_MAX_DAYS) throw new HouseFailure('invalid_date');
  const result: Occurrence[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const record = records.find((r) => r.routineId === routine.id && r.date === date);
    if (!isScheduled(routine.cadence, routine.startDate, date)) continue;
    if (!routine.active && !record) continue;
    result.push(occurrenceAt(routine, record, date));
  }
  return result;
}

/** Precisa do aceite da outra pessoa: o acordo a põe como responsável. */
export function needsAgreement(mode: RoutineMode, fixedId: string | null, proposer: string): boolean {
  return mode === 'rotation' || (mode === 'fixed' && fixedId !== proposer);
}

function checkPeople(input: Pick<NewRoutine, 'mode' | 'fixedId' | 'firstId'>, ctx: RoutineContext) {
  const people = [ctx.actorId, ctx.partnerId].filter((p): p is string => Boolean(p));
  if (input.mode === 'fixed') {
    if (!input.fixedId || !people.includes(input.fixedId)) throw new HouseFailure('invalid_action');
    return { fixedId: input.fixedId, rotation: [] as string[] };
  }
  if (input.mode === 'rotation') {
    if (!ctx.partnerId) throw new HouseFailure('no_partner');
    const first = input.firstId && people.includes(input.firstId) ? input.firstId : ctx.actorId;
    return { fixedId: null, rotation: [first, first === ctx.actorId ? ctx.partnerId : ctx.actorId] };
  }
  return { fixedId: null, rotation: [] as string[] };
}

export function newRoutine(input: NewRoutine, ctx: RoutineContext) {
  const title = cleanTitle(input.title);
  const notes = cleanNotes(input.notes);
  const cadence = checkCadence(input.cadence);
  if (!isValidDateString(input.startDate)) throw new HouseFailure('invalid_date');
  const { fixedId, rotation } = checkPeople(input, ctx);
  const pending = needsAgreement(input.mode, fixedId, ctx.actorId);
  const routine: HouseRoutine = {
    id: ctx.newId(),
    title,
    notes,
    cadence,
    startDate: input.startDate,
    mode: input.mode,
    fixedId,
    rotation,
    agreement: pending ? 'pending' : 'agreed',
    awaitingId: pending ? ctx.partnerId : null,
    proposedBy: ctx.actorId,
    active: true,
    version: 1,
    createdBy: ctx.actorId,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  const notices: RoutineNotice[] = pending && ctx.partnerId ? [{ recipientId: ctx.partnerId, kind: 'routine_proposed' }] : [];
  return { routine, events: ['routine_created'] as RoutineEventKind[], notices };
}

function bump(routine: HouseRoutine, ctx: RoutineContext): HouseRoutine {
  return { ...routine, version: routine.version + 1, updatedAt: ctx.now };
}

export function respondRoutine(routine: HouseRoutine, expectedVersion: number, answer: 'accept' | 'decline', ctx: RoutineContext) {
  if (routine.agreement !== 'pending' || routine.awaitingId !== ctx.actorId) {
    if (answer === 'accept' && routine.agreement === 'agreed' && routine.version === expectedVersion + 1) {
      return { routine, events: [] as RoutineEventKind[], notices: [] as RoutineNotice[], noop: true };
    }
    throw new HouseFailure('offer_stale');
  }
  if (routine.version !== expectedVersion) throw new HouseFailure('task_conflict');
  const next = bump(routine, ctx);
  next.agreement = answer === 'accept' ? 'agreed' : 'declined';
  next.awaitingId = null;
  return {
    routine: next,
    events: [answer === 'accept' ? 'routine_agreed' : 'routine_declined'] as RoutineEventKind[],
    notices: [{ recipientId: routine.proposedBy, kind: 'routine_answered' }] as RoutineNotice[],
    noop: false,
  };
}

/**
 * Mudança de acordo. Frequência, início ou quem faz são materiais: o acordo volta a pendente se a
 * outra pessoa for afetada. Ocorrências já gravadas não mudam; o novo acordo vale para a frente.
 */
export function changeRoutine(routine: HouseRoutine, expectedVersion: number, change: RoutineChange, ctx: RoutineContext) {
  if (!routine.active) throw new HouseFailure('routine_ended');
  if (routine.version !== expectedVersion) throw new HouseFailure('task_conflict');
  const title = cleanTitle(change.title);
  const notes = cleanNotes(change.notes);
  const cadence = checkCadence(change.cadence);
  if (!isValidDateString(change.startDate)) throw new HouseFailure('invalid_date');
  const { fixedId, rotation } = checkPeople(change, ctx);
  const material =
    JSON.stringify(cadence) !== JSON.stringify(routine.cadence) ||
    change.startDate !== routine.startDate ||
    change.mode !== routine.mode ||
    fixedId !== routine.fixedId ||
    rotation.join() !== routine.rotation.join();
  if (!material && title === routine.title && notes === routine.notes) {
    return { routine, events: [] as RoutineEventKind[], notices: [] as RoutineNotice[], noop: true };
  }
  const next = { ...bump(routine, ctx), title, notes };
  const notices: RoutineNotice[] = [];
  if (material) {
    Object.assign(next, { cadence, startDate: change.startDate, mode: change.mode, fixedId, rotation, proposedBy: ctx.actorId });
    // Afeta a outra pessoa se o acordo antigo ou o novo a envolvem.
    const affects =
      needsAgreement(change.mode, fixedId, ctx.actorId) || (routine.agreement === 'agreed' && needsAgreement(routine.mode, routine.fixedId, ctx.actorId));
    const pending = Boolean(ctx.partnerId) && affects && needsAgreement(change.mode, fixedId, ctx.actorId);
    next.agreement = pending ? 'pending' : 'agreed';
    next.awaitingId = pending ? ctx.partnerId : null;
    if (ctx.partnerId && affects) notices.push({ recipientId: ctx.partnerId, kind: 'routine_proposed' });
  }
  return { routine: next, events: [material ? 'routine_changed' : 'routine_renamed'] as RoutineEventKind[], notices, noop: false };
}

export function endRoutine(routine: HouseRoutine, expectedVersion: number, ctx: RoutineContext) {
  if (!routine.active) return { routine, events: [] as RoutineEventKind[], noop: true };
  if (routine.version !== expectedVersion) throw new HouseFailure('task_conflict');
  return { routine: { ...bump(routine, ctx), active: false, awaitingId: null }, events: ['routine_ended'] as RoutineEventKind[], noop: false };
}

/**
 * Ação numa ocorrência. Confere o estado da própria ocorrência (versão do registro), não da
 * rotina inteira. Repetir uma ação já aplicada é `noop`.
 */
export function actOnOccurrence(
  routine: HouseRoutine,
  record: OccurrenceRecord | undefined,
  date: DateString,
  expectedVersion: number,
  action: OccurrenceAction,
  ctx: RoutineContext,
): { record: OccurrenceRecord; event: RoutineEventKind | null; noop: boolean } {
  if (!isValidDateString(date) || !isScheduled(routine.cadence, routine.startDate, date)) throw new HouseFailure('occurrence_not_found');
  if (!routine.active && !record) throw new HouseFailure('routine_ended');
  if (routine.agreement !== 'agreed') throw new HouseFailure('routine_pending');
  const occ = occurrenceAt(routine, record, date);
  const me = ctx.actorId;
  const current: OccurrenceRecord = record ?? { routineId: routine.id, date, status: 'open', coveredBy: null, doneBy: null, version: 0 };
  const noop = { record: current, event: null, noop: true };
  const free = occ.doerId === null;

  const already =
    (action === 'done' && occ.status === 'done') ||
    (action === 'undo' && occ.status !== 'done') ||
    (action === 'skip' && occ.status === 'skipped') ||
    (action === 'unskip' && occ.status !== 'skipped') ||
    (action === 'cover' && occ.coveredBy === me) ||
    (action === 'uncover' && occ.coveredBy !== me);
  if (already) return noop;
  if (current.version !== expectedVersion) throw new HouseFailure('task_conflict');

  const next: OccurrenceRecord = { ...current, version: current.version + 1 };
  switch (action) {
    case 'done':
      if (occ.status === 'skipped') throw new HouseFailure('task_closed');
      if (date > ctx.today) throw new HouseFailure('occurrence_future');
      if (!free && occ.doerId !== me) throw new HouseFailure('not_assignee');
      next.status = 'done';
      next.doneBy = me;
      if (free) next.coveredBy = null;
      return { record: next, event: 'occurrence_done', noop: false };
    case 'undo':
      if (next.doneBy !== me) throw new HouseFailure('not_assignee');
      next.status = 'open';
      next.doneBy = null;
      return { record: next, event: 'occurrence_undone', noop: false };
    case 'skip':
      if (occ.status === 'done') throw new HouseFailure('task_closed');
      if (!free && occ.doerId !== me) throw new HouseFailure('not_assignee');
      next.status = 'skipped';
      return { record: next, event: 'occurrence_skipped', noop: false };
    case 'unskip':
      next.status = 'open';
      return { record: next, event: 'occurrence_unskipped', noop: false };
    case 'cover':
      if (occ.status !== 'open') throw new HouseFailure('task_closed');
      if (occ.assigneeId === me) return noop;
      if (occ.coveredBy) throw new HouseFailure('task_taken');
      next.coveredBy = me;
      return { record: next, event: 'occurrence_covered', noop: false };
    case 'uncover':
      if (occ.status !== 'open') throw new HouseFailure('task_closed');
      next.coveredBy = null;
      return { record: next, event: 'occurrence_uncovered', noop: false };
  }
}

/**
 * Saída de uma pessoa: acordos que a incluem viram rotina livre (para dividir), sem passar a vez
 * dela para quem fica; o histórico de ocorrências é mantido.
 */
export function releaseRoutineOnLeave(routine: HouseRoutine, leaverId: string, now: string): HouseRoutine | null {
  const involved =
    routine.fixedId === leaverId || routine.rotation.includes(leaverId) || routine.awaitingId === leaverId || (routine.agreement === 'pending' && routine.proposedBy === leaverId);
  if (!routine.active || !involved) return null;
  return {
    ...routine,
    mode: 'free',
    fixedId: null,
    rotation: [],
    agreement: 'agreed',
    awaitingId: null,
    version: routine.version + 1,
    updatedAt: now,
  };
}

/**
 * Ocorrências em aberto de hoje e dos últimos `OVERDUE_WINDOW_DAYS` dias que cabem a `me`: as da
 * vez da pessoa, as que ela cobriu e as de rotinas livres.
 */
export function occurrencesForToday(routines: HouseRoutine[], records: OccurrenceRecord[], me: string, today: DateString): Occurrence[] {
  const from = addDays(today, -OVERDUE_WINDOW_DAYS);
  return routines
    .filter((r) => r.active && r.agreement === 'agreed')
    .flatMap((r) => occurrencesBetween(r, records, from, today))
    .filter((o) => o.status === 'open' && (o.doerId === me || o.doerId === null))
    .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}

export const WEEKDAY_LABELS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];

export function cadenceLabel(cadence: Cadence): string {
  if (cadence.kind === 'daily') return 'Todo dia';
  if (cadence.kind === 'interval') return `A cada ${cadence.days} dias`;
  if (cadence.weekdays.length === 7) return 'Todo dia';
  return `Toda ${cadence.weekdays.map((d) => WEEKDAY_LABELS[d - 1]).join(', ')}`;
}
