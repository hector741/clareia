import { Plus, Repeat } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useConfirm } from '../../app/ConfirmContext';
import { useFeedback } from '../../app/feedback';
import { useToday } from '../../app/TodayContext';
import type { RoutineBoard } from '../../backend/types';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { addDays, formatShortDate } from '../../domain/dates';
import { HouseFailure } from '../../domain/house/rules';
import {
  cadenceLabel,
  occurrencesBetween,
  OVERDUE_WINDOW_DAYS,
  type Cadence,
  type HouseRoutine,
  type NewRoutine,
  type Occurrence,
  type OccurrenceAction,
  type OccurrenceRecord,
} from '../../domain/house/routines';
import type { HouseState } from '../../domain/house/types';
import type { DateString } from '../../domain/types';
import { houseApi, houseErrorMessage } from './houseApi';
import { namesFrom, type NameOf } from './taskLabels';
import styles from './house.module.css';

const STALE = new Set(['task_conflict', 'task_taken', 'offer_stale', 'routine_not_found', 'routine_ended']);
const UPCOMING = 2;
const AHEAD_DAYS = 21;

export const ROUTINES_HEADING_ID = 'rotinas-da-casa';

export function HouseRoutines({ state, me }: { state: HouseState; me: string }) {
  const localToday = useToday();
  const [board, setBoard] = useState<RoutineBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nameOf = useMemo(() => namesFrom(state.members), [state.members]);
  const partnerId = state.members.find((m) => !m.isYou)?.userId ?? null;

  const load = useCallback(async () => {
    try {
      setBoard(await houseApi().listRoutines(addDays(localToday, -OVERDUE_WINDOW_DAYS), addDays(localToday, AHEAD_DAYS)));
      setError(null);
    } catch (e) {
      setError(houseErrorMessage(e));
    }
  }, [localToday]);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load, state]);

  const setRoutine = (next: HouseRoutine) =>
    setBoard((b) => b && { ...b, routines: b.routines.some((r) => r.id === next.id) ? b.routines.map((r) => (r.id === next.id ? next : r)) : [...b.routines, next] });
  const setRecord = (next: OccurrenceRecord) =>
    setBoard(
      (b) =>
        b && { ...b, records: [...b.records.filter((r) => !(r.routineId === next.routineId && r.date === next.date)), next] },
    );

  const active = board?.routines.filter((r) => r.active) ?? [];
  const ended = board?.routines.filter((r) => !r.active) ?? [];
  const cardProps = { me, partnerId, nameOf, board, onRoutine: setRoutine, onRecord: setRecord, onStale: () => void load() };

  return (
    <section className={styles.card} aria-labelledby={ROUTINES_HEADING_ID}>
      <h2 id={ROUTINES_HEADING_ID} className={styles.heading} tabIndex={-1}>
        <Repeat size={20} aria-hidden="true" /> Rotinas da casa
      </h2>
      <p className={styles.muted}>
        Combinados que se repetem, como tirar o lixo. Quem fica com a vez é acordado uma vez só; cobrir ou pular um dia não muda a
        próxima vez.
      </p>

      <details className={styles.closed}>
        <summary>Nova rotina</summary>
        <RoutineForm
          me={me}
          partnerId={partnerId}
          nameOf={nameOf}
          submitLabel="Adicionar rotina"
          onSubmit={async (input) => {
            const routine = await houseApi().createRoutine(input);
            setRoutine(routine);
            return routine.agreement === 'pending'
              ? `Acordo enviado. “${routine.title}” começa quando ${nameOf(partnerId)} aceitar.`
              : `“${routine.title}” foi adicionada.`;
          }}
        />
      </details>

      {error ? (
        <div role="alert" className={styles.alert}>
          <p>{error}</p>
          <Button variant="secondary" onClick={() => void load()}>
            Tentar de novo
          </Button>
        </div>
      ) : null}
      {board === null && !error ? <p role="status" className={styles.muted}>Carregando rotinas…</p> : null}

      {board !== null ? (
        active.length === 0 ? (
          <p className={styles.muted}>Ainda não há rotinas. Crie a primeira em “Nova rotina”.</p>
        ) : (
          <ul className={styles.list} aria-label="Rotinas ativas">
            {active.map((r) => (
              <RoutineCard key={r.id} routine={r} {...cardProps} />
            ))}
          </ul>
        )
      ) : null}

      {ended.length > 0 ? (
        <details className={styles.closed}>
          <summary>Rotinas encerradas ({ended.length})</summary>
          <ul className={styles.list}>
            {ended.map((r) => (
              <li key={r.id} className={styles.row}>
                <p>
                  {r.title} · {cadenceLabel(r.cadence)}
                </p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function modeLabel(routine: HouseRoutine, me: string, nameOf: NameOf): string {
  const who = (id: string | null) => (id === me ? 'você' : nameOf(id));
  if (routine.mode === 'fixed') return `Sempre ${who(routine.fixedId)}`;
  if (routine.mode === 'rotation') return `Revezamento, começando com ${who(routine.rotation[0] ?? null)}`;
  return 'Quem puder';
}

interface CardProps {
  routine: HouseRoutine;
  me: string;
  partnerId: string | null;
  nameOf: NameOf;
  board: RoutineBoard | null;
  onRoutine: (routine: HouseRoutine) => void;
  onRecord: (record: OccurrenceRecord) => void;
  onStale: () => void;
}

function RoutineCard({ routine, me, partnerId, nameOf, board, onRoutine, onRecord, onStale }: CardProps) {
  const confirm = useConfirm();
  const feedback = useFeedback();
  const [busy, setBusy] = useState(false);
  const today = board?.today ?? '';
  const visible = useMemo(() => {
    if (!board || routine.agreement !== 'agreed') return [];
    const all = occurrencesBetween(routine, board.records, addDays(today, -OVERDUE_WINDOW_DAYS), addDays(today, AHEAD_DAYS));
    const past = all.filter((o) => o.date < today && o.status === 'open');
    const now = all.filter((o) => o.date === today);
    const next = all.filter((o) => o.date > today).slice(0, UPCOMING);
    return [...past, ...now, ...next];
  }, [board, routine, today]);

  const run = async (work: () => Promise<HouseRoutine>, success?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      onRoutine(await work());
      if (success) feedback.success(success);
    } catch (e) {
      feedback.error(houseErrorMessage(e));
      if (e instanceof HouseFailure && STALE.has(e.code)) onStale();
    } finally {
      setBusy(false);
    }
  };

  const end = async () => {
    const ok = await confirm({
      title: 'Encerrar a rotina?',
      description: `“${routine.title}” deixa de ter próximas vezes. O que já foi feito continua no histórico.`,
      confirmLabel: 'Encerrar rotina',
      cancelLabel: 'Manter rotina',
      tone: 'danger',
    });
    if (ok) await run(() => houseApi().endRoutine(routine.id, routine.version), 'Rotina encerrada.');
  };

  const proposer = routine.proposedBy === me ? 'Você' : nameOf(routine.proposedBy);

  return (
    <li className={styles.taskRow}>
      <div>
        <p className={styles.taskTitle}>{routine.title}</p>
        <p className={styles.muted}>
          {cadenceLabel(routine.cadence)} · {modeLabel(routine, me, nameOf)}
        </p>
        {routine.notes ? <p className={styles.muted}>{routine.notes}</p> : null}
      </div>

      {routine.agreement === 'pending' && routine.awaitingId === me ? (
        <div className={styles.offer}>
          <p>{proposer} propôs este acordo. Ele vale para todas as vezes até alguém mudar.</p>
          <div className={styles.actions}>
            <Button variant="primary" disabled={busy} onClick={() => void run(() => houseApi().respondRoutine(routine.id, routine.version, 'accept'), 'Acordo aceito.')}>
              Aceitar acordo
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => void run(() => houseApi().respondRoutine(routine.id, routine.version, 'decline'))}>
              Recusar acordo
            </Button>
          </div>
        </div>
      ) : null}
      {routine.agreement === 'pending' && routine.awaitingId !== me ? (
        <p className={styles.offer}>Aguardando {nameOf(routine.awaitingId)} aceitar o acordo. Até lá, não há vezes marcadas.</p>
      ) : null}
      {routine.agreement === 'declined' ? (
        <p className={styles.offer}>
          {routine.proposedBy === me ? `${nameOf(partnerId)} não aceitou este acordo.` : 'Você não aceitou este acordo.'} Mude o acordo ou
          encerre a rotina.
        </p>
      ) : null}

      {visible.length > 0 ? (
        <ul className={styles.list} aria-label={`Próximas vezes de ${routine.title}`}>
          {visible.map((o) => (
            <li key={o.date} className={styles.row}>
              <p>{occurrenceLabel(o, me, nameOf, today)}</p>
              <OccurrenceActions routine={routine} occurrence={o} me={me} today={today} onRecord={onRecord} onStale={onStale} />
            </li>
          ))}
        </ul>
      ) : null}

      <details className={styles.closed}>
        <summary>Mudar acordo</summary>
        <RoutineForm
          me={me}
          partnerId={partnerId}
          nameOf={nameOf}
          initial={routine}
          submitLabel="Salvar acordo"
          onSubmit={async (input) => {
            const next = await houseApi()
              .changeRoutine(routine.id, routine.version, input)
              .catch((e: unknown) => {
                if (e instanceof HouseFailure && STALE.has(e.code)) onStale();
                throw e;
              });
            onRoutine(next);
            return next.agreement === 'pending' ? `Novo acordo enviado para ${nameOf(partnerId)} aceitar.` : 'Acordo salvo.';
          }}
        />
        <div>
          <Button variant="danger" disabled={busy} onClick={() => void end()}>
            Encerrar rotina
          </Button>
        </div>
      </details>
    </li>
  );
}

export function occurrenceLabel(o: Occurrence, me: string, nameOf: NameOf, today: DateString): string {
  const when = o.date === today ? 'Hoje' : formatShortDate(o.date, today);
  const who = (id: string | null) => (id === me ? 'você' : nameOf(id));
  const turn =
    o.coveredBy !== null
      ? `${o.coveredBy === me ? 'você cobre' : `${nameOf(o.coveredBy)} cobre`} esta vez`
      : o.doerId === null
        ? 'quem puder'
        : o.doerId === me
          ? 'sua vez'
          : `vez de ${nameOf(o.doerId)}`;
  const status = o.status === 'done' ? ` · feita por ${who(o.doneBy)}` : o.status === 'skipped' ? ' · pulada' : o.date < today ? ' · ficou para trás' : '';
  return `${when}: ${turn}${status}`;
}

interface OccurrenceProps {
  routine: HouseRoutine;
  occurrence: Occurrence;
  me: string;
  today: DateString;
  onRecord: (record: OccurrenceRecord) => void;
  onStale: () => void;
}

export function OccurrenceActions({ routine, occurrence: o, me, today, onRecord, onStale }: OccurrenceProps) {
  const feedback = useFeedback();
  const [busy, setBusy] = useState(false);
  const mine = o.doerId === me || o.doerId === null;

  const act = async (action: OccurrenceAction) => {
    if (busy) return;
    setBusy(true);
    try {
      onRecord(await houseApi().actOnOccurrence(routine.id, o.date, o.version, action));
      if (action === 'done') feedback.success(`“${routine.title}” marcada como feita.`);
    } catch (e) {
      feedback.error(houseErrorMessage(e));
      if (e instanceof HouseFailure && STALE.has(e.code)) onStale();
    } finally {
      setBusy(false);
    }
  };

  const buttons: [OccurrenceAction, string, 'primary' | 'secondary' | 'ghost'][] = [];
  if (o.status === 'done') {
    if (o.doneBy === me) buttons.push(['undo', 'Desfazer', 'ghost']);
  } else if (o.status === 'skipped') {
    buttons.push(['unskip', 'Voltar a valer', 'ghost']);
  } else if (mine) {
    if (o.date <= today) buttons.push(['done', 'Feito', 'primary']);
    if (o.coveredBy === me) buttons.push(['uncover', 'Devolver a vez', 'ghost']);
    else buttons.push(['skip', 'Pular esta vez', 'ghost']);
  } else if (o.coveredBy === null) {
    buttons.push(['cover', 'Eu cubro esta vez', 'secondary']);
  }
  if (buttons.length === 0) return null;

  return (
    <div className={styles.actions}>
      {buttons.map(([action, label, variant]) => (
        <Button key={action} variant={variant} disabled={busy} aria-busy={busy} onClick={() => void act(action)}>
          {label}
        </Button>
      ))}
    </div>
  );
}

type Who = 'free' | 'me' | 'partner' | 'rotation';
type CadenceKind = Cadence['kind'];
const WEEKDAYS = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];

interface FormProps {
  me: string;
  partnerId: string | null;
  nameOf: NameOf;
  initial?: HouseRoutine;
  submitLabel: string;
  /** Devolve a mensagem de sucesso; erros mantêm o que foi digitado. */
  onSubmit: (input: NewRoutine) => Promise<string>;
}

function RoutineForm({ me, partnerId, nameOf, initial, submitLabel, onSubmit }: FormProps) {
  const today = useToday();
  const groupId = useId();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [kind, setKind] = useState<CadenceKind>(initial?.cadence.kind ?? 'weekly');
  const [weekdays, setWeekdays] = useState<number[]>(initial?.cadence.kind === 'weekly' ? initial.cadence.weekdays : []);
  const [days, setDays] = useState(initial?.cadence.kind === 'interval' ? String(initial.cadence.days) : '2');
  const [startDate, setStartDate] = useState<string>(initial?.startDate ?? today);
  const [who, setWho] = useState<Who>(() => {
    if (!initial || initial.mode === 'free') return 'free';
    if (initial.mode === 'rotation') return 'rotation';
    return initial.fixedId === me ? 'me' : 'partner';
  });
  const [first, setFirst] = useState<string>(initial?.rotation[0] ?? me);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const partnerName = partnerId ? nameOf(partnerId) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setDone(null);
    const cadence: Cadence =
      kind === 'daily' ? { kind } : kind === 'weekly' ? { kind, weekdays: [...weekdays].sort() } : { kind, days: Number(days) };
    try {
      const message = await onSubmit({
        title,
        notes: initial?.notes ?? '',
        cadence,
        startDate,
        mode: who === 'free' ? 'free' : who === 'rotation' ? 'rotation' : 'fixed',
        fixedId: who === 'me' ? me : who === 'partner' ? partnerId : null,
        firstId: who === 'rotation' ? first : null,
      });
      if (!initial) {
        setTitle('');
        setWeekdays([]);
      }
      setDone(message);
    } catch (e) {
      setError(`${houseErrorMessage(e)} Seu texto foi mantido para tentar novamente.`);
    } finally {
      setSaving(false);
    }
  };

  const whoOptions: [Who, string, boolean][] = [
    ['free', 'Quem puder', true],
    ['me', 'Sempre eu', true],
    ['partner', partnerName ? `Sempre ${partnerName}` : 'Sempre a outra pessoa', Boolean(partnerName)],
    ['rotation', 'Revezamos', Boolean(partnerName)],
  ];

  return (
    <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
      <Field label={initial ? 'Nome da rotina' : 'Nova rotina da casa'}>
        <input className="control" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <fieldset className={styles.choices}>
        <legend>Frequência</legend>
        {(
          [
            ['daily', 'Todo dia'],
            ['weekly', 'Em dias da semana'],
            ['interval', 'A cada alguns dias'],
          ] as [CadenceKind, string][]
        ).map(([id, label]) => (
          <label key={id} className={styles.choice}>
            <input type="radio" name={`${groupId}-kind`} checked={kind === id} onChange={() => setKind(id)} />
            {label}
          </label>
        ))}
      </fieldset>
      {kind === 'weekly' ? (
        <fieldset className={styles.choices}>
          <legend>Dias da semana</legend>
          <div className={styles.filters}>
            {WEEKDAYS.map((label, i) => (
              <label key={label} className={styles.choice}>
                <input
                  type="checkbox"
                  checked={weekdays.includes(i + 1)}
                  onChange={(e) => setWeekdays((list) => (e.target.checked ? [...list, i + 1] : list.filter((d) => d !== i + 1)))}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {kind === 'interval' ? (
        <Field label="A cada quantos dias" hint="De 2 a 60 dias.">
          <input className="control" type="number" min={2} max={60} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
      ) : null}
      <Field label="Começa em">
        <input className="control" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
      </Field>
      <fieldset className={styles.choices}>
        <legend>Quem faz</legend>
        {whoOptions.map(([id, label, enabled]) => (
          <label key={id} className={styles.choice}>
            <input type="radio" name={`${groupId}-who`} checked={who === id} disabled={!enabled} onChange={() => setWho(id)} />
            {label}
          </label>
        ))}
        {!partnerName ? <p className={styles.muted}>Revezar ou passar para a outra pessoa fica disponível quando ela entrar na casa.</p> : null}
      </fieldset>
      {who === 'rotation' && partnerId ? (
        <fieldset className={styles.choices}>
          <legend>Quem começa</legend>
          {[me, partnerId].map((id) => (
            <label key={id} className={styles.choice}>
              <input type="radio" name={`${groupId}-first`} checked={first === id} onChange={() => setFirst(id)} />
              {id === me ? 'Eu' : nameOf(id)}
            </label>
          ))}
        </fieldset>
      ) : null}
      {who === 'partner' || who === 'rotation' ? (
        <p className={styles.muted}>{partnerName} precisa aceitar o acordo uma vez antes de valer.</p>
      ) : null}
      {error ? (
        <p role="alert" className={styles.alert}>
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" variant="primary" icon={initial ? undefined : <Plus size={18} />} disabled={saving} aria-busy={saving}>
          {submitLabel}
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
