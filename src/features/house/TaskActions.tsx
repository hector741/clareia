import { useId, useState, type ReactElement } from 'react';
import { Button } from '../../components/ui/Button';
import { HouseFailure } from '../../domain/house/rules';
import { useConfirm } from '../../app/ConfirmContext';
import { isClosed, partsProgress, type ExecutionStatus, type HouseTask, type TaskAction } from '../../domain/house/tasks';
import type { DateString } from '../../domain/types';
import { houseApi, houseErrorMessage } from './houseApi';
import type { NameOf } from './taskLabels';
import styles from './house.module.css';

/** Erros em que a tela precisa reler a tarefa: outra pessoa mudou algo antes. */
const STALE = new Set(['task_conflict', 'task_taken', 'offer_stale', 'task_not_found']);

interface Props {
  task: HouseTask;
  me: string;
  partnerId: string | null;
  nameOf: NameOf;
  /** Recebe a tarefa como ficou no servidor. */
  onChanged: (task: HouseTask) => void;
  /** Pede uma nova leitura quando a tarefa mudou por outra pessoa. */
  onStale: () => void;
}

export function TaskActions({ task, me, partnerId, nameOf, onChanged, onStale }: Props) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [countering, setCountering] = useState(false);
  const [counterDate, setCounterDate] = useState<DateString>(task.offer?.dueDate ?? '');
  const dateId = useId();
  const offer = task.offer;
  const partner = partnerId ? nameOf(partnerId) : null;

  const act = async (action: TaskAction) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onChanged(await houseApi().actOnTask(task.id, task.version, action));
      setCountering(false);
    } catch (e) {
      setError(houseErrorMessage(e));
      if (e instanceof HouseFailure && STALE.has(e.code)) onStale();
    } finally {
      setBusy(false);
    }
  };

  const status = (next: ExecutionStatus) => void act({ type: 'status', status: next });
  const { done: partsDone, total: partsTotal } = partsProgress(task);
  /** Concluir com partes abertas é uma decisão explícita: as partes ficam como estão. */
  const finish = async () => {
    const open = partsTotal - partsDone;
    if (open > 0) {
      const ok = await confirm({
        title: 'Concluir a tarefa inteira?',
        description: `Ainda ${open === 1 ? 'há 1 parte aberta' : `há ${open} partes abertas`}. Elas ficam registradas como não feitas.`,
        confirmLabel: 'Concluir assim mesmo',
        cancelLabel: 'Voltar',
      });
      if (!ok) return;
    }
    status('done');
  };
  const executionButtons = () => {
    if (task.execution === 'todo') add('start', 'Começar', () => status('doing'));
    if (task.execution === 'doing') {
      add('pause', 'Pausar', () => status('paused'));
      add('wait', 'Aguardando algo', () => status('waiting'));
    }
    if (task.execution === 'paused' || task.execution === 'waiting') add('resume', 'Retomar', () => status('doing'));
    add('done', partsTotal > 0 ? 'Concluir tarefa' : 'Concluir', () => void finish(), 'primary');
  };
  const buttons: ReactElement[] = [];
  const add = (key: string, label: string, onClick: () => void, variant: 'primary' | 'secondary' | 'ghost' = 'secondary') =>
    buttons.push(
      <Button key={key} variant={variant} disabled={busy} onClick={onClick}>
        {label}
      </Button>,
    );

  if (offer && offer.toId === me) {
    add('accept', 'Aceitar', () => void act({ type: 'respond', offerId: offer.id, answer: 'accept' }), 'primary');
    add('counter', 'Combinar outro momento', () => setCountering((v) => !v));
    add('decline', 'Não consigo assumir', () => void act({ type: 'respond', offerId: offer.id, answer: 'decline' }), 'ghost');
  } else if (offer && offer.fromId === me) {
    add('withdraw', 'Retirar pedido', () => void act({ type: 'withdraw', offerId: offer.id }), 'ghost');
  } else if (isClosed(task)) {
    if (task.joint || task.assigneeId === me || (task.assigneeId === null && task.createdBy === me)) {
      add('reopen', task.execution === 'done' ? 'Desfazer conclusão' : 'Reabrir', () => status('todo'));
    }
  } else if (task.joint) {
    executionButtons();
  } else if (task.assigneeId === null) {
    add('claim', 'Eu faço', () => void act({ type: 'claim' }), 'primary');
    if (partner) add('propose', `Propor a ${partner}`, () => void act({ type: 'offer', dueDate: task.dueDate }));
  } else if (task.assigneeId === me) {
    executionButtons();
    if (partner) add('transfer', `Pedir para ${partner} assumir`, () => void act({ type: 'offer', dueDate: task.dueDate }));
    add('release', 'Liberar para dividir', () => void act({ type: 'release' }), 'ghost');
  }

  if (buttons.length === 0 && !error) return null;

  return (
    <div className={styles.taskActions}>
      {buttons.length > 0 ? (
        <div className={styles.actions} role="group" aria-label={`Ações para ${task.title}`}>
          {buttons}
        </div>
      ) : null}
      {countering && offer ? (
        <form
          className={styles.inlineForm}
          onSubmit={(e) => {
            e.preventDefault();
            void act({ type: 'counter', offerId: offer.id, dueDate: counterDate });
          }}
        >
          <label htmlFor={dateId}>Outro dia para fazer</label>
          <input id={dateId} className="control" type="date" required value={counterDate} onChange={(e) => setCounterDate(e.target.value)} />
          <Button type="submit" variant="primary" disabled={busy || !counterDate}>
            Enviar outro momento
          </Button>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className={styles.alert}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
