import { Plus, SlidersHorizontal } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useEditor } from '../../app/EditorContext';
import { useFeedback } from '../../app/feedback';
import { Button } from '../../components/ui/Button';
import { repo, toAppError } from '../../db';
import { addDays, formatLongDate, isValidDateString, todayLocal } from '../../domain/dates';
import type { DateString } from '../../domain/types';
import { quickTitleSchema } from '../../domain/schemas';
import { emptyTaskInput } from '../../domain/taskInput';
import styles from './QuickAddTask.module.css';

export interface QuickAddTarget {
  listId: string | null;
  /** Em Hoje, Fazer em recebe a data local atual. */
  planToday: boolean;
  /** Nome do destino para a mensagem de sucesso. */
  label: string;
}

/** Destinos oferecidos na captura de Próximas (C3). */
type Destination = 'tomorrow' | 'pick' | 'inbox';

interface QuickAddTaskProps {
  target: QuickAddTarget;
  autoFocus?: boolean;
  /** Mostra o destino antes de salvar: Amanhã, Escolher dia ou Guardar na Entrada. */
  showDestinations?: boolean;
}

export function QuickAddTask({ target, autoFocus = false, showDestinations = false }: QuickAddTaskProps) {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const destinationGroupName = `${inputId}-destino`;
  const inputRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [destination, setDestination] = useState<Destination>('tomorrow');
  const [pickedDate, setPickedDate] = useState<DateString | ''>('');
  const feedback = useFeedback();
  const { openNewTask } = useEditor();

  const today = todayLocal();
  const tomorrow = addDays(today, 1);

  /** Data planejada conforme o destino escolhido; null significa Entrada. */
  const destinationDate = (): DateString | null => {
    if (!showDestinations) return target.planToday ? todayLocal() : null;
    if (destination === 'tomorrow') return tomorrow;
    if (destination === 'pick') return isValidDateString(pickedDate) ? pickedDate : null;
    return null;
  };

  const destinationText = (): string => {
    if (destination === 'tomorrow') return `Amanhã, ${formatLongDate(tomorrow)}`;
    if (destination === 'pick') return isValidDateString(pickedDate) ? formatLongDate(pickedDate) : 'dia escolhido';
    return 'Entrada';
  };

  const defaults = () => ({
    listId: target.listId,
    plannedDate: destinationDate(),
  });

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (savingRef.current) return;
    const parsed = quickTitleSchema.safeParse(title);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Escreva um título para a tarefa.');
      inputRef.current?.focus();
      return;
    }
    if (showDestinations && destination === 'pick' && !isValidDateString(pickedDate)) {
      setError('Escolha o dia em que a tarefa deve aparecer.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await repo.createTask(emptyTaskInput({ title: parsed.data, ...defaults() }));
      setTitle('');
      feedback.success(
        showDestinations ? `Tarefa guardada: ${destinationText()}.` : `Tarefa adicionada a ${target.label}.`,
      );
    } catch (e) {
      setError(`${toAppError(e).message} O texto foi mantido: toque em Adicionar para tentar de novo.`);
    } finally {
      savingRef.current = false;
      setSaving(false);
      inputRef.current?.focus();
    }
  };

  const moreDetails = () => {
    openNewTask({ defaults: defaults(), title, origin: inputRef.current });
    setTitle('');
    setError(null);
  };

  return (
    <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
      <label htmlFor={inputId} className="sr-only">
        Nova tarefa
      </label>
      <div className={styles.row}>
        <input
          id={inputId}
          ref={inputRef}
          type="text"
          className={`control ${styles.input}`}
          value={title}
          placeholder="O que você precisa fazer?"
          autoComplete="off"
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => {
            setTitle(e.target.value);
            if (error) setError(null);
          }}
        />
        <Button variant="primary" type="submit" icon={<Plus size={18} />} disabled={saving} aria-busy={saving}>
          Adicionar
        </Button>
        <Button variant="ghost" icon={<SlidersHorizontal size={18} />} onClick={moreDetails}>
          Mais detalhes
        </Button>
      </div>
      {showDestinations ? (
        <fieldset className={styles.destinations}>
          <legend className={styles.destinationsLegend}>Onde guardar</legend>
          <div className={styles.destinationOptions}>
            <label className={styles.destinationOption}>
              <input
                type="radio"
                name={destinationGroupName}
                value="tomorrow"
                checked={destination === 'tomorrow'}
                onChange={() => setDestination('tomorrow')}
              />
              Amanhã
            </label>
            <label className={styles.destinationOption}>
              <input
                type="radio"
                name={destinationGroupName}
                value="pick"
                checked={destination === 'pick'}
                onChange={() => setDestination('pick')}
              />
              Escolher dia
            </label>
            <label className={styles.destinationOption}>
              <input
                type="radio"
                name={destinationGroupName}
                value="inbox"
                checked={destination === 'inbox'}
                onChange={() => setDestination('inbox')}
              />
              Guardar na Entrada
            </label>
          </div>
          {destination === 'pick' ? (
            <label className={styles.pickDate}>
              <span>Dia da tarefa</span>
              <input
                type="date"
                className="control"
                min={tomorrow}
                value={pickedDate}
                onChange={(e) => {
                  setPickedDate(isValidDateString(e.target.value) ? e.target.value : '');
                  if (error) setError(null);
                }}
              />
            </label>
          ) : null}
          <p className={styles.destinationHint} aria-live="polite">
            Vai para: {destinationText()}
          </p>
        </fieldset>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
    </form>
  );
}
