import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useCurrentUser } from '../../app/AuthContext';
import { useToday } from '../../app/TodayContext';
import { usePageTitle } from '../../app/usePageTitle';
import { routes } from '../../app/routes';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { PageHeader } from '../../components/ui/PageHeader';
import { HouseFailure } from '../../domain/house/rules';
import { EXECUTION_LABELS, TASK_NOTES_MAX, type HouseTask, type HouseTaskDetail } from '../../domain/house/tasks';
import type { HouseState } from '../../domain/house/types';
import pageStyles from '../../app/pages/page.module.css';
import { houseApi, houseErrorMessage } from './houseApi';
import { TaskActions } from './TaskActions';
import { TaskParts } from './TaskParts';
import { dueLabel, formatInstant, historyLabel, namesFrom, offerLabel, ownerLabel } from './taskLabels';
import styles from './house.module.css';

export function HouseTaskPage() {
  const { id = '' } = useParams();
  const me = useCurrentUser().id;
  const today = useToday();
  const [state, setState] = useState<HouseState | null>(null);
  const [detail, setDetail] = useState<HouseTaskDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  usePageTitle(detail?.task.title ?? 'Tarefa da casa');

  const load = useCallback(async () => {
    try {
      const api = houseApi();
      const [s, d] = await Promise.all([api.getState(), api.getTask(id)]);
      setState(s);
      setDetail(d);
      setError(null);
    } catch (e) {
      setError(houseErrorMessage(e));
    }
  }, [id]);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const nameOf = useMemo(() => namesFrom(state?.members ?? []), [state]);
  const partnerId = state?.members.find((m) => !m.isYou)?.userId ?? null;
  const task = detail?.task;

  return (
    <div className={pageStyles.page}>
      <p>
        <Link to={routes.house} className={styles.back}>
          <ArrowLeft size={18} aria-hidden="true" /> Nossa casa
        </Link>
      </p>
      {error ? (
        <div role="alert" className={styles.alert}>
          <p>{error}</p>
          <Button variant="secondary" onClick={() => void load()}>
            Tentar de novo
          </Button>
        </div>
      ) : null}
      {!detail && !error ? <p role="status" className={styles.muted}>Carregando tarefa…</p> : null}

      {task && state ? (
        <>
          <PageHeader title={task.title} subtitle="Tarefa de Nossa casa" />
          <section className={styles.card} aria-labelledby="situacao">
            <h2 id="situacao" className={styles.heading}>
              Situação
            </h2>
            <dl className={styles.facts}>
              <dt>Responsável</dt>
              <dd>{ownerLabel(task, me, nameOf)}</dd>
              <dt>Andamento</dt>
              <dd>{EXECUTION_LABELS[task.execution]}</dd>
              <dt>Prazo</dt>
              <dd>{dueLabel(task.dueDate, today)?.replace(/^Prazo: /, '') ?? 'Sem prazo'}</dd>
              <dt>Última atualização</dt>
              <dd>
                {nameOf(task.updatedBy)}, {formatInstant(task.updatedAt)}
              </dd>
            </dl>
            {task.offer ? (
              <p className={styles.offer}>
                Esta tarefa ainda está para combinar. {offerLabel(task, me, nameOf, today)}
              </p>
            ) : null}
            <TaskActions
              task={task}
              me={me}
              partnerId={partnerId}
              nameOf={nameOf}
              onChanged={(next) => setDetail((d) => (d ? { ...d, task: next } : d))}
              onStale={() => void load()}
            />
            <p className={styles.muted}>
              “Em andamento” é o que a pessoa marcou; não indica que ela esteja fazendo a tarefa agora.
            </p>
          </section>

          <TaskParts
            task={task}
            me={me}
            partnerId={partnerId}
            nameOf={nameOf}
            onChanged={(next) => setDetail((d) => (d ? { ...d, task: next } : d))}
            onStale={() => void load()}
          />
          <EditTask key={task.id} task={task} onSaved={() => void load()} onStale={() => void load()} />
          <Comments detail={detail!} onAdded={() => void load()} />

          <details className={styles.card}>
            <summary className={styles.heading}>Histórico</summary>
            <ol className={styles.list}>
              {detail!.history.map((h, i) => (
                <li key={i} className={styles.row}>
                  <p>
                    {h.actorName} {historyLabel(h.kind)}
                  </p>
                  <p className={styles.muted}>{formatInstant(h.at)}</p>
                </li>
              ))}
            </ol>
          </details>
        </>
      ) : null}
    </div>
  );
}

function EditTask({ task, onSaved, onStale }: { task: HouseTask; onSaved: () => void; onStale: () => void }) {
  const [title, setTitle] = useState(task.title);
  const [dueDate, setDueDate] = useState(task.dueDate ?? '');
  const [notes, setNotes] = useState(task.notes);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const material = title.trim() !== task.title || (dueDate || null) !== task.dueDate;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await houseApi().actOnTask(task.id, task.version, { type: 'edit', title, notes, dueDate: dueDate || null });
      setSaved(true);
      onSaved();
    } catch (e) {
      const changed = e instanceof HouseFailure && e.code === 'task_conflict';
      setError(
        changed
          ? 'A tarefa mudou enquanto você editava; a versão atual aparece no topo da página. Seu texto foi mantido para tentar novamente.'
          : `${houseErrorMessage(e)} Seu texto foi mantido para tentar novamente.`,
      );
      if (changed) onStale();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={styles.card} aria-labelledby="editar-tarefa">
      <h2 id="editar-tarefa" className={styles.heading}>
        Detalhes
      </h2>
      <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
        <Field label="Título">
          <input className="control" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Prazo (opcional)">
          <input className="control" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
        <Field label="Pista para a casa" hint="Visível para as duas pessoas. Ex.: onde fica o material, o que falta.">
          <textarea className="control" rows={3} maxLength={TASK_NOTES_MAX} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {material && task.offer ? (
          <p className={styles.muted}>Mudar o título ou o prazo cancela o pedido pendente; a outra pessoa será avisada.</p>
        ) : null}
        {error ? (
          <p role="alert" className={styles.alert}>
            {error}
          </p>
        ) : null}
        {saved ? <p role="status" className={styles.muted}>Alterações salvas.</p> : null}
        <div>
          <Button type="submit" variant="secondary" disabled={busy} aria-busy={busy}>
            Salvar detalhes
          </Button>
        </div>
      </form>
    </section>
  );
}

function Comments({ detail, onAdded }: { detail: HouseTaskDetail; onAdded: () => void }) {
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await houseApi().addComment(detail.task.id, body);
      setBody('');
      onAdded();
    } catch (e) {
      setError(`${houseErrorMessage(e)} Seu texto foi mantido para tentar novamente.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={styles.card} aria-labelledby="comentarios">
      <h2 id="comentarios" className={styles.heading}>
        Comentários
      </h2>
      {detail.comments.length === 0 ? <p className={styles.muted}>Nenhum comentário ainda.</p> : null}
      <ul className={styles.list}>
        {detail.comments.map((c) => (
          <li key={c.id} className={styles.row}>
            <p>
              <strong>{c.authorName}:</strong> {c.body}
            </p>
            <p className={styles.muted}>{formatInstant(c.createdAt)}</p>
          </li>
        ))}
      </ul>
      <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
        <Field label="Comentário" error={error ?? undefined}>
          <textarea className="control" rows={2} maxLength={500} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <div>
          <Button type="submit" variant="secondary" disabled={busy} aria-busy={busy}>
            Comentar
          </Button>
        </div>
      </form>
    </section>
  );
}
