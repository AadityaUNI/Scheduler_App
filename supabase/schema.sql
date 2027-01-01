-- Study Tracker: Group Study Timer schema
-- Run once in the Supabase SQL Editor (or applied via Supabase MCP).

create table if not exists public.study_groups (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 48),
  invite_code text not null unique,
  created_at timestamptz not null default pg_catalog.now()
);

create table if not exists public.study_members (
  group_id uuid not null references public.study_groups(id) on delete cascade,
  user_id text not null check (char_length(user_id) between 1 and 80),
  member_secret text not null check (char_length(member_secret) between 16 and 128),
  display_name text not null check (char_length(trim(display_name)) between 1 and 32),
  study_day text not null check (study_day ~ '^\d{4}-\d{2}-\d{2}$'),
  accumulated_seconds integer not null default 0 check (accumulated_seconds between 0 and 86400),
  status text not null default 'idle' check (status in ('idle', 'studying', 'break')),
  started_at timestamptz null,
  subject text not null default '' check (char_length(subject) <= 60),
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (group_id, user_id)
);

create index if not exists study_members_user_id_idx
  on public.study_members (user_id);

create table if not exists public.study_member_daily_logs (
  group_id uuid not null references public.study_groups(id) on delete cascade,
  user_id text not null check (char_length(user_id) between 1 and 80),
  study_day text not null check (study_day ~ '^\d{4}-\d{2}-\d{2}$'),
  accumulated_seconds integer not null default 0 check (accumulated_seconds between 0 and 86400),
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (group_id, user_id, study_day),
  foreign key (group_id, user_id) references public.study_members(group_id, user_id) on delete cascade
);

create index if not exists study_member_daily_logs_group_day_idx
  on public.study_member_daily_logs (group_id, study_day);

-- Lock down direct table access; all client calls go through the verified RPCs below.
alter table public.study_groups enable row level security;
alter table public.study_members enable row level security;
alter table public.study_member_daily_logs enable row level security;

revoke all on table public.study_groups from public, anon, authenticated;
revoke all on table public.study_members from public, anon, authenticated;
revoke all on table public.study_member_daily_logs from public, anon, authenticated;

