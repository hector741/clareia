-- Nossa casa: casas, participação e convites (Fase B).
-- Migração aditiva: não altera tabelas pessoais, RLS existentes nem o backup.
-- As tabelas abaixo não recebem grants para anon/authenticated: o cliente só usa as
-- funções house_*, que decidem tudo por auth.uid() e pelo e-mail verificado em auth.users.

create extension if not exists pgcrypto with schema extensions;

create table public.houses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  time_zone text not null,
  status text not null default 'active' check (status in ('active', 'closed')),
  capacity integer not null default 2 check (capacity between 2 and 6),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  version integer not null default 1
);

create table public.house_members (
  house_id uuid not null references public.houses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  role text not null check (role in ('admin', 'member')),
  status text not null default 'active' check (status in ('active', 'left', 'removed')),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (house_id, user_id)
);

-- Uma casa ativa por pessoa, garantido pelo banco mesmo com requisições simultâneas.
create unique index house_members_one_active on public.house_members (user_id) where status = 'active';
create index house_members_house on public.house_members (house_id) where status = 'active';

create table public.house_invites (
  id uuid primary key default gen_random_uuid(),
  house_id uuid not null references public.houses (id) on delete cascade,
  email text not null check (char_length(email) between 3 and 254),
  invited_by uuid references auth.users (id) on delete set null,
  -- Só o digest SHA-256 do token. O token bruto é devolvido uma única vez a quem convidou.
  token_digest text not null,
  version integer not null default 1,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'revoked', 'expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  rotated_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  responded_at timestamptz
);

create unique index house_invites_digest on public.house_invites (token_digest);
-- Nunca dois convites pendentes para o mesmo e-mail na mesma casa.
create unique index house_invites_one_pending on public.house_invites (house_id, email) where status = 'pending';
create index house_invites_pending_email on public.house_invites (email) where status = 'pending';

-- Entrega do e-mail, separada do convite. Sem provedor configurado fica em not_configured.
create table public.house_invite_deliveries (
  id uuid primary key default gen_random_uuid(),
  invite_id uuid not null references public.house_invites (id) on delete cascade,
  invite_version integer not null,
  status text not null default 'not_configured' check (status in ('not_configured', 'queued', 'sent', 'failed')),
  attempts integer not null default 0,
  provider_id text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (invite_id, invite_version)
);

create table public.house_events (
  id bigint generated always as identity primary key,
  house_id uuid not null references public.houses (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  kind text not null check (char_length(kind) between 1 and 40),
  subject_id uuid,
  created_at timestamptz not null default now()
);
create index house_events_house on public.house_events (house_id, created_at);

alter table public.houses enable row level security;
alter table public.house_members enable row level security;
alter table public.house_invites enable row level security;
alter table public.house_invite_deliveries enable row level security;
alter table public.house_events enable row level security;

-- Sem policies e sem grants: nenhum SELECT/INSERT/UPDATE/DELETE direto pelo cliente.
revoke all on public.houses, public.house_members, public.house_invites,
  public.house_invite_deliveries, public.house_events from anon, authenticated;

/* ------------------------------ Funções internas ------------------------------ */

create or replace function public.house__identity(out o_uid uuid, out o_email text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_confirmed timestamptz;
begin
  o_uid := auth.uid();
  if o_uid is null then raise exception 'house:not_authenticated' using errcode = '28000'; end if;
  select lower(trim(u.email)), u.email_confirmed_at into o_email, v_confirmed
  from auth.users u where u.id = o_uid;
  if o_email is null or v_confirmed is null then raise exception 'house:email_unverified'; end if;
end;
$$;

create or replace function public.house__expire()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.house_invites set status = 'expired', updated_at = now()
  where status = 'pending' and expires_at <= now();
$$;

create or replace function public.house__invite_json(p_invite_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', i.id, 'email', i.email, 'status', i.status,
    'deliveryStatus', coalesce(d.status, 'not_configured'),
    'expiresAt', i.expires_at, 'createdAt', i.created_at, 'version', i.version)
  from public.house_invites i
  left join public.house_invite_deliveries d on d.invite_id = i.id and d.invite_version = i.version
  where i.id = p_invite_id;
$$;

create or replace function public.house__state(p_uid uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_house uuid;
  v_role text;
begin
  select m.house_id, m.role into v_house, v_role
  from public.house_members m
  join public.houses h on h.id = m.house_id and h.status = 'active'
  where m.user_id = p_uid and m.status = 'active';

  if v_house is null then
    return jsonb_build_object('house', 'null'::jsonb, 'myRole', 'null'::jsonb, 'members', '[]'::jsonb, 'invites', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'house', (select jsonb_build_object('id', h.id, 'name', h.name, 'timeZone', h.time_zone,
                'capacity', h.capacity, 'createdAt', h.created_at)
              from public.houses h where h.id = v_house),
    'myRole', v_role,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('userId', m.user_id, 'displayName', m.display_name, 'role', m.role,
               'joinedAt', m.joined_at, 'isYou', m.user_id = p_uid) order by m.joined_at)
      from public.house_members m where m.house_id = v_house and m.status = 'active'), '[]'::jsonb),
    'invites', case when v_role = 'admin' then coalesce((
      select jsonb_agg(public.house__invite_json(i.id) order by i.created_at desc)
      from public.house_invites i where i.house_id = v_house), '[]'::jsonb)
      else '[]'::jsonb end
  );
