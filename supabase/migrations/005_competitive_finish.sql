-- Apply after 004 as the same owner. Existing rounds keep NULL timing:
-- they play out untimed until their original expiry, with no backfill or
-- competitive result. Only a new host Start sets the schedule.
begin;

alter table private.room_rounds
  add column started_at timestamptz,
  add column deadline_at timestamptz,
  add column finished_at timestamptz,
  add column final_result jsonb,
  add constraint room_round_schedule check (
    (started_at is null and deadline_at is null and finished_at is null)
    or (started_at is not null and deadline_at is not null
        and deadline_at = started_at + interval '3 minutes'
        and (finished_at is null or finished_at between started_at and deadline_at))
  ),
  add constraint room_round_result check ((finished_at is null) = (final_result is null));

alter table private.round_seat_progress
  add column solved_at timestamptz,
  add column elapsed_seconds integer,
  add column adjusted_seconds integer,
  add constraint seat_frozen_score check (
    (solved_at is null and elapsed_seconds is null and adjusted_seconds is null)
    or (solved and solved_at is not null and elapsed_seconds is not null
        and adjusted_seconds is not null and elapsed_seconds between 0 and 179
        and adjusted_seconds = elapsed_seconds + 60 * cardinality(clue_requests))
  );

-- Called only with the parent room locked, after seat authorization.
-- An absent progress row is unsolved. Save one immutable, shared response
-- projection. A delayed sync records the effective finish, not the poll time.
create function private.finalize_room_round(p_round_id uuid, p_now timestamptz)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  rr private.room_rounds%rowtype;
  a integer;
  b integer;
  last_solve timestamptz;
  winner integer;
  outcome text;
begin
  select * into strict rr from private.room_rounds where id = p_round_id for update;
  if rr.started_at is null or rr.finished_at is not null then return; end if;

  select max(adjusted_seconds) filter (where seat = 1),
         max(adjusted_seconds) filter (where seat = 2), max(solved_at)
    into a, b, last_solve
    from private.round_seat_progress where round_id = rr.id and solved;

  if (a is null or b is null) and p_now < rr.deadline_at then return; end if;
  if a is null and b is null then
    outcome := 'no_winner';
  elsif a = b then
    outcome := 'draw';
  else
    outcome := 'winner';
    winner := case when b is null or a < b then 1 else 2 end;
  end if;

  update private.room_rounds as target
    set finished_at = case when a is not null and b is not null then last_solve
                            else rr.deadline_at end,
        final_result = jsonb_build_object(
          'outcome', outcome, 'winnerSeat', winner,
          'player1AdjustedSeconds', a, 'player2AdjustedSeconds', b,
          'answer', c.answer, 'explanation', c.explanation
        )
    from private.cases c
    where target.id = rr.id and target.finished_at is null and c.id = rr.case_id;
end;
$$;

-- Serialize with Start, leave, sync and both players' actions. Sample the
-- clock only after acquiring the room lock. No client time or seat input.
create function private.lock_room_action(
  p_room_id uuid, p_token text, p_request_id uuid,
  out failure text, out fixture text, out progress private.round_seat_progress,
  out accepted_at timestamptz, out starts_at timestamptz
)
returns record language plpgsql security invoker set search_path = ''
as $$
declare
  h bytea := private.lobby_token_hash(p_token);
  r private.rooms%rowtype;
  rr private.room_rounds%rowtype;
  v_seat smallint;
begin
  select * into r from private.rooms
    where id = p_room_id and h in (player1_token_hash, player2_token_hash)
    for update;
  if not found then failure := 'invalid_session'; return; end if;
  accepted_at := clock_timestamp();
  if accepted_at >= r.expires_at then failure := 'expired'; return; end if;
  if r.closed_at is not null then failure := 'closed'; return; end if;
  if p_request_id is null then failure := 'invalid_request'; return; end if;

  select * into rr from private.room_rounds where room_id = r.id;
  if not found then failure := 'round_not_started'; return; end if;
  fixture := rr.case_id;
  starts_at := rr.started_at;
  if accepted_at < starts_at then failure := 'countdown'; return; end if;
  v_seat := case when h = r.player1_token_hash then 1 else 2 end;

  if rr.finished_at is not null or accepted_at >= rr.deadline_at then
    -- No post-deadline writes. Only a matching successful guess can replay.
    failure := 'round_finished';
    select * into progress from private.round_seat_progress
      where round_id = rr.id and seat = v_seat and solved and solve_request_id = p_request_id;
    return;
  end if;

  insert into private.round_seat_progress (round_id, seat)
    values (rr.id, v_seat) on conflict (round_id, seat) do nothing;
  select * into strict progress from private.round_seat_progress
    where round_id = rr.id and seat = v_seat for update;
end;
$$;

revoke all on function private.finalize_room_round(uuid, timestamptz),
  private.lock_room_action(uuid, text, uuid) from public, anon, authenticated;