-- Helper: create a new group and add the creator as its first member.
create or replace function public.create_study_group(
  p_name text,
  p_user_id text,
  p_secret text,
  p_display_name text,
  p_study_day text,
  p_accumulated_seconds integer default 0,
  p_status text default 'idle',
  p_started_at timestamptz default null,
  p_subject text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_display text := trim(coalesce(p_display_name, ''));
  v_subject text := left(trim(coalesce(p_subject, '')), 60);
  v_status text := case when p_status in ('idle', 'studying', 'break') then p_status else 'idle' end;
  v_seconds integer := greatest(0, least(86400, coalesce(p_accumulated_seconds, 0)));
  v_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_bytes bytea;
  v_code text;
  v_group_id uuid;
  v_attempt integer := 0;
begin
  if char_length(v_name) < 1 or char_length(v_name) > 48 then
    raise exception 'Group name must be between 1 and 48 characters.';
  end if;
  if char_length(v_display) < 1 or char_length(v_display) > 32 then
    raise exception 'Display name must be between 1 and 32 characters.';
  end if;
  if char_length(coalesce(p_user_id, '')) < 1 or char_length(coalesce(p_secret, '')) < 16 then
    raise exception 'Invalid member credentials.';
  end if;
  if coalesce(p_study_day, '') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Invalid study day.';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_bytes := pg_catalog.decode(pg_catalog.md5(pg_catalog.gen_random_uuid()::text), 'hex');
    v_code :=
      substr(v_alphabet, 1 + (get_byte(v_bytes, 0) % 31), 1) ||
      substr(v_alphabet, 1 + (get_byte(v_bytes, 1) % 31), 1) ||
      substr(v_alphabet, 1 + (get_byte(v_bytes, 2) % 31), 1) || '-' ||
      substr(v_alphabet, 1 + (get_byte(v_bytes, 3) % 31), 1) ||
      substr(v_alphabet, 1 + (get_byte(v_bytes, 4) % 31), 1) ||
      substr(v_alphabet, 1 + (get_byte(v_bytes, 5) % 31), 1);

    begin
      insert into public.study_groups (name, invite_code)
      values (v_name, v_code)
      returning id into v_group_id;
      exit;
    exception when unique_violation then
      if v_attempt >= 12 then
        raise exception 'Could not generate a unique invite code. Please try again.';
      end if;
    end;
  end loop;

  insert into public.study_members (
    group_id, user_id, member_secret, display_name, study_day,
    accumulated_seconds, status, started_at, subject, updated_at
  ) values (
    v_group_id, p_user_id, p_secret, v_display, p_study_day,
    v_seconds, v_status, case when v_status = 'studying' then p_started_at else null end,
    v_subject, pg_catalog.now()
  );

  insert into public.study_member_daily_logs (
    group_id, user_id, study_day, accumulated_seconds, updated_at
  ) values (
    v_group_id, p_user_id, p_study_day, v_seconds, pg_catalog.now()
  )
  on conflict (group_id, user_id, study_day) do update set
    accumulated_seconds = excluded.accumulated_seconds,
    updated_at = pg_catalog.now();

  return jsonb_build_object(
    'id', v_group_id,
    'name', v_name,
    'invite_code', v_code
  );
end;
$$;

-- Join an existing group by its invite code (hyphens and case ignored).
create or replace function public.join_study_group(
  p_invite_code text,
  p_user_id text,
  p_secret text,
  p_display_name text,
  p_study_day text,
  p_accumulated_seconds integer default 0,
  p_status text default 'idle',
  p_started_at timestamptz default null,
  p_subject text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_code text := upper(regexp_replace(coalesce(p_invite_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_display text := trim(coalesce(p_display_name, ''));
  v_subject text := left(trim(coalesce(p_subject, '')), 60);
  v_status text := case when p_status in ('idle', 'studying', 'break') then p_status else 'idle' end;
  v_seconds integer := greatest(0, least(86400, coalesce(p_accumulated_seconds, 0)));
  v_group public.study_groups%rowtype;
  v_existing_secret text;
begin
  if char_length(v_clean_code) < 4 then
    raise exception 'Enter a valid invite code.';
  end if;
  if char_length(v_display) < 1 or char_length(v_display) > 32 then
    raise exception 'Display name must be between 1 and 32 characters.';
  end if;
  if char_length(coalesce(p_user_id, '')) < 1 or char_length(coalesce(p_secret, '')) < 16 then
    raise exception 'Invalid member credentials.';
  end if;
  if coalesce(p_study_day, '') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Invalid study day.';
  end if;

  select * into v_group
  from public.study_groups
  where replace(upper(invite_code), '-', '') = v_clean_code
  limit 1;

  if not found then
    raise exception 'No study group found for that invite code.';
  end if;

  select member_secret into v_existing_secret
  from public.study_members
  where group_id = v_group.id and user_id = p_user_id;

  if found and v_existing_secret <> p_secret then
    raise exception 'Member verification failed.';
  end if;

  insert into public.study_members (
    group_id, user_id, member_secret, display_name, study_day,
    accumulated_seconds, status, started_at, subject, updated_at
  ) values (
    v_group.id, p_user_id, p_secret, v_display, p_study_day,
    v_seconds, v_status, case when v_status = 'studying' then p_started_at else null end,
    v_subject, pg_catalog.now()
  )
  on conflict (group_id, user_id) do update set
    display_name = excluded.display_name,
    study_day = excluded.study_day,
    accumulated_seconds = excluded.accumulated_seconds,
    status = excluded.status,
    started_at = excluded.started_at,
    subject = excluded.subject,
    updated_at = pg_catalog.now();

  insert into public.study_member_daily_logs (
    group_id, user_id, study_day, accumulated_seconds, updated_at
  ) values (
    v_group.id, p_user_id, p_study_day, v_seconds, pg_catalog.now()
  )
  on conflict (group_id, user_id, study_day) do update set
    accumulated_seconds = excluded.accumulated_seconds,
    updated_at = pg_catalog.now();

  return jsonb_build_object(
    'id', v_group.id,
    'name', v_group.name,
    'invite_code', v_group.invite_code
  );
end;
$$;

-- Sync the caller's live timer status across all joined groups in one call.
create or replace function public.sync_study_status(
  p_user_id text,
  p_secret text,
  p_display_name text,
  p_study_day text,
  p_accumulated_seconds integer default 0,
  p_status text default 'idle',
  p_started_at timestamptz default null,
  p_subject text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_display text := trim(coalesce(p_display_name, ''));
  v_subject text := left(trim(coalesce(p_subject, '')), 60);
  v_status text := case when p_status in ('idle', 'studying', 'break') then p_status else 'idle' end;
  v_seconds integer := greatest(0, least(86400, coalesce(p_accumulated_seconds, 0)));
  v_count integer;
begin
  if char_length(v_display) < 1 or char_length(v_display) > 32 then
    raise exception 'Display name must be between 1 and 32 characters.';
  end if;
  if coalesce(p_study_day, '') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Invalid study day.';
  end if;

  update public.study_members
  set
    display_name = v_display,
    study_day = p_study_day,
    accumulated_seconds = v_seconds,
    status = v_status,
    started_at = case when v_status = 'studying' then p_started_at else null end,
    subject = v_subject,
    updated_at = pg_catalog.now()
  where user_id = p_user_id and member_secret = p_secret;

  get diagnostics v_count = row_count;

  if v_count > 0 then
    insert into public.study_member_daily_logs (
      group_id, user_id, study_day, accumulated_seconds, updated_at
    )
    select
      m.group_id,
      m.user_id,
      p_study_day,
      v_seconds,
      pg_catalog.now()
    from public.study_members m
    where m.user_id = p_user_id and m.member_secret = p_secret
    on conflict (group_id, user_id, study_day) do update set
      accumulated_seconds = excluded.accumulated_seconds,
      updated_at = pg_catalog.now();
  end if;

  return jsonb_build_object('updated', v_count);
end;
$$;

-- Sync up to 90 historical daily totals across all joined groups in one call.
create or replace function public.sync_study_history(
  p_user_id text,
  p_secret text,
  p_logs jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
begin
  if char_length(coalesce(p_user_id, '')) < 1 or char_length(coalesce(p_user_id, '')) > 80
     or char_length(coalesce(p_secret, '')) < 16 or char_length(coalesce(p_secret, '')) > 128 then
    raise exception 'Invalid member credentials.';
  end if;
  if jsonb_typeof(coalesce(p_logs, '[]'::jsonb)) <> 'array' then
    raise exception 'Invalid logs payload.';
  end if;

  with raw_logs as (
    select elem, ord
    from jsonb_array_elements(coalesce(p_logs, '[]'::jsonb)) with ordinality as t(elem, ord)
    where ord <= 90
  ),
  valid_logs as (
    select distinct on (elem->>'study_day')
      elem->>'study_day' as study_day,
      greatest(
        0::numeric,
        least(86400::numeric, floor((elem->>'accumulated_seconds')::numeric))
      )::integer as accumulated_seconds
    from raw_logs
    where jsonb_typeof(elem) = 'object'
      and coalesce(elem->>'study_day', '') ~ '^\d{4}-\d{2}-\d{2}$'
      and jsonb_typeof(elem->'accumulated_seconds') = 'number'
    order by elem->>'study_day', ord desc
  ),
  upserted as (
    insert into public.study_member_daily_logs (
      group_id, user_id, study_day, accumulated_seconds, updated_at
    )
    select
      m.group_id,
      m.user_id,
      l.study_day,
      l.accumulated_seconds,
      pg_catalog.now()
    from public.study_members m
    cross join valid_logs l
    where m.user_id = p_user_id and m.member_secret = p_secret
    on conflict (group_id, user_id, study_day) do update set
      accumulated_seconds = excluded.accumulated_seconds,
      updated_at = pg_catalog.now()
    returning 1
  )
  select count(*)::integer into v_count from upserted;

  return jsonb_build_object('synced', v_count);
end;
$$;

-- List all groups the caller belongs to, with member and active studying counts.
create or replace function public.get_my_groups(
  p_user_id text,
  p_secret text,
  p_study_day text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', g.id,
        'name', g.name,
        'invite_code', g.invite_code,
        'member_count', (
          select count(*)::integer from public.study_members m2 where m2.group_id = g.id
        ),
        'studying_count', (
          select count(*)::integer from public.study_members m3
          where m3.group_id = g.id and m3.study_day = p_study_day and m3.status = 'studying'
        )
      )
      order by g.created_at asc
    ),
    '[]'::jsonb
  )
  from public.study_groups g
  join public.study_members me
    on me.group_id = g.id
   and me.user_id = p_user_id
   and me.member_secret = p_secret;
$$;

-- Fetch a group's live leaderboard (only accessible to verified members of that group).
create or replace function public.get_group_board(
  p_group_id uuid,
  p_user_id text,
  p_secret text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group public.study_groups%rowtype;
  v_members jsonb;
begin
  if not exists (
    select 1 from public.study_members
    where group_id = p_group_id and user_id = p_user_id and member_secret = p_secret
  ) then
    raise exception 'You are not a member of this group.';
  end if;

  select * into v_group from public.study_groups where id = p_group_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'user_id', m.user_id,
        'display_name', m.display_name,
        'study_day', m.study_day,
        'accumulated_seconds', m.accumulated_seconds,
        'status', m.status,
        'started_at', m.started_at,
        'subject', m.subject,
        'updated_at', m.updated_at
      )
      order by m.display_name asc
    ),
    '[]'::jsonb
  )
  into v_members
  from public.study_members m
  where m.group_id = p_group_id;

  return jsonb_build_object(
    'group', jsonb_build_object(
      'id', v_group.id,
      'name', v_group.name,
      'invite_code', v_group.invite_code
    ),
    'members', v_members
  );
end;
$$;

-- Fetch a group's weekly daily-log board (only accessible to verified members of that group).
create or replace function public.get_group_weekly_board(
  p_group_id uuid,
  p_user_id text,
  p_secret text,
  p_week_start text,
  p_week_end text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group public.study_groups%rowtype;
  v_members jsonb;
  v_logs jsonb;
begin
  if coalesce(p_week_start, '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(p_week_end, '') !~ '^\d{4}-\d{2}-\d{2}$'
     or p_week_start > p_week_end then
    raise exception 'Invalid week range.';
  end if;

  if not exists (
    select 1 from public.study_members
    where group_id = p_group_id and user_id = p_user_id and member_secret = p_secret
  ) then
    raise exception 'You are not a member of this group.';
  end if;

  select * into v_group from public.study_groups where id = p_group_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'user_id', m.user_id,
        'display_name', m.display_name,
        'study_day', m.study_day,
        'accumulated_seconds', m.accumulated_seconds,
        'status', m.status,
        'started_at', m.started_at,
        'subject', m.subject,
        'updated_at', m.updated_at
      )
      order by m.display_name asc
    ),
    '[]'::jsonb
  )
  into v_members
  from public.study_members m
  where m.group_id = p_group_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'user_id', l.user_id,
        'study_day', l.study_day,
        'accumulated_seconds', l.accumulated_seconds
      )
      order by l.study_day asc, l.user_id asc
    ),
    '[]'::jsonb
  )
  into v_logs
  from public.study_member_daily_logs l
  where l.group_id = p_group_id
    and l.study_day >= p_week_start
    and l.study_day <= p_week_end;

  return jsonb_build_object(
    'group', jsonb_build_object(
      'id', v_group.id,
      'name', v_group.name,
      'invite_code', v_group.invite_code
    ),
    'week_start', p_week_start,
    'week_end', p_week_end,
    'members', v_members,
    'logs', v_logs
  );
