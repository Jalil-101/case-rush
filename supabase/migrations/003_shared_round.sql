-- Apply after 001 and 002 as the table owner. The room is the Start
-- idempotency key. Freeze only the opening so both seats see identical
-- content across retries and refreshes even if the source case is edited.
begin;

create table private.room_rounds (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null unique references private.rooms(id) on delete cascade,
  case_id text not null references private.cases(id) check (case_id = 'after-the-shift'),
  created_at timestamptz not null default clock_timestamp(),
  title text not null,
  difficulty text not null,
  setting text not null,
  patient_dialogue text not null,
  question text not null
);

alter table private.room_rounds enable row level security;
revoke all on private.room_rounds from public, anon, authenticated;

-- Keep 002's presence status independent of round existence. The scalar
-- subquery returns JSON null before Start, including on create/join.
create or replace function public.sync_room(p_room_id uuid, p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  h bytea := private.lobby_token_hash(p_token);
  r private.rooms%rowtype;
  seat integer;
  t timestamptz;
  host_online boolean;
  guest_online boolean;
begin
  select * into r from private.rooms
    where id = p_room_id and h in (player1_token_hash, player2_token_hash)
    for update;
  if not found then return jsonb_build_object('status', 'invalid_session'); end if;
  t := clock_timestamp();
  if t >= r.expires_at then return jsonb_build_object('status', 'expired'); end if;
  if r.closed_at is not null then return jsonb_build_object('status', 'closed'); end if;

  if h = r.player1_token_hash then
    seat := 1;
    r.player1_last_seen := t;
    update private.rooms set player1_last_seen = t where id = r.id;
  else
    seat := 2;
    r.player2_last_seen := t;
    update private.rooms set player2_last_seen = t where id = r.id;
  end if;
  host_online := r.player1_last_seen > t - interval '15 seconds';
  guest_online := coalesce(r.player2_last_seen > t - interval '15 seconds', false);
  return jsonb_build_object(
    'round', (
      select jsonb_build_object(
        'id', rr.id, 'title', rr.title, 'difficulty', rr.difficulty,
        'setting', rr.setting, 'patientDialogue', rr.patient_dialogue,
        'question', rr.question
      )
      from private.room_rounds rr where rr.room_id = r.id
    ),
    'roomId', r.id, 'roomCode', r.code, 'yourSeat', seat,
    'player1Connected', host_online, 'player2Connected', guest_online,
    'connectedCount', host_online::integer + guest_online::integer,
    'status', case when host_online and guest_online then 'ready' else 'waiting' end
  );
end;
$$;

create function public.start_room_round(p_room_id uuid, p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  h bytea := private.lobby_token_hash(p_token);
  r private.rooms%rowtype;
  t timestamptz;
begin
  -- Serialize Start with other starts, seat claims, heartbeats and leaves.
  select * into r from private.rooms
    where id = p_room_id and h in (player1_token_hash, player2_token_hash)
    for update;
  if not found then return jsonb_build_object('status', 'invalid_session'); end if;
  t := clock_timestamp();
  if t >= r.expires_at then return jsonb_build_object('status', 'expired'); end if;
  if r.closed_at is not null then return jsonb_build_object('status', 'closed'); end if;
  if h is distinct from r.player1_token_hash then
    return jsonb_build_object('status', 'host_only');
  end if;

  -- Only the first Start requires a live guest. The authenticated host
  -- request itself proves host presence. Sync records the host heartbeat.
  if not exists (select 1 from private.room_rounds where room_id = r.id) then
    if r.player2_token_hash is null or r.player2_last_seen is null
       or r.player2_last_seen <= t - interval '15 seconds' then
      return jsonb_build_object('status', 'not_ready');
    end if;

    insert into private.room_rounds (
      room_id, case_id, title, difficulty, setting, patient_dialogue, question
    )
    select r.id, c.id, c.title, c.difficulty, c.setting, c.patient_dialogue, c.question
      from private.cases c where c.id = 'after-the-shift';
    if not found then return jsonb_build_object('status', 'case_unavailable'); end if;
  end if;

  -- One response builder for host Start, duplicate Start and both seats' sync.
  return public.sync_room(r.id, p_token);
end;
$$;

create or replace function public.leave_room(p_room_id uuid, p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  h bytea := private.lobby_token_hash(p_token);
  r private.rooms%rowtype;
  t timestamptz;
begin
  select * into r from private.rooms
    where id = p_room_id and h in (player1_token_hash, player2_token_hash)
    for update;
  if not found then return jsonb_build_object('status', 'invalid_session'); end if;
  t := clock_timestamp();
  if t >= r.expires_at then return jsonb_build_object('status', 'expired'); end if;
  if r.closed_at is not null then return jsonb_build_object('status', 'closed'); end if;
  -- Never vacate a started seat. The existing join_room locks this same
  -- row and checks closed_at before attempting to claim the guest seat.
  if h = r.player1_token_hash or exists (
    select 1 from private.room_rounds where room_id = r.id
  ) then
    update private.rooms set closed_at = t where id = r.id;
    return jsonb_build_object('status', 'closed');
  end if;
  update private.rooms set retired_guest_hashes = array_append(retired_guest_hashes, h),
    player2_token_hash = null, player2_last_seen = null
    where id = r.id;
  return jsonb_build_object('status', 'left');
end;
$$;

revoke all on function
  public.sync_room(uuid, text), public.start_room_round(uuid, text),
  public.leave_room(uuid, text)
from public, anon, authenticated;

grant execute on function
  public.sync_room(uuid, text), public.start_room_round(uuid, text),
  public.leave_room(uuid, text)
to anon;

commit;
