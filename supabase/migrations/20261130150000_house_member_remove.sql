-- Nossa casa: quem administra pode tirar outra pessoa da casa.
-- Mesmo efeito da saída sobre tarefas e acordos (house__return_on_leave e
-- house__release_routines_on_leave); a participação fica como 'removed'. Convites antigos não
-- restauram a entrada (já estão 'accepted'); voltar exige novo convite e novo aceite.

create or replace function public.house_member_remove(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_house uuid;
  v_role text;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  select m.house_id, m.role into v_house, v_role
  from public.house_members m
  join public.houses h on h.id = m.house_id and h.status = 'active'
  where m.user_id = v_uid and m.status = 'active';
  if v_house is null then raise exception 'house:no_house'; end if;
  if v_role <> 'admin' then raise exception 'house:not_admin'; end if;
  if p_user_id is null or p_user_id = v_uid then raise exception 'house:cannot_remove_self'; end if;
  perform 1 from public.houses h where h.id = v_house for update;
  perform 1 from public.house_members m
  where m.house_id = v_house and m.user_id = p_user_id and m.status = 'active'
  for update;
  if not found then raise exception 'house:member_not_found'; end if;

  perform public.house__return_on_leave(v_house, p_user_id);
  perform public.house__release_routines_on_leave(v_house, p_user_id);

  update public.house_members set status = 'removed', left_at = now(), role = 'member'
  where house_id = v_house and user_id = p_user_id;
  insert into public.house_events (house_id, actor_id, kind, subject_id) values (v_house, v_uid, 'member_removed', p_user_id);
  return public.house__state(v_uid);
end;
$$;

revoke execute on function public.house_member_remove(uuid) from public, anon;
grant execute on function public.house_member_remove(uuid) to authenticated;
