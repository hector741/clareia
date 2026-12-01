import { formatShortDate } from '../../domain/dates';
import type { DateString } from '../../domain/types';
import type { HouseTask, InboxItem, TaskEventKind } from '../../domain/house/tasks';
import type { HouseMember } from '../../domain/house/types';

export type NameOf = (userId: string | null) => string;

export function namesFrom(members: HouseMember[]): NameOf {
  return (userId) => members.find((m) => m.userId === userId)?.displayName ?? 'Pessoa que saiu';
}

export function ownerLabel(task: HouseTask, me: string, nameOf: NameOf): string {
  if (task.joint) return 'Fazemos juntos';
  if (task.assigneeId === null) return 'Para dividir';
  return task.assigneeId === me ? 'Com você' : `Com ${nameOf(task.assigneeId)}`;
}

export function dueLabel(date: DateString | null, today: DateString): string | null {
  if (!date) return null;
  const text = formatShortDate(date, today);
  return date < today ? `Prazo passou: ${text}` : `Prazo: ${text}`;
}

/** Descrição do combinado pendente do ponto de vista de quem lê. */
export function offerLabel(task: HouseTask, me: string, nameOf: NameOf, today: DateString): string | null {
  const offer = task.offer;
  if (!offer) return null;
  const when = offer.dueDate ? ` para ${formatShortDate(offer.dueDate, today)}` : '';
  if (offer.toId !== me) return `Aguardando resposta de ${nameOf(offer.toId)}.`;
  const from = nameOf(offer.fromId);
  if (offer.counter) return `${from} propôs outro momento${when}.`;
  return offer.kind === 'transfer' ? `${from} pediu para você assumir${when}.` : `${from} propôs que você faça${when}.`;
}

const HISTORY: Record<TaskEventKind, string> = {
  created: 'criou a tarefa',
  claimed: 'assumiu',
  offered: 'enviou um pedido',
  countered: 'propôs outro momento',
  accepted: 'aceitou o combinado',
  declined: 'não pôde assumir',
  withdrawn: 'retirou o pedido',
  superseded: 'mudou a tarefa; o pedido anterior deixou de valer',
  released: 'liberou a tarefa para dividir',
  edited: 'editou',
  started: 'começou',
  paused: 'pausou',
  waiting: 'marcou como aguardando algo',
  resumed: 'retomou',
  done: 'concluiu',
  reopened: 'reabriu',
  cancelled: 'cancelou',
  returned_on_leave: 'saiu da casa; o que estava com essa pessoa voltou para Para dividir',
  part_added: 'adicionou uma parte',
  part_claimed: 'assumiu uma parte',
  part_asked: 'pediu ajuda numa parte',
  part_accepted: 'aceitou ajudar numa parte',
  part_declined: 'não pôde ajudar numa parte',
  part_released: 'liberou uma parte',
  part_done: 'concluiu uma parte',
  part_undone: 'reabriu uma parte',
  part_removed: 'removeu uma parte',
};

export const historyLabel = (kind: TaskEventKind) => HISTORY[kind] ?? kind;

export function inboxLabel(item: InboxItem): string {
  const title = `“${item.taskTitle}”`;
  const times = item.count > 1 ? ` (${item.count} vezes)` : '';
  switch (item.kind) {
    case 'offer_received':
      return `${item.actorName} enviou um pedido sobre ${title}${times}.`;
    case 'offer_accepted':
      return `${item.actorName} aceitou ${title}. A troca ficou combinada.`;
    case 'offer_declined':
      return `${item.actorName} não pode assumir ${title}.`;
    case 'offer_withdrawn':
      return `O pedido sobre ${title} foi retirado ou mudou${times}.`;
    case 'task_released':
      return `${item.actorName} liberou ${title}; ela voltou para Para dividir.`;
    case 'comment':
      return `${item.actorName} comentou em ${title}${times}.`;
    case 'help_requested':
      return `${item.actorName} pediu ajuda numa parte de ${title}${times}.`;
    case 'help_answered':
      return `${item.actorName} respondeu ao pedido de ajuda em ${title}${times}.`;
    case 'routine_proposed':
      return `${item.actorName} propôs um acordo para a rotina ${title}. Revise em Rotinas da casa.`;
    case 'routine_answered':
      return `${item.actorName} respondeu ao acordo da rotina ${title}.`;
  }
}

const instant = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const formatInstant = (iso: string) => instant.format(new Date(iso));
