-- Nossa casa, fase E: rotinas (acordos recorrentes) com responsável fixo, revezamento ou livres.
-- Mesmo padrão das migrações anteriores. Regras espelhadas em src/domain/house/routines.ts.
-- Ocorrências só são gravadas quando alguém age; a vez do revezamento vem da posição da data no
-- calendário da rotina, então repetir, concluir fora de ordem, pular ou cobrir não muda a próxima.

/* ------------------------------ Tabelas ------------------------------ */

create table public.house_routines (
  id uuid primary key default gen_random_uuid(),
  house_id uuid not null references public.houses (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  notes text not null default '' check (char_length(notes) <= 500),
  cadence jsonb not null,
  start_date date not null,
  mode text not null check (mode in ('free', 'fixed', 'rotation')),
  fixed_id uuid,
  rotation uuid[] not null default '{}',
  agreement text not null check (agreement in ('pending', 'agreed', 'declined')),
  awaiting_id uuid,
  proposed_by uuid not null,
  active boolean not null default true,
  version integer not null default 1,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index house_routines_by_house on public.house_routines (house_id, created_at);

create table public.house_routine_occurrences (
  routine_id uuid not null references public.house_routines (id) on delete cascade,
  date date not null,
  status text not null check (status in ('open', 'done', 'skipped')),
  covered_by uuid,
  done_by uuid,
  version integer not null default 1,
  primary key (routine_id, date)
);

create table public.house_routine_events (
  id bigint generated always as identity primary key,
  routine_id uuid not null references public.house_routines (id) on delete cascade,
  actor_id uuid not null,
  kind text not null,
  date date,
  at timestamptz not null default now()
);
create index house_routine_events_by_routine on public.house_routine_events (routine_id, id);

-- Avisos passam a poder ser sobre uma tarefa ou sobre uma rotina.
alter table public.house_notifications alter column task_id drop not null;
alter table public.house_notifications
  add column routine_id uuid references public.house_routines (id) on delete cascade;
alter table public.house_notifications add constraint house_notifications_subject check (num_nonnulls(task_id, routine_id) = 1);
alter table public.house_notifications drop constraint house_notifications_kind_check;
alter table public.house_notifications add constraint house_notifications_kind_check check (kind in
  ('offer_received', 'offer_accepted', 'offer_declined', 'offer_withdrawn', 'task_released', 'comment',
   'help_requested', 'help_answered', 'routine_proposed', 'routine_answered'));
create unique index house_notifications_open_routine on public.house_notifications (recipient_id, kind, routine_id)
  where read_at is null and routine_id is not null;

alter table public.house_routines enable row level security;
alter table public.house_routine_occurrences enable row level security;
alter table public.house_routine_events enable row level security;
revoke all on public.house_routines, public.house_routine_occurrences, public.house_routine_events from anon, authenticated;

/* ------------------------------ Funções internas ------------------------------ */

/** Frequência normalizada: diária, dias da semana ISO (1 = segunda) ou intervalo de 2 a 60 dias. */
create or replace function public.house__cadence(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_days int[];
  v_count int;
begin
  if p ->> 'kind' = 'daily' then return '{"kind":"daily"}'::jsonb; end if;
  if p ->> 'kind' = 'weekly' and jsonb_typeof(p -> 'weekdays') = 'array' then
    select array_agg(distinct (x)::int order by (x)::int), count(*) into v_days, v_count
    from jsonb_array_elements_text(p -> 'weekdays') as x
    where x ~ '^[1-7]$';
    if v_days is null or cardinality(v_days) <> jsonb_array_length(p -> 'weekdays') then
      raise exception 'house:invalid_cadence';
    end if;
    return jsonb_build_object('kind', 'weekly', 'weekdays', to_jsonb(v_days));
  end if;
  if p ->> 'kind' = 'interval' and (p ->> 'days') ~ '^\d{1,2}$' and (p ->> 'days')::int between 2 and 60 then
    return jsonb_build_object('kind', 'interval', 'days', (p ->> 'days')::int);
  end if;
  raise exception 'house:invalid_cadence';
end;
$$;

create or replace function public.house__scheduled(p_cadence jsonb, p_start date, p_date date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_date >= p_start and case p_cadence ->> 'kind'
    when 'daily' then true
    when 'interval' then (p_date - p_start) % (p_cadence ->> 'days')::int = 0
    else extract(isodow from p_date)::int in (select (x)::int from jsonb_array_elements_text(p_cadence -> 'weekdays') x)
  end;
$$;

/** Posição da ocorrência entre as da rotina desde o início (a primeira é 0). */
create or replace function public.house__ordinal(p_cadence jsonb, p_start date, p_date date)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_cadence ->> 'kind'
    when 'daily' then p_date - p_start
    when 'interval' then (p_date - p_start) / (p_cadence ->> 'days')::int
    else (
      select count(*)::int from generate_series(p_start, p_date - 1, interval '1 day') g
      where extract(isodow from g)::int in (select (x)::int from jsonb_array_elements_text(p_cadence -> 'weekdays') x))
  end;
$$;

create or replace function public.house__uuid(p text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return p::uuid;
exception
  when invalid_text_representation then raise exception 'house:invalid_action';
end;
$$;

create or replace function public.house__today(p_house uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select (now() at time zone h.time_zone)::date from public.houses h where h.id = p_house;
$$;

/** Precisa do aceite da outra pessoa: o acordo a põe como responsável. */
create or replace function public.house__needs_agreement(p_mode text, p_fixed uuid, p_proposer uuid)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_mode = 'rotation' or (p_mode = 'fixed' and p_fixed is distinct from p_proposer);
$$;

create or replace function public.house__routine_people(
  p_mode text, p_fixed uuid, p_first uuid, p_uid uuid, p_partner uuid,
  out o_fixed uuid, out o_rotation uuid[])
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_first uuid;
begin
  o_rotation := '{}';
  if p_mode = 'fixed' then
    if p_fixed is null or (p_fixed <> p_uid and p_fixed is distinct from p_partner) then
      raise exception 'house:invalid_action';
    end if;
    o_fixed := p_fixed;
  elsif p_mode = 'rotation' then
    if p_partner is null then raise exception 'house:no_partner'; end if;
    v_first := case when p_first in (p_uid, p_partner) then p_first else p_uid end;
    o_rotation := array[v_first, case when v_first = p_uid then p_partner else p_uid end];
  elsif p_mode is distinct from 'free' then
    raise exception 'house:invalid_action';
  end if;
end;
$$;

create or replace function public.house__routine_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', r.id, 'title', r.title, 'notes', r.notes, 'cadence', r.cadence, 'startDate', r.start_date,
    'mode', r.mode, 'fixedId', r.fixed_id, 'rotation', to_jsonb(r.rotation), 'agreement', r.agreement,
    'awaitingId', r.awaiting_id, 'proposedBy', r.proposed_by, 'active', r.active, 'version', r.version,
    'createdBy', r.created_by, 'createdAt', r.created_at, 'updatedAt', r.updated_at)
  from public.house_routines r where r.id = p_id;
$$;

create or replace function public.house__occurrence_json(p_routine uuid, p_date date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object('routineId', o.routine_id, 'date', o.date, 'status', o.status,
       'coveredBy', o.covered_by, 'doneBy', o.done_by, 'version', o.version)
     from public.house_routine_occurrences o where o.routine_id = p_routine and o.date = p_date),
    jsonb_build_object('routineId', p_routine, 'date', p_date, 'status', 'open',
      'coveredBy', null, 'doneBy', null, 'version', 0));
$$;

create or replace function public.house__routine_log(p_routine uuid, p_actor uuid, p_kind text, p_date date default null)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.house_routine_events (routine_id, actor_id, kind, date) values (p_routine, p_actor, p_kind, p_date);
$$;

create or replace function public.house__notify_routine(p_house uuid, p_actor uuid, p_recipient uuid, p_kind text, p_routine uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_recipient is null or p_recipient = p_actor then return; end if;
  insert into public.house_notifications (house_id, recipient_id, actor_id, kind, routine_id)
  values (p_house, p_recipient, p_actor, p_kind, p_routine)
  on conflict (recipient_id, kind, routine_id) where read_at is null and routine_id is not null
  do update set count = public.house_notifications.count + 1, updated_at = now(), actor_id = excluded.actor_id;
end;
$$;

/** Saída: acordos que incluem a pessoa viram rotina livre, sem passar a vez dela para quem fica. */
create or replace function public.house__release_routines_on_leave(p_house uuid, p_uid uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.house_routines%rowtype;
begin
  for r in
    select * from public.house_routines x
    where x.house_id = p_house and x.active
      and (x.fixed_id = p_uid or p_uid = any (x.rotation) or x.awaiting_id = p_uid
           or (x.agreement = 'pending' and x.proposed_by = p_uid))
    for update
  loop
    update public.house_routines set mode = 'free', fixed_id = null, rotation = '{}', agreement = 'agreed',
      awaiting_id = null, version = version + 1, updated_at = now()
    where id = r.id;
    perform public.house__routine_log(r.id, p_uid, 'routine_changed');
  end loop;
end;
$$;

/* ------------------------------ Funções públicas ------------------------------ */

create or replace function public.house_routines_list(p_from text, p_to text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_house uuid;
  v_from date := public.house__date(p_from);
  v_to date := public.house__date(p_to);
begin
  if v_from is null or v_to is null or v_to < v_from or v_to - v_from > 31 then raise exception 'house:invalid_date'; end if;
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  v_house := public.house__member(v_uid);
  return jsonb_build_object(
    'today', public.house__today(v_house),
    'routines', coalesce(
      (select jsonb_agg(public.house__routine_json(r.id) order by r.created_at)
       from public.house_routines r where r.house_id = v_house), '[]'::jsonb),
    'records', coalesce(
      (select jsonb_agg(public.house__occurrence_json(o.routine_id, o.date) order by o.date)
       from public.house_routine_occurrences o
       join public.house_routines r on r.id = o.routine_id and r.house_id = v_house
       where o.date between v_from and v_to), '[]'::jsonb));
end;
$$;

create or replace function public.house_routine_create(p_input jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_house uuid;
  v_partner uuid;
  v_title text := public.house__title(p_input ->> 'title');
  v_notes text := public.house__notes(p_input ->> 'notes');
  v_cadence jsonb := public.house__cadence(p_input -> 'cadence');
  v_start date := public.house__date(p_input ->> 'startDate');
  v_mode text := p_input ->> 'mode';
  v_fixed uuid;
  v_rotation uuid[];
  v_pending boolean;
  v_id uuid;
begin
  if v_start is null then raise exception 'house:invalid_date'; end if;
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  v_house := public.house__member(v_uid);
  v_partner := public.house__partner(v_house, v_uid);
  select o_fixed, o_rotation into v_fixed, v_rotation
  from public.house__routine_people(v_mode, public.house__uuid(p_input ->> 'fixedId'),
    public.house__uuid(p_input ->> 'firstId'), v_uid, v_partner);
  v_pending := public.house__needs_agreement(v_mode, v_fixed, v_uid);

  insert into public.house_routines (house_id, title, notes, cadence, start_date, mode, fixed_id, rotation,
    agreement, awaiting_id, proposed_by, created_by)
  values (v_house, v_title, v_notes, v_cadence, v_start, v_mode, v_fixed, v_rotation,
    case when v_pending then 'pending' else 'agreed' end, case when v_pending then v_partner end, v_uid, v_uid)
  returning id into v_id;
  perform public.house__routine_log(v_id, v_uid, 'routine_created');
  if v_pending then perform public.house__notify_routine(v_house, v_uid, v_partner, 'routine_proposed', v_id); end if;
  return public.house__routine_json(v_id);
end;
$$;

create or replace function public.house_routine_respond(p_routine_id uuid, p_version integer, p_answer text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_house uuid;
  r public.house_routines%rowtype;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  v_house := public.house__member(v_uid);
  select * into r from public.house_routines x where x.id = p_routine_id and x.house_id = v_house for update;
  if not found then raise exception 'house:routine_not_found'; end if;
  if p_answer is null or p_answer not in ('accept', 'decline') then raise exception 'house:invalid_action'; end if;
  if r.agreement <> 'pending' or r.awaiting_id is distinct from v_uid then
    if p_answer = 'accept' and r.agreement = 'agreed' and r.version = p_version + 1 then
      return public.house__routine_json(r.id);
    end if;
    raise exception 'house:offer_stale';
  end if;
  if r.version <> p_version then raise exception 'house:task_conflict'; end if;
  update public.house_routines set
    agreement = case when p_answer = 'accept' then 'agreed' else 'declined' end,
    awaiting_id = null, version = version + 1, updated_at = now()
  where id = r.id;
  perform public.house__routine_log(r.id, v_uid, case when p_answer = 'accept' then 'routine_agreed' else 'routine_declined' end);
  perform public.house__notify_routine(v_house, v_uid, r.proposed_by, 'routine_answered', r.id);
  return public.house__routine_json(r.id);
end;
$$;

/**
 * Mudança de acordo. Frequência, início ou quem faz são materiais: o acordo volta a pendente se a
 * outra pessoa for afetada. Ocorrências já gravadas não mudam.
 */
create or replace function public.house_routine_change(p_routine_id uuid, p_version integer, p_input jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_house uuid;
  v_partner uuid;
  r public.house_routines%rowtype;
  v_title text := public.house__title(p_input ->> 'title');
  v_notes text := public.house__notes(p_input ->> 'notes');
  v_cadence jsonb := public.house__cadence(p_input -> 'cadence');
  v_start date := public.house__date(p_input ->> 'startDate');
  v_mode text := p_input ->> 'mode';
  v_fixed uuid;
  v_rotation uuid[];
  v_material boolean;
  v_affects boolean;
  v_pending boolean;
begin
  if v_start is null then raise exception 'house:invalid_date'; end if;
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  v_house := public.house__member(v_uid);
  select * into r from public.house_routines x where x.id = p_routine_id and x.house_id = v_house for update;
  if not found then raise exception 'house:routine_not_found'; end if;
  if not r.active then raise exception 'house:routine_ended'; end if;
  if r.version <> p_version then raise exception 'house:task_conflict'; end if;
  v_partner := public.house__partner(v_house, v_uid);
  select o_fixed, o_rotation into v_fixed, v_rotation
  from public.house__routine_people(v_mode, public.house__uuid(p_input ->> 'fixedId'),
    public.house__uuid(p_input ->> 'firstId'), v_uid, v_partner);

  v_material := v_cadence <> r.cadence or v_start <> r.start_date or v_mode <> r.mode
    or v_fixed is distinct from r.fixed_id or v_rotation <> r.rotation;
  if not v_material and v_title = r.title and v_notes = r.notes then return public.house__routine_json(r.id); end if;

  if v_material then
    v_affects := public.house__needs_agreement(v_mode, v_fixed, v_uid)
      or (r.agreement = 'agreed' and public.house__needs_agreement(r.mode, r.fixed_id, v_uid));
    v_pending := v_partner is not null and v_affects and public.house__needs_agreement(v_mode, v_fixed, v_uid);
    update public.house_routines set title = v_title, notes = v_notes, cadence = v_cadence, start_date = v_start,
      mode = v_mode, fixed_id = v_fixed, rotation = v_rotation, proposed_by = v_uid,
      agreement = case when v_pending then 'pending' else 'agreed' end,
      awaiting_id = case when v_pending then v_partner end,
      version = version + 1, updated_at = now()
    where id = r.id;
    perform public.house__routine_log(r.id, v_uid, 'routine_changed');
    if v_affects then perform public.house__notify_routine(v_house, v_uid, v_partner, 'routine_proposed', r.id); end if;
  else
    update public.house_routines set title = v_title, notes = v_notes, version = version + 1, updated_at = now()
    where id = r.id;
    perform public.house__routine_log(r.id, v_uid, 'routine_renamed');
  end if;
  return public.house__routine_json(r.id);
end;
$$;

create or replace function public.house_routine_end(p_routine_id uuid, p_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_house uuid;
  r public.house_routines%rowtype;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  v_house := public.house__member(v_uid);
  select * into r from public.house_routines x where x.id = p_routine_id and x.house_id = v_house for update;
  if not found then raise exception 'house:routine_not_found'; end if;
  if not r.active then return public.house__routine_json(r.id); end if;
  if r.version <> p_version then raise exception 'house:task_conflict'; end if;
  update public.house_routines set active = false, awaiting_id = null, version = version + 1, updated_at = now()
  where id = r.id;
  perform public.house__routine_log(r.id, v_uid, 'routine_ended');
  return public.house__routine_json(r.id);
end;
$$;

/** Ação numa ocorrência; confere a versão do registro da ocorrência (0 se ainda não existir). */
create or replace function public.house_occurrence_act(p_routine_id uuid, p_date text, p_version integer, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_house uuid;
  r public.house_routines%rowtype;
  o public.house_routine_occurrences%rowtype;
  v_has boolean;
  v_date date;
  v_ordinal integer;
  v_assignee uuid;
  v_covered uuid;
  v_doer uuid;
  v_status text;
  v_done_by uuid;
  v_version integer;
  v_free boolean;
  v_event text;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  v_house := public.house__member(v_uid);
  select * into r from public.house_routines x where x.id = p_routine_id and x.house_id = v_house for update;
  if not found then raise exception 'house:routine_not_found'; end if;
  begin
    if p_date !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'bad date'; end if;
    v_date := p_date::date;
  exception when others then
    raise exception 'house:occurrence_not_found';
  end;
  if not public.house__scheduled(r.cadence, r.start_date, v_date) then raise exception 'house:occurrence_not_found'; end if;
  select * into o from public.house_routine_occurrences x where x.routine_id = r.id and x.date = v_date for update;
  v_has := found;
  if not r.active and not v_has then raise exception 'house:routine_ended'; end if;
  if r.agreement <> 'agreed' then raise exception 'house:routine_pending'; end if;
  if p_action is null or p_action not in ('done', 'undo', 'skip', 'unskip', 'cover', 'uncover') then
    raise exception 'house:invalid_action';
  end if;

  v_ordinal := public.house__ordinal(r.cadence, r.start_date, v_date);
  v_assignee := case r.mode
    when 'fixed' then r.fixed_id
    when 'rotation' then r.rotation[(v_ordinal % cardinality(r.rotation)) + 1]
  end;
  v_covered := case when v_has then o.covered_by end;
  v_doer := coalesce(v_covered, v_assignee);
  v_status := case when v_has then o.status else 'open' end;
  v_done_by := case when v_has then o.done_by end;
  v_version := case when v_has then o.version else 0 end;
  v_free := v_doer is null;

  if (p_action = 'done' and v_status = 'done') or (p_action = 'undo' and v_status <> 'done')
     or (p_action = 'skip' and v_status = 'skipped') or (p_action = 'unskip' and v_status <> 'skipped')
     or (p_action = 'cover' and v_covered is not distinct from v_uid)
     or (p_action = 'uncover' and v_covered is distinct from v_uid) then
    return public.house__occurrence_json(r.id, v_date);
  end if;
  if v_version <> p_version then raise exception 'house:task_conflict'; end if;

  if p_action = 'done' then
    if v_status = 'skipped' then raise exception 'house:task_closed'; end if;
    if v_date > public.house__today(v_house) then raise exception 'house:occurrence_future'; end if;
    if not v_free and v_doer <> v_uid then raise exception 'house:not_assignee'; end if;
    v_status := 'done';
    v_done_by := v_uid;
    v_event := 'occurrence_done';
  elsif p_action = 'undo' then
    if v_done_by is distinct from v_uid then raise exception 'house:not_assignee'; end if;
    v_status := 'open';
    v_done_by := null;
    v_event := 'occurrence_undone';
  elsif p_action = 'skip' then
    if v_status = 'done' then raise exception 'house:task_closed'; end if;
    if not v_free and v_doer <> v_uid then raise exception 'house:not_assignee'; end if;
    v_status := 'skipped';
    v_event := 'occurrence_skipped';
  elsif p_action = 'unskip' then
    v_status := 'open';
    v_event := 'occurrence_unskipped';
  elsif p_action = 'cover' then
    if v_status <> 'open' then raise exception 'house:task_closed'; end if;
    if v_assignee = v_uid then return public.house__occurrence_json(r.id, v_date); end if;
    if v_covered is not null then raise exception 'house:task_taken'; end if;
    v_covered := v_uid;
    v_event := 'occurrence_covered';
  else
    if v_status <> 'open' then raise exception 'house:task_closed'; end if;
    v_covered := null;
    v_event := 'occurrence_uncovered';
  end if;

  insert into public.house_routine_occurrences (routine_id, date, status, covered_by, done_by, version)
  values (r.id, v_date, v_status, v_covered, v_done_by, v_version + 1)
  on conflict (routine_id, date) do update set
    status = excluded.status, covered_by = excluded.covered_by, done_by = excluded.done_by, version = excluded.version;
  perform public.house__routine_log(r.id, v_uid, v_event, v_date);
  return public.house__occurrence_json(r.id, v_date);
end;
$$;

/* Avisos de tarefa e de rotina (substitui a versão da migração anterior). */
create or replace function public.house_inbox_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_house uuid;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  v_house := public.house__member(v_uid);
  return coalesce(
    (select jsonb_agg(item order by updated desc) from (
       select n.updated_at as updated, jsonb_build_object(
         'id', n.id, 'kind', n.kind, 'taskId', n.task_id, 'routineId', n.routine_id,
         'taskTitle', coalesce(
           (select t.title from public.house_tasks t where t.id = n.task_id),
           (select r.title from public.house_routines r where r.id = n.routine_id)),
         'actorName', public.house__name(v_house, n.actor_id),
         'count', n.count, 'updatedAt', n.updated_at, 'read', n.read_at is not null) as item
       from public.house_notifications n
       where n.recipient_id = v_uid and n.house_id = v_house
       order by n.updated_at desc
       limit 30) recent),
    '[]'::jsonb);
end;
$$;

/* Saída da casa (substitui a versão anterior): devolve tarefas e libera acordos antes de sair. */
create or replace function public.house_leave()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_house uuid;
  v_role text;
  v_next uuid;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  select m.house_id, m.role into v_house, v_role
  from public.house_members m
  join public.houses h on h.id = m.house_id and h.status = 'active'
  where m.user_id = v_uid and m.status = 'active';
  if v_house is null then raise exception 'house:no_house'; end if;
  perform 1 from public.houses h where h.id = v_house for update;

  perform public.house__return_on_leave(v_house, v_uid);
  perform public.house__release_routines_on_leave(v_house, v_uid);

  update public.house_members set status = 'left', left_at = now(), role = 'member'
  where house_id = v_house and user_id = v_uid;
  insert into public.house_events (house_id, actor_id, kind) values (v_house, v_uid, 'member_left');

  select m.user_id into v_next from public.house_members m
  where m.house_id = v_house and m.status = 'active' order by m.joined_at limit 1;
  if v_next is null then
    update public.houses set status = 'closed', version = version + 1 where id = v_house;
    update public.house_invites set status = 'revoked', updated_at = now() where house_id = v_house and status = 'pending';
    insert into public.house_events (house_id, actor_id, kind) values (v_house, v_uid, 'house_closed');
  elsif v_role = 'admin' then
    update public.house_members set role = 'admin' where house_id = v_house and user_id = v_next;
    insert into public.house_events (house_id, actor_id, kind, subject_id) values (v_house, v_uid, 'admin_transferred', v_next);
  end if;
end;
$$;

/* ------------------------------ Permissões ------------------------------ */

revoke execute on function public.house__cadence(jsonb), public.house__scheduled(jsonb, date, date),
  public.house__ordinal(jsonb, date, date), public.house__uuid(text), public.house__today(uuid),
  public.house__needs_agreement(text, uuid, uuid), public.house__routine_people(text, uuid, uuid, uuid, uuid),
  public.house__routine_json(uuid), public.house__occurrence_json(uuid, date),
  public.house__routine_log(uuid, uuid, text, date), public.house__notify_routine(uuid, uuid, uuid, text, uuid),
  public.house__release_routines_on_leave(uuid, uuid) from public, anon, authenticated;

revoke execute on function public.house_routines_list(text, text), public.house_routine_create(jsonb),
  public.house_routine_respond(uuid, integer, text), public.house_routine_change(uuid, integer, jsonb),
  public.house_routine_end(uuid, integer), public.house_occurrence_act(uuid, text, integer, text)
  from public, anon;

grant execute on function public.house_routines_list(text, text), public.house_routine_create(jsonb),
  public.house_routine_respond(uuid, integer, text), public.house_routine_change(uuid, integer, jsonb),
  public.house_routine_end(uuid, integer), public.house_occurrence_act(uuid, text, integer, text)
  to authenticated;
