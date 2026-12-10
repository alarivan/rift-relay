create schema if not exists rift;

create table rift.ranks (
  day date not null,
  room text not null check (room = 'global' or room ~ '^[a-z0-9]{12}$'),
  pilot_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  pilot text not null check (char_length(pilot) between 1 and 20),
  score integer not null check (score between -20 and 156),
  banked_at timestamptz not null default clock_timestamp(),
  primary key (day, room, pilot_id)
);
create index rift_daily_order on rift.ranks (day, room, score desc, banked_at, id);
alter table rift.ranks enable row level security;

create function public.rift_board(p_room text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with today as (select (statement_timestamp() at time zone 'utc')::date as day),
  ranked as (
    select r.id, r.pilot, r.score, r.banked_at
    from rift.ranks r, today
    where r.day = today.day and r.room = p_room
    order by r.score desc, r.banked_at, r.id
    limit 20
  )
  select jsonb_build_object('day', today.day, 'runs', coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'pilot', pilot, 'score', score) order by score desc, banked_at, id)
    from ranked
  ), '[]'::jsonb)) from today;
$$;
revoke all on function public.rift_board(text) from public;
grant execute on function public.rift_board(text) to anon, authenticated;

create function public.rift_bank(p_id uuid, p_pilot_id uuid, p_day date, p_room text, p_pilot text, p_score integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_day is distinct from (statement_timestamp() at time zone 'utc')::date then
    raise exception 'The daily board has reset.' using errcode = '22023';
  end if;
  insert into rift.ranks as r (day, room, pilot_id, id, pilot, score)
    select p_day, target, p_pilot_id, p_id, p_pilot, p_score
    from (select 'global' as target union select p_room) as rooms order by target
  on conflict (day, room, pilot_id) do update
    set id = excluded.id, pilot = excluded.pilot, score = excluded.score, banked_at = excluded.banked_at
    where r.score < excluded.score;
end;
$$;
revoke all on function public.rift_bank(uuid, uuid, date, text, text, integer) from public, anon, authenticated;
grant execute on function public.rift_bank(uuid, uuid, date, text, text, integer) to service_role;

create function rift.notify_rank()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'rank', 'rift:' || new.day || ':' || new.room, true);
  return null;
end;
$$;
create trigger rift_notify_rank after insert or update on rift.ranks
for each row execute function rift.notify_rank();

create policy "Rift pilots can receive leaderboard updates"
on realtime.messages for select to authenticated
using (extension = 'broadcast' and (select realtime.topic()) ~ '^rift:[0-9]{4}-[0-9]{2}-[0-9]{2}:(global|[a-z0-9]{12})$');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rift-replays', 'rift-replays', true, 2048, array['application/json']);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rift-postcards', 'rift-postcards', true, 8388608,
  array['image/jpeg','image/png','image/webp','audio/mpeg','audio/mp4','audio/ogg','audio/webm','video/mp4','video/webm','video/quicktime']);

create function rift.yesterday(p_room text)
returns rift.ranks language sql stable set search_path = '' as $$
  select r.* from rift.ranks r
  where r.day = (statement_timestamp() at time zone 'utc')::date - 1
    and r.room = p_room and p_room ~ '^[a-z0-9]{12}$'
  order by r.score desc, r.banked_at, r.id limit 1;
$$;

create function public.rift_postcard(p_room text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'pilot', r.pilot, 'can_post', coalesce(r.pilot_id = auth.uid(), false),
    'path', o.name, 'type', o.metadata->>'mimetype'
  )
  from rift.yesterday(p_room) r
  left join storage.objects o on o.bucket_id = 'rift-postcards' and o.name = p_room || '/' || r.id
  where r.id is not null;
$$;
revoke all on function public.rift_postcard(text) from public;
grant execute on function public.rift_postcard(text) to anon, authenticated;

create function public.rift_postcard_target(p_room text, p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select p_room || '/' || r.id from rift.yesterday(p_room) r where r.pilot_id = p_user;
$$;
revoke all on function public.rift_postcard_target(text, uuid) from public, anon, authenticated;
grant execute on function public.rift_postcard_target(text, uuid) to service_role;