end;
$$;

/* ------------------------------ Operações do cliente ------------------------------ */

create or replace function public.house_get_state()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  perform public.house__expire();
  return public.house__state(v_uid);
end;
$$;

create or replace function public.house_create(p_name text, p_display_name text, p_time_zone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_shown text := regexp_replace(trim(coalesce(p_display_name, '')), '\s+', ' ', 'g');
  v_house uuid;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  if char_length(v_name) not between 1 and 60 then raise exception 'house:invalid_name'; end if;
  if char_length(v_shown) not between 1 and 40 then raise exception 'house:invalid_display_name'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names t where t.name = p_time_zone) then
    raise exception 'house:invalid_time_zone';
  end if;
  if exists (select 1 from public.house_members m where m.user_id = v_uid and m.status = 'active') then
    raise exception 'house:has_house';
  end if;

  insert into public.houses (name, time_zone, created_by) values (v_name, p_time_zone, v_uid) returning id into v_house;
  insert into public.house_members (house_id, user_id, display_name, role) values (v_house, v_uid, v_shown, 'admin');
  insert into public.house_events (house_id, actor_id, kind) values (v_house, v_uid, 'house_created');
  return public.house__state(v_uid);
exception
  -- Corrida com outra criação ou aceite: a transação inteira é desfeita, sem casa órfã.
  when unique_violation then raise exception 'house:has_house';
end;
$$;

create or replace function public.house_invite_create(p_email text)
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
  v_capacity integer;
  v_target text := lower(trim(coalesce(p_email, '')));
  v_id uuid;
  v_token text;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  select m.house_id, m.role, h.capacity into v_house, v_role, v_capacity
  from public.house_members m
  join public.houses h on h.id = m.house_id and h.status = 'active'
  where m.user_id = v_uid and m.status = 'active'
  for update of h;
  if v_house is null then raise exception 'house:no_house'; end if;
  if v_role <> 'admin' then raise exception 'house:not_admin'; end if;

  if char_length(v_target) > 254 or v_target !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'house:invalid_email';
  end if;
  if v_target = v_email then raise exception 'house:self_invite'; end if;
  if exists (
    select 1 from public.house_members m join auth.users u on u.id = m.user_id
    where m.house_id = v_house and m.status = 'active' and lower(trim(u.email)) = v_target
  ) then
    raise exception 'house:already_member';
  end if;

  perform public.house__expire();
  if exists (select 1 from public.house_invites i where i.house_id = v_house and i.email = v_target and i.status = 'pending') then
    raise exception 'house:invite_pending';
  end if;
  if (select count(*) from public.house_members m where m.house_id = v_house and m.status = 'active') >= v_capacity then
    raise exception 'house:house_full';
  end if;
  if (select count(*) from public.house_invites i where i.house_id = v_house and i.created_at > now() - interval '1 day') >= 10 then
    raise exception 'house:rate_limited';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.house_invites (house_id, email, invited_by, token_digest, expires_at)
  values (v_house, v_target, v_uid, encode(extensions.digest(v_token, 'sha256'), 'hex'), now() + interval '7 days')
  returning id into v_id;
  insert into public.house_invite_deliveries (invite_id, invite_version) values (v_id, 1);
  insert into public.house_events (house_id, actor_id, kind, subject_id) values (v_house, v_uid, 'invite_created', v_id);
  return jsonb_build_object('invite', public.house__invite_json(v_id), 'token', v_token);
exception
  when unique_violation then raise exception 'house:invite_pending';
