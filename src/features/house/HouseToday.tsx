import { Home } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useCurrentUser } from '../../app/AuthContext';
import { useToday } from '../../app/TodayContext';
import type { RoutineBoard } from '../../backend/types';
import { addDays } from '../../domain/dates';
import { HouseFailure } from '../../domain/house/rules';
import { OVERDUE_WINDOW_DAYS, occurrencesForToday, type OccurrenceRecord } from '../../domain/house/routines';
import { houseTasksForToday, type HouseTask } from '../../domain/house/tasks';
import type { HouseState } from '../../domain/house/types';
import { houseApi } from './houseApi';
import { OccurrenceActions, occurrenceLabel } from './HouseRoutines';
import { TaskRow } from './HouseTasks';
import { namesFrom } from './taskLabels';
import styles from './house.module.css';

/**
 * Tarefas e vezes de rotina da casa que estão com a pessoa, mostradas em Hoje por referência: é o
 * mesmo item de Nossa casa, sem cópia pessoal. Não ocupa vaga de destaque. Carrega à parte e não
 * bloqueia Hoje.
 */
export function HouseToday() {
  const me = useCurrentUser().id;
  const today = useToday();
  const [state, setState] = useState<HouseState | null>(null);
  const [tasks, setTasks] = useState<HouseTask[]>([]);
  const [board, setBoard] = useState<RoutineBoard | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const api = houseApi();
      const s = await api.getState();
      setState(s);
      if (s.house) {
        const [list, routines] = await Promise.all([api.listTasks(), api.listRoutines(addDays(today, -OVERDUE_WINDOW_DAYS - 1), addDays(today, 1))]);
        setTasks(list);
        setBoard(routines);
      } else {
        setTasks([]);
        setBoard(null);
      }
      setFailed(false);
    } catch (e) {
      if (!(e instanceof HouseFailure && e.code === 'no_house')) setFailed(true);
    }
  }, [today]);

  useEffect(() => {
    void load();
  }, [load]);

  const nameOf = useMemo(() => namesFrom(state?.members ?? []), [state]);
  const mine = houseTasksForToday(tasks, me, today);
  const houseToday = board?.today ?? today;
  const turns = board ? occurrencesForToday(board.routines, board.records, me, houseToday) : [];
  const setRecord = (next: OccurrenceRecord) =>
    setBoard((b) => b && { ...b, records: [...b.records.filter((r) => !(r.routineId === next.routineId && r.date === next.date)), next] });

  if (failed) {
    return <p className={styles.muted}>Não foi possível carregar as tarefas de Nossa casa agora.</p>;
  }
  if (!state?.house || (mine.length === 0 && turns.length === 0)) return null;

  return (
    <section className={styles.card} aria-labelledby="hoje-nossa-casa">
      <h2 id="hoje-nossa-casa" className={styles.heading}>
        <Home size={20} aria-hidden="true" /> Nossa casa · com você
      </h2>
      <ul className={styles.list}>
        {mine.map((t) => (
          <TaskRow
            key={t.id}
            task={t}
            me={me}
            partnerId={state.members.find((m) => !m.isYou)?.userId ?? null}
            nameOf={nameOf}
            onChanged={(next) => setTasks((list) => list.map((x) => (x.id === next.id ? next : x)))}
            onStale={() => void load()}
          />
        ))}
        {turns.map((o) => {
          const routine = board?.routines.find((r) => r.id === o.routineId);
          if (!routine) return null;
          return (
            <li key={`${o.routineId}:${o.date}`} className={styles.taskRow}>
              <p className={styles.taskTitle}>{routine.title}</p>
              <p className={styles.muted}>Rotina · {occurrenceLabel(o, me, nameOf, houseToday)}</p>
              <OccurrenceActions routine={routine} occurrence={o} me={me} today={houseToday} onRecord={setRecord} onStale={() => void load()} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
