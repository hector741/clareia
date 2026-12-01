-- Nossa casa, fase D: tarefas compartilhadas, combinados, comentários, histórico e avisos internos.
-- Mesma linha da migração anterior: RLS ativa sem policies, nenhum grant de tabela ao cliente e
-- toda escrita por funções security definer. Regras espelhadas em src/domain/house/tasks.ts.

/* ------------------------------ Tabelas ------------------------------ */

create table public.house_tasks (
  id uuid primary key default gen_random_uuid(),
  house_id uuid not null references public.houses (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  notes text not null default '' check (char_length(notes) <= 500),
  due_date date,
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  assignee_id uuid references auth.users (id) on delete set null,
  execution text not null default 'todo'
    check (execution in ('todo', 'doing', 'paused', 'waiting', 'done', 'cancelled')),
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  completed_by uuid,
  -- "Fazemos juntos": sem responsável único; cada parte tem o seu.
  joint boolean not null default false
);
create index house_tasks_by_house on public.house_tasks (house_id, created_at desc);

-- Partes com responsável próprio. Concluir todas não conclui a tarefa sozinho.
create table public.house_task_parts (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.house_tasks (id) on delete cascade,
  position integer not null,
  title text not null check (char_length(title) between 1 and 80),
  assignee_id uuid,
  asked_id uuid,
  done boolean not null default false,
  done_by uuid,
  created_at timestamptz not null default now()
);
create index house_task_parts_by_task on public.house_task_parts (task_id, position);

create table public.house_task_offers (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.house_tasks (id) on delete cascade,
  kind text not null check (kind in ('proposal', 'transfer')),
  from_id uuid not null,
  to_id uuid not null,
  doer_id uuid not null,
  due_date date,
  counter boolean not null default false,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'withdrawn', 'superseded')),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index house_task_offers_one_pending on public.house_task_offers (task_id) where status = 'pending';

create table public.house_task_comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.house_tasks (id) on delete cascade,
  author_id uuid not null,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index house_task_comments_by_task on public.house_task_comments (task_id, created_at);

create table public.house_task_events (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.house_tasks (id) on delete cascade,
  actor_id uuid not null,
  kind text not null,
  at timestamptz not null default now()
);
create index house_task_events_by_task on public.house_task_events (task_id, id);

create table public.house_notifications (
  id uuid primary key default gen_random_uuid(),
  house_id uuid not null references public.houses (id) on delete cascade,
  recipient_id uuid not null,
  actor_id uuid not null,
  kind text not null check (kind in
    ('offer_received', 'offer_accepted', 'offer_declined', 'offer_withdrawn', 'task_released', 'comment',
     'help_requested', 'help_answered')),
  task_id uuid not null references public.house_tasks (id) on delete cascade,
  count integer not null default 1,
  updated_at timestamptz not null default now(),
  read_at timestamptz
);
create index house_notifications_by_recipient on public.house_notifications (recipient_id, updated_at desc);
-- Um aviso não lido por pessoa, tipo e tarefa: repetições se acumulam em `count`.
create unique index house_notifications_open on public.house_notifications (recipient_id, kind, task_id)
  where read_at is null;

alter table public.house_tasks enable row level security;
alter table public.house_task_offers enable row level security;
alter table public.house_task_parts enable row level security;
alter table public.house_task_comments enable row level security;
alter table public.house_task_events enable row level security;
alter table public.house_notifications enable row level security;

revoke all on public.house_tasks, public.house_task_offers, public.house_task_parts, public.house_task_comments,
  public.house_task_events, public.house_notifications from anon, authenticated;

/* ------------------------------ Funções internas ------------------------------ */