end;
$$;

create or replace function public.house_invite_rotate(p_invite_id uuid)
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
  v_capacity integer;
  v_invite public.house_invites;
  v_token text;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  select m.house_id, m.role, h.capacity into v_house, v_role, v_capacity
  from public.house_members m
  join public.houses h on h.id = m.house_id and h.status = 'active'
  where m.user_id = v_uid and m.status = 'active'
  for update of h;
  if v_house is null then raise exception 'house:no_house'; end if;
  if v_role <> 'admin' then raise exception 'house:not_admin'; end if;

  perform public.house__expire();
  select * into v_invite from public.house_invites i where i.id = p_invite_id and i.house_id = v_house for update;
  if not found then raise exception 'house:invite_not_found'; end if;
  if v_invite.status = 'accepted' then raise exception 'house:invite_used'; end if;
  if v_invite.status = 'declined' then raise exception 'house:invite_declined'; end if;
  if v_invite.status = 'revoked' then raise exception 'house:invite_revoked'; end if;
  if coalesce(v_invite.rotated_at, v_invite.created_at) > now() - interval '60 seconds' then
    raise exception 'house:rate_limited';
  end if;
  if (select count(*) from public.house_members m where m.house_id = v_house and m.status = 'active') >= v_capacity then
    raise exception 'house:house_full';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  update public.house_invites
  set version = version + 1, status = 'pending', rotated_at = now(), updated_at = now(),
      expires_at = now() + interval '7 days', token_digest = encode(extensions.digest(v_token, 'sha256'), 'hex')
  where id = p_invite_id;
  insert into public.house_invite_deliveries (invite_id, invite_version) values (p_invite_id, v_invite.version + 1);
  insert into public.house_events (house_id, actor_id, kind, subject_id) values (v_house, v_uid, 'invite_rotated', p_invite_id);
  return jsonb_build_object('invite', public.house__invite_json(p_invite_id), 'token', v_token);
exception
  when unique_violation then raise exception 'house:invite_pending';
end;
$$;

create or replace function public.house_invite_cancel(p_invite_id uuid)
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
  v_status text;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  select m.house_id, m.role into v_house, v_role
  from public.house_members m
  join public.houses h on h.id = m.house_id and h.status = 'active'
  where m.user_id = v_uid and m.status = 'active';
  if v_house is null then raise exception 'house:no_house'; end if;
  if v_role <> 'admin' then raise exception 'house:not_admin'; end if;

  perform public.house__expire();
  select i.status into v_status from public.house_invites i where i.id = p_invite_id and i.house_id = v_house for update;
  if not found then raise exception 'house:invite_not_found'; end if;
  if v_status = 'revoked' then return; end if;
  if v_status = 'accepted' then raise exception 'house:invite_used'; end if;
  update public.house_invites set status = 'revoked', updated_at = now() where id = p_invite_id;
  insert into public.house_events (house_id, actor_id, kind, subject_id) values (v_house, v_uid, 'invite_revoked', p_invite_id);
end;
$$;

create or replace function public.house_invites_received()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  perform public.house__expire();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', i.id, 'houseName', h.name,
             'inviterName', coalesce(m.display_name, 'Alguém'), 'expiresAt', i.expires_at) order by i.created_at)
    from public.house_invites i
    join public.houses h on h.id = i.house_id and h.status = 'active'
    left join public.house_members m on m.house_id = i.house_id and m.user_id = i.invited_by
    where i.email = v_email and i.status = 'pending'), '[]'::jsonb);
end;
$$;

