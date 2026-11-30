import type { TaskInput } from './schemas';
import type { Task } from './types';

export function emptyTaskInput(overrides: Partial<TaskInput> = {}): TaskInput {
  return {
    title: '',
    description: '',
    listId: null,
    priority: 'normal',
    plannedDate: null,
    dueDate: null,
    subtasks: [],
    ...overrides,
  };
}

export function taskToInput(task: Task): TaskInput {
  return {
    title: task.title,
    description: task.description,
    listId: task.listId,
    priority: task.priority,
    plannedDate: task.plannedDate,
    dueDate: task.dueDate,
    subtasks: [...task.subtasks]
      .sort((a, b) => a.position - b.position)
      .map((s) => ({ id: s.id, title: s.title, completed: s.completed })),
  };
}

export function openSubtaskCount(task: Task): number {
  return task.subtasks.filter((s) => !s.completed).length;
}

/** Primeira etapa aberta, na ordem da tarefa. Usada pelo painel do temporizador e pelo Modo Agora (C2). */
export function nextOpenSubtask(task: Task): Task['subtasks'][number] | null {
  return [...task.subtasks].sort((a, b) => a.position - b.position).find((s) => !s.completed) ?? null;
}

/**
 * Entrada da tarefa com a etapa marcada como concluída, sem abrir o editor.
 * Devolve null se a etapa não existir ou já estiver concluída.
 */
export function withSubtaskDone(task: Task, subtaskId: string): TaskInput | null {
  const target = task.subtasks.find((s) => s.id === subtaskId);
  if (!target || target.completed) return null;
  const input = taskToInput(task);
  return {
    ...input,
    subtasks: input.subtasks.map((s) => (s.id === subtaskId ? { ...s, completed: true } : s)),
  };
}
