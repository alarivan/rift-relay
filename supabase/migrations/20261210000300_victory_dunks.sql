create table rift.dunks (
  day date not null,
  room text not null check (room ~ '^[a-z0-9]{12}$'),
  pilot_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  message text not null check (char_length(message) <= 180),
  has_video boolean not null,
  check (message <> '' or has_video),
  primary key (day, room, pilot_id)
);
alter table rift.dunks enable row level security;

create function rift.battle_leader(p_room text, p_day date)
returns rift.ranks language sql stable set search_path = '' as $$
  select r.* from rift.ranks r
  where r.day = p_day and r.room = 'battle-' || p_room and p_room ~ '^[a-z0-9]{12}$'
  order by r.score desc, r.banked_at, r.id limit 1;
$$;

create function public.battle_dunk(p_room text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with today as (select (statement_timestamp() at time zone 'utc')::date as day)
  select jsonb_build_object(
    'day', today.day, 'leader', r.pilot,
    'can_post', coalesce(r.pilot_id = auth.uid(), false) and d.id is null,
    'message', d.message,
    'video_path', case when d.has_video then 'dunks/' || p_room || '/' || d.id end
  )
  from today
  left join lateral rift.battle_leader(p_room, today.day) r on true
  left join rift.dunks d on d.day = today.day and d.room = p_room and d.pilot_id = r.pilot_id;
$$;
revoke all on function public.battle_dunk(text) from public;
grant execute on function public.battle_dunk(text) to anon, authenticated;

-- Both the first and final checks use the exact ranking tie-breaker.
create function public.battle_dunk_check(p_room text, p_day date, p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when p_day is distinct from (statement_timestamp() at time zone 'utc')::date then 'day'
    when (select pilot_id from rift.battle_leader(p_room, p_day)) is distinct from p_user then 'not-first'
    when exists (select 1 from rift.dunks d where d.day = p_day and d.room = p_room and d.pilot_id = p_user) then 'already'
    else 'ok'
  end;
$$;
revoke all on function public.battle_dunk_check(text, date, uuid) from public, anon, authenticated;
grant execute on function public.battle_dunk_check(text, date, uuid) to service_role;

create function public.battle_dunk_publish(p_room text, p_day date, p_user uuid, p_id uuid, p_message text, p_has_video boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare eligibility text;
begin
  perform pg_advisory_xact_lock(hashtextextended('battle-dunk:' || p_day || ':' || p_room, 0));
  eligibility := public.battle_dunk_check(p_room, p_day, p_user);
  if eligibility <> 'ok' then return eligibility; end if;
  insert into rift.dunks (day, room, pilot_id, id, message, has_video)
    values (p_day, p_room, p_user, p_id, p_message, p_has_video);
  perform realtime.send('{}'::jsonb, 'dunk', 'rift:' || p_day || ':battle-' || p_room, true);
  return 'ok';
end;
$$;
revoke all on function public.battle_dunk_publish(text, date, uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.battle_dunk_publish(text, date, uuid, uuid, text, boolean) to service_role;

-- Serialize friend-room score changes with dunk publication, so eligibility
-- cannot change between the final check and a dunk being committed.
create or replace function public.battle_bank(p_id uuid, p_pilot_id uuid, p_day date, p_room text, p_pilot text, p_score integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_day is distinct from (statement_timestamp() at time zone 'utc')::date then
    raise exception 'The daily board has reset.' using errcode = '22023';
  end if;
  if p_room is null or p_room !~ '^(global|[a-z0-9]{12})$' then
    raise exception 'Invalid battle room.' using errcode = '22P02';
  end if;
  if p_room <> 'global' then
    perform pg_advisory_xact_lock(hashtextextended('battle-dunk:' || p_day || ':' || p_room, 0));
  end if;
  insert into rift.ranks as r (day, room, pilot_id, id, pilot, score)
    select p_day, target, p_pilot_id, p_id, p_pilot, p_score
    from (select 'battle-global' as target union select 'battle-' || p_room) as rooms order by target
  on conflict (day, room, pilot_id) do update
    set id = excluded.id, pilot = excluded.pilot, score = excluded.score, banked_at = excluded.banked_at
    where r.score < excluded.score;
end;
$$;
