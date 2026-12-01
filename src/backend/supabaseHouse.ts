import type { SupabaseClient } from '@supabase/supabase-js';
import { houseFailureFromMessage } from '../domain/house/rules';
import type { HouseTask, HouseTaskDetail, InboxItem } from '../domain/house/tasks';
import type { HouseState, InvitePreview, IssuedInvite, ReceivedInvite } from '../domain/house/types';
import type { HouseRoutine, OccurrenceRecord } from '../domain/house/routines';
import type { HouseApi, RoutineBoard } from './types';

/**
 * Nossa casa no Supabase. As tabelas da casa não têm grants para o cliente:
 * tudo passa pelas funções `house_*` (security definer), que usam auth.uid() e o
 * e-mail verificado de auth.users. O JSON devolvido já vem no formato dos tipos do domínio.
 */
export function createSupabaseHouse(client: SupabaseClient): HouseApi {
  async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await client.rpc(fn, args);
    if (error) throw houseFailureFromMessage(error.message ?? '') ?? error;
    return data as T;
  }

  return {
    getState: () => call<HouseState>('house_get_state'),
    createHouse: (name, displayName, timeZone) =>
      call<HouseState>('house_create', { p_name: name, p_display_name: displayName, p_time_zone: timeZone }),
    createInvite: (email) => call<IssuedInvite>('house_invite_create', { p_email: email }),
    rotateInvite: (inviteId) => call<IssuedInvite>('house_invite_rotate', { p_invite_id: inviteId }),
    cancelInvite: async (inviteId) => {
      await call('house_invite_cancel', { p_invite_id: inviteId });
    },
    listReceivedInvites: () => call<ReceivedInvite[]>('house_invites_received'),
    previewInvite: (token) => call<InvitePreview>('house_invite_preview', { p_token: token }),
    acceptInvite: (inviteId, displayName) =>
      call<HouseState>('house_invite_accept', { p_invite_id: inviteId, p_display_name: displayName }),
    declineInvite: async (inviteId) => {
      await call('house_invite_decline', { p_invite_id: inviteId });
    },
    leaveHouse: async () => {
      await call('house_leave');
    },
    removeMember: (userId) => call<HouseState>('house_member_remove', { p_user_id: userId }),
    listTasks: () => call<HouseTask[]>('house_tasks_list'),
    getTask: (taskId) => call<HouseTaskDetail>('house_task_get', { p_task_id: taskId }),
    createTask: (input) =>
      call<HouseTask>('house_task_create', {
        p_title: input.title,
        p_notes: input.notes,
        p_due_date: input.dueDate,
        p_mode: input.mode,
        p_parts: input.parts ?? [],
      }),
    actOnTask: (taskId, expectedVersion, action) =>
      call<HouseTask>('house_task_act', { p_task_id: taskId, p_version: expectedVersion, p_action: action }),
    addComment: async (taskId, body) => {
      await call('house_task_comment', { p_task_id: taskId, p_body: body });
    },
    listInbox: () => call<InboxItem[]>('house_inbox_list'),
    markInboxRead: async () => {
      await call('house_inbox_mark_read');
    },
    listRoutines: (from, to) => call<RoutineBoard>('house_routines_list', { p_from: from, p_to: to }),
    createRoutine: (input) => call<HouseRoutine>('house_routine_create', { p_input: input }),
    respondRoutine: (routineId, expectedVersion, answer) =>
      call<HouseRoutine>('house_routine_respond', { p_routine_id: routineId, p_version: expectedVersion, p_answer: answer }),
    changeRoutine: (routineId, expectedVersion, change) =>
      call<HouseRoutine>('house_routine_change', { p_routine_id: routineId, p_version: expectedVersion, p_input: change }),
    endRoutine: (routineId, expectedVersion) =>
      call<HouseRoutine>('house_routine_end', { p_routine_id: routineId, p_version: expectedVersion }),
    actOnOccurrence: (routineId, date, expectedVersion, action) =>
      call<OccurrenceRecord>('house_occurrence_act', {
        p_routine_id: routineId,
        p_date: date,
        p_version: expectedVersion,
        p_action: action,
      }),
  };
}
