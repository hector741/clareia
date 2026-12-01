import { Bell, Plus } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useToday } from '../../app/TodayContext';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import {
  EXECUTION_LABELS,
  filterTasks,
  isClosed,
  partsProgress,
  type CreateMode,
  type HouseTask,
  type InboxItem,
  type TaskFilter,
} from '../../domain/house/tasks';
import type { HouseState } from '../../domain/house/types';
import { houseApi, houseErrorMessage } from './houseApi';
import { ROUTINES_HEADING_ID } from './HouseRoutines';
import { TaskActions } from './TaskActions';
import { dueLabel, inboxLabel, namesFrom, offerLabel, ownerLabel, type NameOf } from './taskLabels';
import styles from './house.module.css';

export function HouseTasks({ state, me }: { state: HouseState; me: string }) {
  const [tasks, setTasks] = useState<HouseTask[] | null>(null);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<TaskFilter>('all');
  const nameOf = useMemo(() => namesFrom(state.members), [state.members]);
  const partnerId = state.members.find((m) => !m.isYou)?.userId ?? null;

  const load = useCallback(async () => {
    try {
      const api = houseApi();
      const [list, notices] = await Promise.all([api.listTasks(), api.listInbox()]);
      setTasks(list);
      setInbox(notices);
      setError(null);
    } catch (e) {
      setError(houseErrorMessage(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load, state]);

  const replace = (next: HouseTask) => setTasks((list) => (list ?? []).map((t) => (t.id === next.id ? next : t)));
  const pending = (tasks ?? []).filter((t) => t.offer && (t.offer.toId === me || t.offer.fromId === me));
  const open = filterTasks(tasks ?? [], filter, me).filter((t) => !isClosed(t) && !pending.includes(t));
  const closed = (tasks ?? []).filter(isClosed);
  const filters: [TaskFilter, string][] = [
    ['all', 'Todas'],
    ['mine', 'Comigo'],
    ['partner', partnerId ? `Com ${nameOf(partnerId)}` : 'Com a outra pessoa'],
    ['free', 'Para dividir'],
  ];
  const rowProps = { me, partnerId, nameOf, onChanged: replace, onStale: () => void load() };

  return (
    <>
      <HouseInbox items={inbox} onRead={() => void houseApi().markInboxRead().then(load)} />

      <section className={styles.card} aria-labelledby="tarefas-da-casa">
        <h2 id="tarefas-da-casa" className={styles.heading}>
          Tarefas da casa
        </h2>
        <NewTaskForm partnerName={partnerId ? nameOf(partnerId) : null} onCreated={(t) => setTasks((list) => [t, ...(list ?? [])])} />

        {error ? (
          <div role="alert" className={styles.alert}>
            <p>{error}</p>
            <Button variant="secondary" onClick={() => void load()}>
              Tentar de novo
            </Button>
          </div>
        ) : null}
        {tasks === null && !error ? <p role="status" className={styles.muted}>Carregando tarefas da casa…</p> : null}

        {pending.length > 0 ? (
          <>
            <h3 className={styles.subheading}>A combinar</h3>
            <ul className={styles.list} aria-label="Tarefas a combinar">
              {pending.map((t) => (
                <TaskRow key={t.id} task={t} {...rowProps} />
              ))}
            </ul>
          </>
        ) : null}

        {tasks !== null ? (
          <>
            <div className={styles.filters} role="group" aria-label="Filtrar tarefas da casa">
              {filters.map(([id, label]) => (
                <Button key={id} variant={filter === id ? 'primary' : 'ghost'} aria-pressed={filter === id} onClick={() => setFilter(id)}>
                  {label}
                </Button>
              ))}
            </div>
            {open.length === 0 ? (
              <p className={styles.muted}>{tasks.length === 0 ? 'Ainda não há tarefas da casa. Adicione a primeira acima.' : 'Nenhuma tarefa aberta neste filtro.'}</p>
            ) : (
              <ul className={styles.list} aria-label="Tarefas da casa abertas">
                {open.map((t) => (
                  <TaskRow key={t.id} task={t} {...rowProps} />
                ))}
              </ul>
            )}
            {closed.length > 0 ? (
              <details className={styles.closed}>
                <summary>Concluídas e canceladas ({closed.length})</summary>
                <ul className={styles.list}>
                  {closed.map((t) => (
                    <TaskRow key={t.id} task={t} {...rowProps} />
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        ) : null}
      </section>
    </>
  );
}

interface RowProps {
  task: HouseTask;
  me: string;
  partnerId: string | null;
  nameOf: NameOf;
  onChanged: (task: HouseTask) => void;
  onStale: () => void;
}

export function TaskRow({ task, me, partnerId, nameOf, onChanged, onStale }: RowProps) {
  const today = useToday();
  const due = dueLabel(task.dueDate, today);
  const offer = offerLabel(task, me, nameOf, today);
  const progress = partsProgress(task);
  const myParts = task.parts.filter((p) => p.assigneeId === me && !p.done).map((p) => p.title);
  const askedOfMe = task.parts.filter((p) => p.askedId === me).map((p) => p.title);
  return (
    <li className={styles.taskRow}>
      <div>
        <p>
          <Link to={`/casa/tarefas/${task.id}`} className={styles.taskTitle}>
            {task.title}
          </Link>
        </p>
        <p className={styles.muted}>
          {ownerLabel(task, me, nameOf)} · {EXECUTION_LABELS[task.execution]}
          {due ? ` · ${due}` : ''}
          {progress.total > 0 ? ` · ${progress.done} de ${progress.total} partes` : ''}
        </p>
        {myParts.length > 0 ? <p className={styles.muted}>Com você: {myParts.join(', ')}</p> : null}
        {askedOfMe.length > 0 ? (
          <p className={styles.offer}>Pedido de ajuda para você: {askedOfMe.join(', ')}. Responda no detalhe da tarefa.</p>
        ) : null}
        {offer ? (
          <p className={styles.offer}>
            Esta tarefa ainda está para combinar. {offer}
          </p>
        ) : null}
      </div>
      <TaskActions task={task} me={me} partnerId={partnerId} nameOf={nameOf} onChanged={onChanged} onStale={onStale} />
    </li>
  );
}

function NewTaskForm({ partnerName, onCreated }: { partnerName: string | null; onCreated: (task: HouseTask) => void }) {
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<CreateMode>('free');
  const [dueDate, setDueDate] = useState('');
  const [parts, setParts] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const groupId = useId();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setDone(null);
    try {
      const task = await houseApi().createTask({
        title,
        notes: '',
        dueDate: dueDate || null,
        mode,
        parts: mode === 'together' ? parts.split('\n') : [],
      });
      onCreated(task);
      setTitle('');
      setDueDate('');
      setParts('');
      setDone(
        mode === 'propose'
          ? `Pedido enviado. “${task.title}” fica a combinar até ${partnerName} responder.`
          : mode === 'together'
            ? `“${task.title}” foi adicionada para fazerem juntos. Cada pessoa escolhe as partes que vai fazer.`
            : `“${task.title}” foi adicionada${mode === 'mine' ? ' com você' : ' para dividir'}.`,
      );
    } catch (e) {
      setError(`${houseErrorMessage(e)} Seu texto foi mantido para tentar novamente.`);
    } finally {
      setSaving(false);
    }
  };

  const options: [CreateMode, string][] = [
    ['free', 'Deixar para dividir'],
    ['mine', 'Eu faço'],
    ['propose', partnerName ? `Propor a ${partnerName}` : 'Propor à outra pessoa'],
    ['together', 'Fazemos juntos'],
  ];

  return (
    <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
      <Field label="Nova tarefa da casa" error={error ?? undefined}>
        <input className="control" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <fieldset className={styles.choices} aria-describedby={partnerName ? undefined : `${groupId}-hint`}>
        <legend>Quem faz</legend>
        {options.map(([id, label]) => (
          <label key={id} className={styles.choice}>
            <input
              type="radio"
              name={groupId}
              value={id}
              checked={mode === id}
              disabled={id === 'propose' && !partnerName}
              onChange={() => setMode(id)}
            />
            {label}
          </label>
        ))}
        {!partnerName ? (
          <p id={`${groupId}-hint`} className={styles.muted}>
            Propor fica disponível quando a outra pessoa entrar na casa.
          </p>
        ) : null}
      </fieldset>
      {mode === 'together' ? (
        <Field label="Partes (uma por linha)" hint="Ex.: lavar a louça, limpar o fogão, tirar o lixo. Dá para mudar depois.">
          <textarea className="control" rows={3} value={parts} onChange={(e) => setParts(e.target.value)} />
        </Field>
      ) : null}
      <Field label="Prazo (opcional)">
        <input className="control" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      </Field>
      <div>
        <Button type="submit" variant="primary" icon={<Plus size={18} />} disabled={saving} aria-busy={saving}>
          Adicionar tarefa
        </Button>
      </div>
      {done ? (
        <p role="status" className={styles.muted}>
          {done}
        </p>
      ) : null}
    </form>
  );
}

function HouseInbox({ items, onRead }: { items: InboxItem[]; onRead: () => void }) {
  const unread = items.filter((i) => !i.read);
  if (unread.length === 0) return null;
  return (
    <section className={styles.card} aria-labelledby="avisos-da-casa">
      <h2 id="avisos-da-casa" className={styles.heading}>
        <Bell size={20} aria-hidden="true" /> Avisos da casa ({unread.length})
      </h2>
      <ul className={styles.list}>
        {unread.map((item) => (
          <li key={item.id} className={styles.row}>
            {item.taskId ? (
              <Link to={`/casa/tarefas/${item.taskId}`}>{inboxLabel(item)}</Link>
            ) : (
              <a
                href={`#${ROUTINES_HEADING_ID}`}
                onClick={(e) => {
                  e.preventDefault();
                  const heading = document.getElementById(ROUTINES_HEADING_ID);
                  heading?.scrollIntoView({ block: 'start' });
                  heading?.focus();
                }}
              >
                {inboxLabel(item)}
              </a>
            )}
          </li>
        ))}
      </ul>
      <div>
        <Button variant="secondary" onClick={onRead}>
          Marcar avisos como lidos
        </Button>
      </div>
    </section>
  );
}
