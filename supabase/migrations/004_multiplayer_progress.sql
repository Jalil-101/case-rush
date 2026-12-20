-- Apply after 003 as the same table owner. No changes to solo runs.
begin;

-- A missing row represents zero progress until the seat first acts.
-- Request IDs are scoped to the round, seat and action. Store only the
-- awarded clue snapshots and the successful normalized submission digest.
create table private.round_seat_progress (
  round_id uuid not null references private.room_rounds(id) on delete cascade,
  seat smallint not null check (seat in (1, 2)),
  clue_requests uuid[] not null default '{}',
  revealed_clues text[] not null default '{}',
  solved boolean not null default false,
  solve_request_id uuid,
  solve_guess_hash bytea,
  primary key (round_id, seat),
  check (cardinality(clue_requests) <= 3),
  check (cardinality(revealed_clues) = cardinality(clue_requests)),
  check (solved = (solve_request_id is not null)),
  check (solved = (solve_guess_hash is not null))
);

alter table private.round_seat_progress enable row level security;
revoke all on private.round_seat_progress from public, anon, authenticated;

-- Keep the 003 room lock through the entire action. This orders gameplay
-- against Start, sync and leave. Check access even for a replay.
create function private.lock_round_progress(
  p_room_id uuid, p_token text, p_request_id uuid,
  out failure text, out fixture text, out progress private.round_seat_progress
)
returns record language plpgsql security invoker set search_path = ''
as $$
declare
  h bytea := private.lobby_token_hash(p_token);
  r private.rooms%rowtype;
  v_round uuid;
  v_seat smallint;
begin
  select * into r from private.rooms
    where id = p_room_id and h in (player1_token_hash, player2_token_hash)
    for update;
  if not found then failure := 'invalid_session'; return; end if;
  if clock_timestamp() >= r.expires_at then failure := 'expired'; return; end if;
  if r.closed_at is not null then failure := 'closed'; return; end if;
  if p_request_id is null then failure := 'invalid_request'; return; end if;

  v_seat := case when h = r.player1_token_hash then 1 else 2 end;
  select rr.id, rr.case_id into v_round, fixture
    from private.room_rounds rr where rr.room_id = r.id;
  if not found then failure := 'round_not_started'; return; end if;

  insert into private.round_seat_progress (round_id, seat)
    values (v_round, v_seat) on conflict (round_id, seat) do nothing;
  select * into strict progress from private.round_seat_progress
    where round_id = v_round and seat = v_seat for update;
end;
$$;

revoke all on function private.lock_round_progress(uuid, text, uuid)
  from public, anon, authenticated;

-- Preserve the 003 heartbeat and opening. myProgress is null before Start.
create or replace function public.sync_room(p_room_id uuid, p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  h bytea := private.lobby_token_hash(p_token);
  r private.rooms%rowtype;
  v_seat integer;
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
    v_seat := 1;
    r.player1_last_seen := t;
    update private.rooms set player1_last_seen = t where id = r.id;
  else
    v_seat := 2;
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
    'myProgress', (
      select jsonb_build_object(
        'revealedClues', coalesce(p.revealed_clues, '{}'::text[]),
        'solved', coalesce(p.solved, false)
      )
      from private.room_rounds rr
      left join private.round_seat_progress p
        on p.round_id = rr.id and p.seat = v_seat
      where rr.room_id = r.id
    ),
    'roomId', r.id, 'roomCode', r.code, 'yourSeat', v_seat,
    'player1Connected', host_online, 'player2Connected', guest_online,
    'connectedCount', host_online::integer + guest_online::integer,
    'status', case when host_online and guest_online then 'ready' else 'waiting' end
  );
end;
$$;

create function public.reveal_room_clue(
  p_room_id uuid, p_token text, p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ctx record;
  p private.round_seat_progress%rowtype;
  n integer;
  clue_text text;
begin
  select * into strict ctx from private.lock_round_progress(p_room_id, p_token, p_request_id);
  if ctx.failure is not null then return jsonb_build_object('status', ctx.failure); end if;
  p := ctx.progress;

  -- Replays read the original snapshot, even after later clues or a solve.
  n := array_position(p.clue_requests, p_request_id);
  if n is not null then
    clue_text := p.revealed_clues[n];
  else
    if p.solved then return jsonb_build_object('status', 'already_solved'); end if;
    n := cardinality(p.clue_requests) + 1;
    select c.clues[n] into strict clue_text from private.cases c where c.id = ctx.fixture;
    if clue_text is null then return jsonb_build_object('status', 'no_more_clues'); end if;

    update private.round_seat_progress
      set clue_requests = array_append(clue_requests, p_request_id),
          revealed_clues = array_append(revealed_clues, clue_text)
      where round_id = p.round_id and seat = p.seat;
  end if;
  return jsonb_build_object('status', 'revealed', 'clueNumber', n, 'clue', clue_text);
end;
$$;

create function public.submit_room_guess(
  p_room_id uuid, p_token text, p_request_id uuid, p_guess text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ctx record;
  p private.round_seat_progress%rowtype;
  normalized text;
  guess_hash bytea;
begin
  select * into strict ctx from private.lock_round_progress(p_room_id, p_token, p_request_id);
  if ctx.failure is not null then return jsonb_build_object('status', ctx.failure); end if;
  p := ctx.progress;
  if p.solved and p_request_id <> p.solve_request_id then
    return jsonb_build_object('status', 'already_solved');
  end if;

  -- Bound the raw input before normalization. Match 001's typed-answer rules.
  if p_guess is null or octet_length(p_guess) > 256 then
    return jsonb_build_object('status', 'invalid_guess');
  end if;
  normalized := lower(btrim(regexp_replace(p_guess, '[[:space:]]+', ' ', 'g')));
  if normalized = '' then return jsonb_build_object('status', 'invalid_guess'); end if;
  guess_hash := sha256(convert_to(normalized, 'UTF8'));

  if p.solved then
    if guess_hash <> p.solve_guess_hash then
      return jsonb_build_object('status', 'invalid_request');
    end if;
    return jsonb_build_object('status', 'solved');
  end if;

  if not exists (
    select 1 from private.cases c
    cross join lateral unnest(array_prepend(c.answer, c.accepted_answers)) as a(value)
    where c.id = ctx.fixture
      and lower(btrim(regexp_replace(a.value, '[[:space:]]+', ' ', 'g'))) = normalized
  ) then
    return jsonb_build_object('status', 'incorrect');
  end if;

  update private.round_seat_progress
    set solved = true, solve_request_id = p_request_id, solve_guess_hash = guess_hash
    where round_id = p.round_id and seat = p.seat;
  return jsonb_build_object('status', 'solved');
end;
$$;

revoke all on function
  public.sync_room(uuid, text),
  public.reveal_room_clue(uuid, text, uuid),
  public.submit_room_guess(uuid, text, uuid, text)
from public, anon, authenticated;

grant execute on function
  public.sync_room(uuid, text),
  public.reveal_room_clue(uuid, text, uuid),
  public.submit_room_guess(uuid, text, uuid, text)
to anon;

commit;