-- Apenas lê. Abrir o link, pré-carregar ou um scanner de e-mail não consomem o convite.
create or replace function public.house_invite_preview(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_result jsonb;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  perform public.house__expire();
  select jsonb_build_object(
    'inviteId', i.id, 'houseName', h.name, 'inviterName', coalesce(m.display_name, 'Alguém'),
    'expiresAt', i.expires_at,
    'status', case when h.status = 'closed' and i.status = 'pending' then 'revoked' else i.status end,
    'forYou', i.email = v_email,
    'emailHint', left(split_part(i.email, '@', 1), 1) || '***@' || split_part(i.email, '@', 2))
  into v_result
  from public.house_invites i
  join public.houses h on h.id = i.house_id
  left join public.house_members m on m.house_id = i.house_id and m.user_id = i.invited_by
  where i.token_digest = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if v_result is null then raise exception 'house:invite_not_found'; end if;
  return v_result;
end;
$$;

create or replace function public.house_invite_accept(p_invite_id uuid, p_display_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_shown text := regexp_replace(trim(coalesce(p_display_name, '')), '\s+', ' ', 'g');
  v_invite public.house_invites;
  v_house public.houses;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  if char_length(v_shown) not between 1 and 40 then raise exception 'house:invalid_display_name'; end if;
  perform public.house__expire();

  -- Só a identidade destinatária encontra o convite; para as demais ele não existe.
  select * into v_invite from public.house_invites i where i.id = p_invite_id and i.email = v_email for update;
  if not found then raise exception 'house:invite_not_found'; end if;
  -- Serializa aceites da mesma casa: a capacidade vale sob concorrência.
  select * into v_house from public.houses h where h.id = v_invite.house_id for update;

  if v_invite.status = 'accepted' then
    if v_invite.accepted_by = v_uid and exists (
      select 1 from public.house_members m where m.house_id = v_house.id and m.user_id = v_uid and m.status = 'active'
    ) then
      return public.house__state(v_uid);
    end if;
    raise exception 'house:invite_used';
  end if;
  if v_invite.status = 'declined' then raise exception 'house:invite_declined'; end if;
  if v_invite.status = 'revoked' then raise exception 'house:invite_revoked'; end if;
  if v_invite.status = 'expired' then raise exception 'house:invite_expired'; end if;
  if v_house.status <> 'active' then raise exception 'house:house_closed'; end if;
  if not exists (
    select 1 from public.house_members m
    where m.house_id = v_house.id and m.user_id = v_invite.invited_by and m.status = 'active' and m.role = 'admin'
  ) then
    raise exception 'house:invite_revoked';
  end if;
  if exists (select 1 from public.house_members m where m.user_id = v_uid and m.status = 'active') then
    raise exception 'house:has_house';
  end if;
  if (select count(*) from public.house_members m where m.house_id = v_house.id and m.status = 'active') >= v_house.capacity then
    raise exception 'house:house_full';
  end if;

  insert into public.house_members (house_id, user_id, display_name, role)
  values (v_house.id, v_uid, v_shown, 'member')
  on conflict (house_id, user_id) do update
    set status = 'active', role = 'member', display_name = excluded.display_name, joined_at = now(), left_at = null;
  update public.house_invites set status = 'accepted', accepted_by = v_uid, responded_at = now(), updated_at = now()
  where id = v_invite.id;
  insert into public.house_events (house_id, actor_id, kind, subject_id) values (v_house.id, v_uid, 'member_joined', v_invite.id);
  return public.house__state(v_uid);
exception
  when unique_violation then raise exception 'house:has_house';
end;
$$;

create or replace function public.house_invite_decline(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_invite public.house_invites;
begin
  select o_uid, o_email into v_uid, v_email from public.house__identity();
  perform public.house__expire();
  select * into v_invite from public.house_invites i where i.id = p_invite_id and i.email = v_email for update;
  if not found then raise exception 'house:invite_not_found'; end if;
  if v_invite.status = 'declined' then return; end if;
  if v_invite.status = 'expired' then raise exception 'house:invite_expired'; end if;
  if v_invite.status = 'revoked' then raise exception 'house:invite_revoked'; end if;
  if v_invite.status = 'accepted' then raise exception 'house:invite_used'; end if;
  update public.house_invites set status = 'declined', responded_at = now(), updated_at = now() where id = p_invite_id;
  insert into public.house_events (house_id, actor_id, kind, subject_id) values (v_invite.house_id, v_uid, 'invite_declined', p_invite_id);
end;
$$;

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

revoke execute on function public.house__identity(), public.house__expire(), public.house__invite_json(uuid),
  public.house__state(uuid) from public, anon, authenticated;

revoke execute on function public.house_get_state(), public.house_create(text, text, text),
  public.house_invite_create(text), public.house_invite_rotate(uuid), public.house_invite_cancel(uuid),
  public.house_invites_received(), public.house_invite_preview(text), public.house_invite_accept(uuid, text),
  public.house_invite_decline(uuid), public.house_leave() from public, anon;

grant execute on function public.house_get_state(), public.house_create(text, text, text),
  public.house_invite_create(text), public.house_invite_rotate(uuid), public.house_invite_cancel(uuid),
  public.house_invites_received(), public.house_invite_preview(text), public.house_invite_accept(uuid, text),
  public.house_invite_decline(uuid), public.house_leave() to authenticated;