end;
$$;

-- Leave a group (deletes the group automatically if the last member leaves).
create or replace function public.leave_study_group(
  p_group_id uuid,
  p_user_id text,
  p_secret text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.study_members
  where group_id = p_group_id and user_id = p_user_id and member_secret = p_secret;

  if not exists (select 1 from public.study_members where group_id = p_group_id) then
    delete from public.study_groups where id = p_group_id;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.create_study_group(text, text, text, text, text, integer, text, timestamptz, text) from public;
revoke all on function public.join_study_group(text, text, text, text, text, integer, text, timestamptz, text) from public;
revoke all on function public.sync_study_status(text, text, text, text, integer, text, timestamptz, text) from public;
revoke all on function public.sync_study_history(text, text, jsonb) from public;
revoke all on function public.get_my_groups(text, text, text) from public;
revoke all on function public.get_group_board(uuid, text, text) from public;
revoke all on function public.get_group_weekly_board(uuid, text, text, text, text) from public;
revoke all on function public.leave_study_group(uuid, text, text) from public;

grant execute on function public.create_study_group(text, text, text, text, text, integer, text, timestamptz, text) to anon, authenticated;
grant execute on function public.join_study_group(text, text, text, text, text, integer, text, timestamptz, text) to anon, authenticated;
grant execute on function public.sync_study_status(text, text, text, text, integer, text, timestamptz, text) to anon, authenticated;
grant execute on function public.sync_study_history(text, text, jsonb) to anon, authenticated;
grant execute on function public.get_my_groups(text, text, text) to anon, authenticated;
grant execute on function public.get_group_board(uuid, text, text) to anon, authenticated;
grant execute on function public.get_group_weekly_board(uuid, text, text, text, text) to anon, authenticated;
grant execute on function public.leave_study_group(uuid, text, text) to anon, authenticated;

-- Idempotent backfill from existing member snapshots.
insert into public.study_member_daily_logs (group_id, user_id, study_day, accumulated_seconds, updated_at)
select group_id, user_id, study_day, accumulated_seconds, updated_at
from public.study_members
on conflict (group_id, user_id, study_day) do nothing;
