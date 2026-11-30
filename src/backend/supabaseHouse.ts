import type { SupabaseClient } from '@supabase/supabase-js';
import { houseFailureFromMessage } from '../domain/house/rules';
import type { HouseState, InvitePreview, IssuedInvite, ReceivedInvite } from '../domain/house/types';
import type { HouseApi } from './types';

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
  };
}
