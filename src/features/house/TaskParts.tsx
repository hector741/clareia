import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { HouseFailure } from '../../domain/house/rules';
import { isClosed, partsProgress, PART_TITLE_MAX, PARTS_MAX, type HouseTask, type PartAction, type TaskPart } from '../../domain/house/tasks';
import { houseApi, houseErrorMessage } from './houseApi';
import type { NameOf } from './taskLabels';
import styles from './house.module.css';

const STALE = new Set(['part_not_found', 'part_taken', 'offer_stale', 'task_closed']);

interface Props {
  task: HouseTask;
  me: string;
  partnerId: string | null;
  nameOf: NameOf;
  onChanged: (task: HouseTask) => void;
  onStale: () => void;
}

/**
 * Partes com responsável próprio. Ajudar numa parte não transfere o restante da tarefa, e
 * concluir todas as partes não conclui a tarefa: isso fica a cargo de "Concluir tarefa".
 */
export function TaskParts({ task, me, partnerId, nameOf, onChanged, onStale }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const closed = isClosed(task);
  const partner = partnerId ? nameOf(partnerId) : null;
  const { done, total } = partsProgress(task);

  const act = async (action: PartAction) => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      onChanged(await houseApi().actOnTask(task.id, task.version, action));
      return true;
    } catch (e) {
      setError(
        action.type === 'part_add'
          ? `${houseErrorMessage(e)} Seu texto foi mantido para tentar novamente.`
          : houseErrorMessage(e),
      );
      if (e instanceof HouseFailure && STALE.has(e.code)) onStale();
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (await act({ type: 'part_add', title })) setTitle('');
  };

  /** Quem pode marcar a parte: o responsável dela; sem responsável, o da tarefa (ou qualquer um, se conjunta). */
  const canToggle = (p: TaskPart) => {
    const owner = p.assigneeId ?? (task.joint ? null : task.assigneeId);
    return !closed && (owner === null || owner === me);
  };

  const ownerText = (p: TaskPart) => {
    if (p.askedId) return p.askedId === me ? 'Pedido de ajuda para você' : `Pedido de ajuda para ${nameOf(p.askedId)}`;
    if (!p.assigneeId) return 'Sem responsável';
    return p.assigneeId === me ? 'Com você' : `Com ${nameOf(p.assigneeId)}`;
  };

  if (total === 0 && closed) return null;

  return (
    <section className={styles.card} aria-labelledby="partes">
      <h2 id="partes" className={styles.heading}>
        Partes
      </h2>
      {total > 0 ? (
        <p className={styles.muted}>
          {done} de {total} {total === 1 ? 'parte concluída' : 'partes concluídas'}. Concluir as partes não conclui a tarefa;
          use “Concluir tarefa” quando estiver tudo certo.
        </p>
      ) : (
        <p className={styles.muted}>Divida a tarefa em partes para combinar quem faz cada uma ou pedir ajuda só num pedaço.</p>
      )}
      <ul className={styles.list} aria-label="Partes da tarefa">
        {task.parts.map((p) => (
          <li key={p.id} className={styles.taskRow}>
            <label className={styles.choice}>
              <input
                type="checkbox"
                checked={p.done}
                disabled={busy || !canToggle(p)}
                onChange={(e) => void act({ type: 'part_done', partId: p.id, done: e.target.checked })}
              />
              <span>
                {p.title}
                {p.done ? ' (feita)' : ''}
              </span>
            </label>
            <p className={styles.muted}>
              {ownerText(p)}
              {p.done && p.doneBy ? ` · feita por ${p.doneBy === me ? 'você' : nameOf(p.doneBy)}` : ''}
            </p>
            {!closed && !p.done ? (
              <div className={styles.actions} role="group" aria-label={`Ações para a parte ${p.title}`}>
                {p.askedId === me ? (
                  <>
                    <Button variant="primary" disabled={busy} onClick={() => void act({ type: 'part_answer', partId: p.id, answer: 'accept' })}>
                      Aceitar ajudar
                    </Button>
                    <Button variant="ghost" disabled={busy} onClick={() => void act({ type: 'part_answer', partId: p.id, answer: 'decline' })}>
                      Não consigo
                    </Button>
                  </>
                ) : null}
                {!p.assigneeId && p.askedId !== me ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void act({ type: 'part_claim', partId: p.id })}>
                    Eu faço esta parte
                  </Button>
                ) : null}
                {partner && !p.askedId && (!p.assigneeId || p.assigneeId === me) ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void act({ type: 'part_ask', partId: p.id })}>
                    Pedir ajuda a {partner}
                  </Button>
                ) : null}
                {p.assigneeId === me ? (
                  <Button variant="ghost" disabled={busy} onClick={() => void act({ type: 'part_release', partId: p.id })}>
                    Liberar parte
                  </Button>
                ) : null}
                {!p.assigneeId || p.assigneeId === me ? (
                  <Button variant="ghost" disabled={busy} onClick={() => void act({ type: 'part_remove', partId: p.id })}>
                    Remover parte
                  </Button>
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {!closed && total < PARTS_MAX ? (
        <form className={styles.inlineForm} onSubmit={(e) => void add(e)} noValidate>
          <Field label="Nova parte">
            <input className="control" value={title} maxLength={PART_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Button type="submit" variant="secondary" icon={<Plus size={18} />} disabled={busy}>
            Adicionar parte
          </Button>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className={styles.alert}>
          {error}
        </p>
      ) : null}
    </section>
  );
}
