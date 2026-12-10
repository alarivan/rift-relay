-- Card battler shares rift.ranks. Battle rooms are stored as 'battle-global' / 'battle-<12 alnum>';
-- the public RPCs take the logical room ('global' / '<12 alnum>') and add the prefix themselves.
alter table rift.ranks drop constraint ranks_room_check, drop constraint ranks_score_check;
alter table rift.ranks add constraint ranks_room_score_check check (
  (room = 'global' or room ~ '^[a-z0-9]{12}$') and score between -20 and 156
  or (room = 'battle-global' or room ~ '^battle-[a-z0-9]{12}$') and score between 0 and 1000
);

create function public.battle_board(p_room text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with today as (select (statement_timestamp() at time zone 'utc')::date as day),
  ranked as (
    select r.id, r.pilot, r.score, r.banked_at
    from rift.ranks r, today
    where r.day = today.day and r.room = 'battle-' || p_room and p_room ~ '^(global|[a-z0-9]{12})$'
    order by r.score desc, r.banked_at, r.id
    limit 20
  )
  select jsonb_build_object('day', today.day, 'runs', coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'pilot', pilot, 'score', score) order by score desc, banked_at, id)
    from ranked
  ), '[]'::jsonb)) from today;
$$;
revoke all on function public.battle_board(text) from public;
grant execute on function public.battle_board(text) to anon, authenticated;

create function public.battle_bank(p_id uuid, p_pilot_id uuid, p_day date, p_room text, p_pilot text, p_score integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_day is distinct from (statement_timestamp() at time zone 'utc')::date then
    raise exception 'The daily board has reset.' using errcode = '22023';
  end if;
  if p_room !~ '^(global|[a-z0-9]{12})$' then
    raise exception 'Invalid battle room.' using errcode = '22P02';
  end if;
  insert into rift.ranks as r (day, room, pilot_id, id, pilot, score)
    select p_day, target, p_pilot_id, p_id, p_pilot, p_score
    from (select 'battle-global' as target union select 'battle-' || p_room) as rooms order by target
  on conflict (day, room, pilot_id) do update
    set id = excluded.id, pilot = excluded.pilot, score = excluded.score, banked_at = excluded.banked_at
    where r.score < excluded.score;
end;
$$;
revoke all on function public.battle_bank(uuid, uuid, date, text, text, integer) from public, anon, authenticated;
grant execute on function public.battle_bank(uuid, uuid, date, text, text, integer) to service_role;

create policy "Battle pilots can receive leaderboard updates"
on realtime.messages for select to authenticated
using (extension = 'broadcast' and (select realtime.topic()) ~ '^rift:[0-9]{4}-[0-9]{2}-[0-9]{2}:battle-(global|[a-z0-9]{12})$');

-- Replays now carry up to 160 compact actions.
update storage.buckets set file_size_limit = 4096 where id = 'rift-replays';

-- Postcards: friend rooms only, like the route game; objects live under 'battle-<room>/<id>'.
create function rift.battle_yesterday(p_room text)
returns rift.ranks language sql stable set search_path = '' as $$
  select r.* from rift.ranks r
  where r.day = (statement_timestamp() at time zone 'utc')::date - 1
    and r.room = 'battle-' || p_room and p_room ~ '^[a-z0-9]{12}$'
  order by r.score desc, r.banked_at, r.id limit 1;
$$;

create function public.battle_postcard(p_room text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'pilot', r.pilot, 'can_post', coalesce(r.pilot_id = auth.uid(), false),
    'path', o.name, 'type', o.metadata->>'mimetype'
  )
  from rift.battle_yesterday(p_room) r
  left join storage.objects o on o.bucket_id = 'rift-postcards' and o.name = 'battle-' || p_room || '/' || r.id
  where r.id is not null;
$$;
revoke all on function public.battle_postcard(text) from public;
grant execute on function public.battle_postcard(text) to anon, authenticated;

create function public.battle_postcard_target(p_room text, p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select 'battle-' || p_room || '/' || r.id from rift.battle_yesterday(p_room) r where r.pilot_id = p_user;
$$;
revoke all on function public.battle_postcard_target(text, uuid) from public, anon, authenticated;
grant execute on function public.battle_postcard_target(text, uuid) to service_role;