create or replace function public.house__member(p_uid uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_house uuid;
begin
  select m.house_id into v_house
  from public.house_members m
  join public.houses h on h.id = m.house_id and h.status = 'active'
  where m.user_id = p_uid and m.status = 'active';
  if v_house is null then raise exception 'house:no_house'; end if;
  return v_house;
end;
$$;

create or replace function public.house__partner(p_house uuid, p_uid uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id from public.house_members m
  where m.house_id = p_house and m.status = 'active' and m.user_id <> p_uid
  limit 1;
$$;

create or replace function public.house__name(p_house uuid, p_uid uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select m.display_name from public.house_members m where m.house_id = p_house and m.user_id = p_uid),
    'Alguém');
$$;

create or replace function public.house__title(p_title text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := regexp_replace(trim(coalesce(p_title, '')), '\s+', ' ', 'g');
begin
  if char_length(v) not between 1 and 120 then raise exception 'house:invalid_title'; end if;
  return v;
end;
$$;

create or replace function public.house__notes(p_notes text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := trim(coalesce(p_notes, ''));
begin
  if char_length(v) > 500 then raise exception 'house:invalid_notes'; end if;
  return v;
end;
$$;

create or replace function public.house__part_title(p_title text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := regexp_replace(trim(coalesce(p_title, '')), '\s+', ' ', 'g');
begin
  if char_length(v) not between 1 and 80 then raise exception 'house:invalid_part'; end if;
  return v;
end;
$$;

/** Data civil "AAAA-MM-DD" ou nula; datas inexistentes (ex.: 30/02) são recusadas. */
create or replace function public.house__date(p_value text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null then return null; end if;
  if p_value !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'house:invalid_date'; end if;
  return p_value::date;
exception
  when datetime_field_overflow or invalid_datetime_format then raise exception 'house:invalid_date';
end;
$$;

create or replace function public.house__task_json(p_task_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id, 'title', t.title, 'notes', t.notes, 'dueDate', t.due_date,
    'createdBy', t.created_by, 'createdAt', t.created_at, 'assigneeId', t.assignee_id,
    'execution', t.execution, 'version', t.version, 'updatedAt', t.updated_at,
    'updatedBy', t.updated_by, 'completedBy', t.completed_by, 'joint', t.joint,
    'parts', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id, 'title', p.title, 'assigneeId', p.assignee_id, 'askedId', p.asked_id,
          'done', p.done, 'doneBy', p.done_by) order by p.position)
      from public.house_task_parts p where p.task_id = t.id), '[]'::jsonb),
    'offer', (
      select jsonb_build_object(
        'id', o.id, 'kind', o.kind, 'fromId', o.from_id, 'toId', o.to_id, 'doerId', o.doer_id,
        'dueDate', o.due_date, 'counter', o.counter, 'status', o.status, 'createdAt', o.created_at)
      from public.house_task_offers o where o.task_id = t.id and o.status = 'pending'))
  from public.house_tasks t where t.id = p_task_id;
$$;

create or replace function public.house__log(p_task uuid, p_actor uuid, p_kind text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.house_task_events (task_id, actor_id, kind) values (p_task, p_actor, p_kind);
$$;

create or replace function public.house__notify(p_house uuid, p_actor uuid, p_recipient uuid, p_kind text, p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_recipient is null or p_recipient = p_actor then return; end if;
  insert into public.house_notifications (house_id, recipient_id, actor_id, kind, task_id)
  values (p_house, p_recipient, p_actor, p_kind, p_task)
  on conflict (recipient_id, kind, task_id) where read_at is null
  do update set count = public.house_notifications.count + 1, updated_at = now(), actor_id = excluded.actor_id;
end;
$$;

/** Fecha a oferta pendente, avisa a outra parte e registra o motivo. */
create or replace function public.house__close_offer(
  p_house uuid, p_actor uuid, p_offer public.house_task_offers, p_status text, p_notice text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.house_task_offers set status = p_status, closed_at = now() where id = p_offer.id;
  perform public.house__log(p_offer.task_id, p_actor, p_status);
  if p_notice is not null then
    perform public.house__notify(p_house, p_actor,
      case when p_offer.from_id = p_actor then p_offer.to_id else p_offer.from_id end, p_notice, p_offer.task_id);
  end if;
end;
$$;

/** Saída: o que estava com a pessoa volta a "Para dividir"; combinados que a envolvem são retirados. */
create or replace function public.house__return_on_leave(p_house uuid, p_uid uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.house_tasks%rowtype;
  o public.house_task_offers%rowtype;
  v_involved boolean;
  v_holds boolean;
  v_open boolean;
  v_parts boolean;
begin
  for r in select * from public.house_tasks t where t.house_id = p_house for update loop
    select * into o from public.house_task_offers x where x.task_id = r.id and x.status = 'pending';
    v_involved := found and (o.from_id = p_uid or o.to_id = p_uid);
    v_open := r.execution not in ('done', 'cancelled');
    v_holds := coalesce(r.assignee_id = p_uid, false) and v_open;
    v_parts := exists (
      select 1 from public.house_task_parts p
      where p.task_id = r.id and ((v_open and p.assignee_id = p_uid and not p.done) or p.asked_id = p_uid));
    continue when not v_involved and not v_holds and not v_parts;
    if v_involved then
      update public.house_task_offers set status = 'withdrawn', closed_at = now() where id = o.id;
      perform public.house__log(r.id, p_uid, 'withdrawn');
    end if;
    if v_holds then
      update public.house_tasks set assignee_id = null, execution = 'todo' where id = r.id;
    end if;
    if v_parts then
      update public.house_task_parts set
        assignee_id = case when v_open and assignee_id = p_uid and not done then null else assignee_id end,
        asked_id = case when asked_id = p_uid then null else asked_id end
      where task_id = r.id;
    end if;
    if v_holds or v_parts then
      perform public.house__log(r.id, p_uid, 'returned_on_leave');
    end if;
    update public.house_tasks set version = version + 1, updated_at = now(), updated_by = p_uid where id = r.id;
  end loop;
end;
$$;

/* ------------------------------ Funções públicas ------------------------------ */

create or replace function public.house_tasks_list()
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
    (select jsonb_agg(public.house__task_json(t.id) order by t.created_at desc)
     from public.house_tasks t where t.house_id = v_house),
    '[]'::jsonb);
end;
$$;

create or replace function public.house_task_get(p_task_id uuid)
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
  perform 1 from public.house_tasks t where t.id = p_task_id and t.house_id = v_house;
  if not found then raise exception 'house:task_not_found'; end if;
  return jsonb_build_object(
    'task', public.house__task_json(p_task_id),
    'comments', coalesce(
      (select jsonb_agg(jsonb_build_object(
          'id', c.id, 'authorId', c.author_id, 'authorName', public.house__name(v_house, c.author_id),
          'body', c.body, 'createdAt', c.created_at) order by c.created_at)
       from public.house_task_comments c where c.task_id = p_task_id),
      '[]'::jsonb),
    'history', coalesce(
      (select jsonb_agg(jsonb_build_object(
          'kind', e.kind, 'actorName', public.house__name(v_house, e.actor_id), 'at', e.at) order by e.id)
       from public.house_task_events e where e.task_id = p_task_id),
      '[]'::jsonb));
end;
$$;

create or replace function public.house_task_create(
  p_title text, p_notes text, p_due_date text, p_mode text, p_parts text[] default '{}')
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
  v_title text := public.house__title(p_title);
  v_notes text := public.house__notes(p_notes);
  v_date date := public.house__date(p_due_date);
  v_id uuid;
  v_parts text[];
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  v_house := public.house__member(v_uid);
  if p_mode is null or p_mode not in ('free', 'mine', 'propose', 'together') then
    raise exception 'house:invalid_action';
  end if;
  v_partner := public.house__partner(v_house, v_uid);
  if p_mode = 'propose' and v_partner is null then raise exception 'house:no_partner'; end if;
  select coalesce(array_agg(public.house__part_title(x) order by n), '{}') into v_parts
  from unnest(coalesce(p_parts, '{}')) with ordinality as u(x, n)
  where trim(x) <> '';
  if cardinality(v_parts) > 12 then raise exception 'house:too_many_parts'; end if;

  insert into public.house_tasks (house_id, title, notes, due_date, created_by, assignee_id, updated_by, joint)
  values (v_house, v_title, v_notes, v_date, v_uid, case when p_mode = 'mine' then v_uid end, v_uid, p_mode = 'together')
  returning id into v_id;
  insert into public.house_task_parts (task_id, position, title)
  select v_id, n, x from unnest(v_parts) with ordinality as u(x, n);
  perform public.house__log(v_id, v_uid, 'created');
  if p_mode = 'mine' then perform public.house__log(v_id, v_uid, 'claimed'); end if;
  if p_mode = 'propose' then
    insert into public.house_task_offers (task_id, kind, from_id, to_id, doer_id, due_date)
    values (v_id, 'proposal', v_uid, v_partner, v_partner, v_date);
    perform public.house__log(v_id, v_uid, 'offered');
    perform public.house__notify(v_house, v_uid, v_partner, 'offer_received', v_id);
  end if;
  return public.house__task_json(v_id);
end;
$$;

/**
 * Ação atômica sobre a versão que a pessoa via. A linha da tarefa fica travada até o fim:
 * duas pessoas assumindo ao mesmo tempo resultam numa só confirmação (a outra recebe task_taken).
 */
create or replace function public.house_task_act(p_task_id uuid, p_version integer, p_action jsonb)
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
  t public.house_tasks%rowtype;
  o public.house_task_offers%rowtype;
  v_has_offer boolean;
  v_type text := p_action ->> 'type';
  v_next text;
  v_date date;
  v_title text;
  v_notes text;
  v_event text;
  p public.house_task_parts%rowtype;
  v_owner uuid;
  v_count integer;
  v_done boolean;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  v_house := public.house__member(v_uid);
  select * into t from public.house_tasks x where x.id = p_task_id and x.house_id = v_house for update;
  if not found then raise exception 'house:task_not_found'; end if;
  select * into o from public.house_task_offers x where x.task_id = t.id and x.status = 'pending' for update;
  v_has_offer := found;
  v_partner := public.house__partner(v_house, v_uid);

  -- Partes: sem versão da tarefa; cada ação confere o estado da própria parte.
  if v_type like 'part\_%' then
    if t.execution in ('done', 'cancelled') then raise exception 'house:task_closed'; end if;
    if v_type = 'part_add' then
      select count(*) into v_count from public.house_task_parts x where x.task_id = t.id;
      if v_count >= 12 then raise exception 'house:too_many_parts'; end if;
      insert into public.house_task_parts (task_id, position, title)
      values (t.id,
        coalesce((select max(x.position) from public.house_task_parts x where x.task_id = t.id), 0) + 1,
        public.house__part_title(p_action ->> 'title'));
      perform public.house__log(t.id, v_uid, 'part_added');
    else
      select * into p from public.house_task_parts x
      where x.task_id = t.id and x.id::text = p_action ->> 'partId' for update;
      if not found then raise exception 'house:part_not_found'; end if;

      if v_type = 'part_claim' then
        if p.assignee_id = v_uid or p.done then return public.house__task_json(t.id); end if;
        if p.assignee_id is not null then raise exception 'house:part_taken'; end if;
        update public.house_task_parts set assignee_id = v_uid, asked_id = null where id = p.id;
        perform public.house__log(t.id, v_uid, 'part_claimed');

      elsif v_type = 'part_ask' then
        if v_partner is null then raise exception 'house:no_partner'; end if;
        if p.asked_id is not distinct from v_partner or p.done then return public.house__task_json(t.id); end if;
        if p.assignee_id is not null and p.assignee_id <> v_uid then raise exception 'house:part_taken'; end if;
        update public.house_task_parts set asked_id = v_partner where id = p.id;
        perform public.house__log(t.id, v_uid, 'part_asked');
        perform public.house__notify(v_house, v_uid, v_partner, 'help_requested', t.id);

      elsif v_type = 'part_answer' then
        if p.asked_id is distinct from v_uid then
          if p_action ->> 'answer' = 'accept' and p.assignee_id is not distinct from v_uid then
            return public.house__task_json(t.id);
          end if;
          raise exception 'house:offer_stale';
        end if;
        if p_action ->> 'answer' = 'accept' then
          update public.house_task_parts set asked_id = null, assignee_id = v_uid where id = p.id;
          perform public.house__log(t.id, v_uid, 'part_accepted');
        elsif p_action ->> 'answer' = 'decline' then
          update public.house_task_parts set asked_id = null where id = p.id;
          perform public.house__log(t.id, v_uid, 'part_declined');
        else
          raise exception 'house:invalid_action';
        end if;
        perform public.house__notify(v_house, v_uid, v_partner, 'help_answered', t.id);

      elsif v_type = 'part_release' then
        if p.assignee_id is distinct from v_uid then raise exception 'house:not_assignee'; end if;
        update public.house_task_parts set assignee_id = null where id = p.id;
        perform public.house__log(t.id, v_uid, 'part_released');

      elsif v_type = 'part_done' then
        if jsonb_typeof(p_action -> 'done') is distinct from 'boolean' then raise exception 'house:invalid_action'; end if;
        v_done := (p_action ->> 'done')::boolean;
        if p.done = v_done then return public.house__task_json(t.id); end if;
        v_owner := coalesce(p.assignee_id, case when t.joint then null else t.assignee_id end);
        if v_owner is not null and v_owner <> v_uid then raise exception 'house:not_assignee'; end if;
        update public.house_task_parts set done = v_done, done_by = case when v_done then v_uid end where id = p.id;
        perform public.house__log(t.id, v_uid, case when v_done then 'part_done' else 'part_undone' end);

      elsif v_type = 'part_remove' then
        if p.assignee_id is not null and p.assignee_id <> v_uid then raise exception 'house:not_assignee'; end if;
        delete from public.house_task_parts where id = p.id;
        perform public.house__log(t.id, v_uid, 'part_removed');

      else
        raise exception 'house:invalid_action';
      end if;
    end if;
    update public.house_tasks set version = version + 1, updated_at = now(), updated_by = v_uid where id = t.id;
    return public.house__task_json(t.id);
  end if;

  if v_type in ('claim', 'offer', 'release') and t.joint then raise exception 'house:invalid_action'; end if;

  -- Efeitos idempotentes antes da versão: a repetição vê o estado já aplicado.
  if v_type = 'claim' then
    if t.assignee_id = v_uid then return public.house__task_json(t.id); end if;
    if t.assignee_id is not null then raise exception 'house:task_taken'; end if;
  elsif v_type = 'status' then
    if t.execution = p_action ->> 'status' and (t.assignee_id = v_uid or t.joint) then
      return public.house__task_json(t.id);
    end if;
  elsif v_type in ('respond', 'counter', 'withdraw') then
    if not v_has_offer or o.id::text is distinct from p_action ->> 'offerId' then raise exception 'house:offer_stale'; end if;
  end if;
  if t.version is distinct from p_version then raise exception 'house:task_conflict'; end if;

  if v_type = 'claim' then
    if t.execution in ('done', 'cancelled') then raise exception 'house:task_closed'; end if;
    if v_has_offer then perform public.house__close_offer(v_house, v_uid, o, 'superseded', 'offer_withdrawn'); end if;
    t.assignee_id := v_uid;
    perform public.house__log(t.id, v_uid, 'claimed');

  elsif v_type = 'offer' then
    if t.execution in ('done', 'cancelled') then raise exception 'house:task_closed'; end if;
    if v_partner is null then raise exception 'house:no_partner'; end if;
    if v_has_offer then raise exception 'house:offer_pending'; end if;
    if t.assignee_id is not null and t.assignee_id <> v_uid then raise exception 'house:not_assignee'; end if;
    v_date := public.house__date(p_action ->> 'dueDate');
    insert into public.house_task_offers (task_id, kind, from_id, to_id, doer_id, due_date)
    values (t.id, case when t.assignee_id = v_uid then 'transfer' else 'proposal' end, v_uid, v_partner, v_partner, v_date);
    perform public.house__log(t.id, v_uid, 'offered');
    perform public.house__notify(v_house, v_uid, v_partner, 'offer_received', t.id);

  elsif v_type = 'respond' then
    if o.to_id <> v_uid then raise exception 'house:offer_not_for_you'; end if;
    if p_action ->> 'answer' = 'accept' then
      t.assignee_id := o.doer_id;
      t.due_date := o.due_date;
      if t.execution = 'cancelled' then t.execution := 'todo'; end if;
      update public.house_task_offers set status = 'accepted', closed_at = now() where id = o.id;
      perform public.house__log(t.id, v_uid, 'accepted');
      perform public.house__notify(v_house, v_uid, o.from_id, 'offer_accepted', t.id);
    elsif p_action ->> 'answer' = 'decline' then
      perform public.house__close_offer(v_house, v_uid, o, 'declined', 'offer_declined');
    else
      raise exception 'house:invalid_action';
    end if;

  elsif v_type = 'counter' then
    if o.to_id <> v_uid then raise exception 'house:offer_not_for_you'; end if;
    v_date := public.house__date(p_action ->> 'dueDate');
    if v_date is null then raise exception 'house:invalid_date'; end if;
    update public.house_task_offers set status = 'superseded', closed_at = now() where id = o.id;
    insert into public.house_task_offers (task_id, kind, from_id, to_id, doer_id, due_date, counter)
    values (t.id, o.kind, v_uid, o.from_id, o.doer_id, v_date, true);
    perform public.house__log(t.id, v_uid, 'countered');
    perform public.house__notify(v_house, v_uid, o.from_id, 'offer_received', t.id);

  elsif v_type = 'withdraw' then
    if o.from_id <> v_uid then raise exception 'house:offer_not_for_you'; end if;
    perform public.house__close_offer(v_house, v_uid, o, 'withdrawn', 'offer_withdrawn');

  elsif v_type = 'release' then
    if t.assignee_id is distinct from v_uid then raise exception 'house:not_assignee'; end if;
    if v_has_offer then perform public.house__close_offer(v_house, v_uid, o, 'superseded', 'offer_withdrawn'); end if;
    t.assignee_id := null;
    if t.execution not in ('done', 'cancelled') then t.execution := 'todo'; end if;
    perform public.house__log(t.id, v_uid, 'released');
    perform public.house__notify(v_house, v_uid, v_partner, 'task_released', t.id);

  elsif v_type = 'edit' then
    v_title := public.house__title(p_action ->> 'title');
    v_notes := public.house__notes(p_action ->> 'notes');
    v_date := public.house__date(p_action ->> 'dueDate');
    if v_title = t.title and v_notes = t.notes and v_date is not distinct from t.due_date then
      return public.house__task_json(t.id);
    end if;
    -- Título e prazo são materiais: um combinado pendente não vale para a tarefa alterada.
    if v_has_offer and (v_title <> t.title or v_date is distinct from t.due_date) then
      perform public.house__close_offer(v_house, v_uid, o, 'superseded', 'offer_withdrawn');
    end if;
    t.title := v_title;
    t.notes := v_notes;
    t.due_date := v_date;
    perform public.house__log(t.id, v_uid, 'edited');

  elsif v_type = 'status' then
    v_next := p_action ->> 'status';
    if v_next is null or v_next not in ('todo', 'doing', 'paused', 'waiting', 'done', 'cancelled') then
      raise exception 'house:invalid_action';
    end if;
    if t.assignee_id is distinct from v_uid and not t.joint
       and not (t.assignee_id is null and t.created_by = v_uid and v_next in ('cancelled', 'todo')) then
      raise exception 'house:not_assignee';
    end if;
    if t.execution = v_next then return public.house__task_json(t.id); end if;
    if t.execution in ('done', 'cancelled') and v_next <> 'todo' then raise exception 'house:task_closed'; end if;
    v_event := case
      when v_next = 'doing' and t.execution in ('paused', 'waiting') then 'resumed'
      when v_next = 'todo' then 'reopened'
      when v_next = 'doing' then 'started'
      else v_next end;
    if v_next in ('done', 'cancelled') and v_has_offer then
      perform public.house__close_offer(v_house, v_uid, o, 'superseded', 'offer_withdrawn');
    end if;
    t.execution := v_next;
    t.completed_by := case when v_next = 'done' then v_uid end;
    perform public.house__log(t.id, v_uid, v_event);

  else
    raise exception 'house:invalid_action';
  end if;

  update public.house_tasks set
    title = t.title, notes = t.notes, due_date = t.due_date, assignee_id = t.assignee_id,
    execution = t.execution, completed_by = t.completed_by,
    version = t.version + 1, updated_at = now(), updated_by = v_uid
  where id = t.id;
  return public.house__task_json(t.id);
end;
$$;

create or replace function public.house_task_comment(p_task_id uuid, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_house uuid;
  v_body text := trim(coalesce(p_body, ''));
begin
  if char_length(v_body) not between 1 and 500 then raise exception 'house:invalid_comment'; end if;
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  v_house := public.house__member(v_uid);
  perform 1 from public.house_tasks t where t.id = p_task_id and t.house_id = v_house;
  if not found then raise exception 'house:task_not_found'; end if;
  insert into public.house_task_comments (task_id, author_id, body) values (p_task_id, v_uid, v_body);
  perform public.house__notify(v_house, v_uid, public.house__partner(v_house, v_uid), 'comment', p_task_id);
end;
$$;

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
         'id', n.id, 'kind', n.kind, 'taskId', n.task_id,
         'taskTitle', (select t.title from public.house_tasks t where t.id = n.task_id),
         'actorName', public.house__name(v_house, n.actor_id),
         'count', n.count, 'updatedAt', n.updated_at, 'read', n.read_at is not null) as item
       from public.house_notifications n
       where n.recipient_id = v_uid and n.house_id = v_house
       order by n.updated_at desc
       limit 30) recent),
    '[]'::jsonb);
end;
$$;

create or replace function public.house_inbox_mark_read()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  update public.house_notifications set read_at = now() where recipient_id = v_uid and read_at is null;
end;
$$;

/* Saída da casa (substitui a versão da migração anterior): devolve tarefas antes de sair. */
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

revoke execute on function public.house__member(uuid), public.house__partner(uuid, uuid), public.house__name(uuid, uuid),
  public.house__title(text), public.house__part_title(text), public.house__notes(text), public.house__date(text),
  public.house__task_json(uuid),
  public.house__log(uuid, uuid, text), public.house__notify(uuid, uuid, uuid, text, uuid),
  public.house__close_offer(uuid, uuid, public.house_task_offers, text, text),
  public.house__return_on_leave(uuid, uuid) from public, anon, authenticated;

revoke execute on function public.house_tasks_list(), public.house_task_get(uuid),
  public.house_task_create(text, text, text, text, text[]), public.house_task_act(uuid, integer, jsonb),
  public.house_task_comment(uuid, text), public.house_inbox_list(), public.house_inbox_mark_read()
  from public, anon;

grant execute on function public.house_tasks_list(), public.house_task_get(uuid),
  public.house_task_create(text, text, text, text, text[]), public.house_task_act(uuid, integer, jsonb),
  public.house_task_comment(uuid, text), public.house_inbox_list(), public.house_inbox_mark_read()
  to authenticated;