create or replace function public.sync_room(p_room_id uuid, p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  h bytea := private.lobby_token_hash(p_token);
  r private.rooms%rowtype;
  v_seat integer;
  game private.room_rounds%rowtype;
  phase text := 'lobby';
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
  select * into game from private.room_rounds where room_id = r.id;
  if found then
    if game.started_at is null then
      phase := 'untimed';
    elsif t < game.started_at then
      phase := 'countdown';
    else
      if game.finished_at is null and t >= game.deadline_at then
        perform private.finalize_room_round(game.id, t);
        select * into strict game from private.room_rounds where room_id = r.id;
      end if;
      phase := case when game.finished_at is null then 'playing' else 'finished' end;
    end if;
  end if;

  -- Presence stays independent of phase. Suppress the whole opening during
  -- countdown, including for duplicate Start, create and join responses.
  return jsonb_build_object(
    'serverNow', t, 'phase', phase, 'startedAt', game.started_at,
    'deadlineAt', game.deadline_at, 'finishedAt', game.finished_at,
    'result', case when phase = 'finished' then game.final_result end,
    'round', (
      select jsonb_build_object(
        'id', rr.id, 'title', rr.title, 'difficulty', rr.difficulty,
        'setting', rr.setting, 'patientDialogue', rr.patient_dialogue,
        'question', rr.question
      )
      from private.room_rounds rr where rr.id = game.id and phase <> 'countdown'
    ),
    'myProgress', (
      select jsonb_build_object(
        'revealedClues', coalesce(p.revealed_clues, '{}'::text[]),
        'solved', coalesce(p.solved, false),
        'elapsedSeconds', p.elapsed_seconds,
        'penaltySeconds', 60 * coalesce(cardinality(p.clue_requests), 0),
        'adjustedSeconds', p.adjusted_seconds
      )
      from private.room_rounds rr
      left join private.round_seat_progress p
        on p.round_id = rr.id and p.seat = v_seat
      where rr.id = game.id and phase <> 'countdown'
    ),
    'roomId', r.id, 'roomCode', r.code, 'yourSeat', v_seat,
    'player1Connected', host_online, 'player2Connected', guest_online,
    'connectedCount', host_online::integer + guest_online::integer,
    'status', case when host_online and guest_online then 'ready' else 'waiting' end
  );
end;
$$;

create or replace function public.start_room_round(p_room_id uuid, p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  h bytea := private.lobby_token_hash(p_token);
  r private.rooms%rowtype;
  t timestamptz;
  scheduled timestamptz;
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

    scheduled := clock_timestamp() + interval '5 seconds';
    insert into private.room_rounds (
      room_id, case_id, title, difficulty, setting, patient_dialogue, question,
      started_at, deadline_at
    )
    select r.id, c.id, c.title, c.difficulty, c.setting, c.patient_dialogue, c.question,
           scheduled, scheduled + interval '3 minutes'
      from private.cases c where c.id = 'after-the-shift';
    if not found then return jsonb_build_object('status', 'case_unavailable'); end if;
    update private.rooms
      set expires_at = greatest(expires_at, scheduled + interval '3 minutes' + interval '5 minutes')
      where id = r.id;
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
  -- Once scheduled (including countdown), departure affects presence only.
  -- Preserve credentials for recovery and keep both seats unavailable to newcomers.
  if exists (select 1 from private.room_rounds where room_id = r.id) then
    if h = r.player1_token_hash then
      update private.rooms set player1_last_seen = '-infinity' where id = r.id;
    else
      update private.rooms set player2_last_seen = '-infinity' where id = r.id;
    end if;
    return jsonb_build_object('status', 'left');
  end if;

  -- Pre-Start host closure and guest release are unchanged.
  if h = r.player1_token_hash then
    update private.rooms set closed_at = t where id = r.id;
    return jsonb_build_object('status', 'closed');
  end if;
  update private.rooms set retired_guest_hashes = array_append(retired_guest_hashes, h),
    player2_token_hash = null, player2_last_seen = null
    where id = r.id;
  return jsonb_build_object('status', 'left');
end;
$$;

create or replace function public.reveal_room_clue(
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
  select * into strict ctx from private.lock_room_action(p_room_id, p_token, p_request_id);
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

create or replace function public.submit_room_guess(
  p_room_id uuid, p_token text, p_request_id uuid, p_guess text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ctx record;
  p private.round_seat_progress%rowtype;
  normalized text;
  guess_hash bytea;
  elapsed integer;
begin
  select * into strict ctx from private.lock_room_action(p_room_id, p_token, p_request_id);
  p := ctx.progress;
  -- Only the original solving seat, UUID and normalized payload may replay
  -- after finish. Expired rooms and invalid credentials always fail.
  if ctx.failure is not null and not (
    ctx.failure = 'round_finished' and p.solved is true
    and p.solve_request_id is not distinct from p_request_id
  ) then
    return jsonb_build_object('status', ctx.failure);
  end if;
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

  -- Legacy rounds have no schedule and keep all three score fields NULL.
  if ctx.starts_at is not null then
    elapsed := floor(extract(epoch from (ctx.accepted_at - ctx.starts_at)))::integer;
  end if;
  update private.round_seat_progress
    set solved = true, solve_request_id = p_request_id, solve_guess_hash = guess_hash,
        solved_at = case when elapsed is not null then ctx.accepted_at end,
        elapsed_seconds = elapsed,
        adjusted_seconds = elapsed + 60 * cardinality(p.clue_requests)
    where round_id = p.round_id and seat = p.seat;
  if elapsed is not null then
    perform private.finalize_room_round(p.round_id, ctx.accepted_at);
  end if;
  return jsonb_build_object('status', 'solved');
end;
$$;

-- Existing private tables retain RLS and their restricted ACLs.
revoke all on function
  public.start_room_round(uuid, text), public.sync_room(uuid, text),
  public.leave_room(uuid, text), public.reveal_room_clue(uuid, text, uuid),
  public.submit_room_guess(uuid, text, uuid, text)
from public, anon, authenticated;

grant execute on function
  public.start_room_round(uuid, text), public.sync_room(uuid, text),
  public.leave_room(uuid, text), public.reveal_room_clue(uuid, text, uuid),
  public.submit_room_guess(uuid, text, uuid, text)
to anon;

commit;
