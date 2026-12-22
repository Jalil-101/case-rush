-- After 008. Rooms remain v1-only until 010. No change to existing round IDs,
-- timings, scores or the original anon RPC contracts. Run as the same owner.
begin;
set local lock_timeout = '5s';

alter table private.rooms
  add column category text,
  add column revision integer not null default 0,
  add column consent_changed integer[] not null default '{0,0}',
  add column host_ready boolean not null default false,
  add column guest_ready boolean not null default false,
  add constraint supported_settings check (
    (mode = 'clinical' and difficulty = 'Beginner' and category is null) or
    (mode = 'math' and difficulty in ('Beginner','Average','Pro') and category is null) or
    (mode = 'trivia' and difficulty = 'General' and category is not null
      and category in ('General','Animals','Science','Objects','Geography'))
  );

-- Keep 005's schedule and frozen-score constraints. Non-Clinical payloads
-- stay private. No JSON answer keys or opponent progress in the wire format.
alter table private.room_rounds
  add column round_number integer not null default 1 check (round_number > 0),
  add column start_request_id uuid,
  add column content jsonb,
  add column first_solver smallint check (first_solver in (1,2)),
  alter column case_id drop not null,
  alter column title drop not null,
  alter column setting drop not null,
  alter column patient_dialogue drop not null,
  alter column question drop not null,
  add constraint round_content check (
    (case_id is not null and content is null and title is not null and setting is not null
      and patient_dialogue is not null and question is not null)
    or (case_id is null and content is not null and start_request_id is not null)
  ),
  add unique (room_id, round_number),
  add unique (room_id, start_request_id);

-- Math/Trivia use the same two private seat rows. Keep legacy Clinical
-- solved, elapsed_seconds and adjusted_seconds exclusive to Clinical.
alter table private.round_seat_progress
  add column answered smallint not null default 0 check (answered between 0 and 5),
  add column correct smallint not null default 0 check (correct between 0 and answered),
  add column elapsed_ms integer check (elapsed_ms between 0 and 180000);

create table private.room_receipts (
  round_id uuid not null,
  seat smallint not null,
  request_id uuid not null,
  payload_hash bytea not null,
  status text not null,
  primary key (round_id,seat,request_id),
  foreign key (round_id,seat) references private.round_seat_progress(round_id,seat) on delete cascade
);
alter table private.room_receipts enable row level security;
revoke all on private.room_receipts from public, anon, authenticated;

-- Keep legacy entry points single-round. Move their unchanged implementations
-- behind the protocol check. Only the new round-checked path may call the
-- original Clinical validators on a v2 seat.
create function private.legacy_seat(p_id uuid, p_token text)
returns boolean language sql stable set search_path = ''
as $$
  select exists(select from private.rooms where id=p_id and protocol_version=1
    and private.lobby_token_hash(p_token) in (player1_token_hash,player2_token_hash));
$$;
revoke all on function private.legacy_seat(uuid,text) from public, anon, authenticated;

alter function public.sync_room(uuid, text) set schema private;
revoke all on function private.sync_room(uuid, text) from public, anon, authenticated;
create function public.sync_room(p_room_id uuid, p_token text)
returns jsonb language sql security definer set search_path = ''
as $$
  select case when private.legacy_seat(p_room_id, p_token)
    then private.sync_room(p_room_id, p_token)
    else '{"status":"invalid_session"}'::jsonb end;
$$;
revoke all on function public.sync_room(uuid, text) from public, anon, authenticated;
grant execute on function public.sync_room(uuid, text) to anon;

alter function public.start_room_round(uuid, text) set schema private;
revoke all on function private.start_room_round(uuid, text) from public, anon, authenticated;
create function public.start_room_round(p_room_id uuid, p_token text)
returns jsonb language sql security definer set search_path = ''
as $$
  select case when private.legacy_seat(p_room_id, p_token)
    then private.start_room_round(p_room_id, p_token)
    else '{"status":"invalid_session"}'::jsonb end;
$$;
revoke all on function public.start_room_round(uuid, text) from public, anon, authenticated;
grant execute on function public.start_room_round(uuid, text) to anon;

alter function public.leave_room(uuid, text) set schema private;
revoke all on function private.leave_room(uuid, text) from public, anon, authenticated;
create function public.leave_room(p_room_id uuid, p_token text)
returns jsonb language sql security definer set search_path = ''
as $$
  select case when private.legacy_seat(p_room_id, p_token)
    then private.leave_room(p_room_id, p_token)
    else '{"status":"invalid_session"}'::jsonb end;
$$;
revoke all on function public.leave_room(uuid, text) from public, anon, authenticated;
grant execute on function public.leave_room(uuid, text) to anon;

alter function public.reveal_room_clue(uuid, text, uuid) set schema private;
revoke all on function private.reveal_room_clue(uuid, text, uuid) from public, anon, authenticated;
create function public.reveal_room_clue(p_room_id uuid, p_token text, p_request_id uuid)
returns jsonb language sql security definer set search_path = ''
as $$
  select case when private.legacy_seat(p_room_id, p_token)
    then private.reveal_room_clue(p_room_id, p_token, p_request_id)
    else '{"status":"invalid_session"}'::jsonb end;
$$;
revoke all on function public.reveal_room_clue(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.reveal_room_clue(uuid, text, uuid) to anon;

alter function public.submit_room_guess(uuid, text, uuid, text) set schema private;
revoke all on function private.submit_room_guess(uuid, text, uuid, text) from public, anon, authenticated;
create function public.submit_room_guess(p_room_id uuid, p_token text, p_request_id uuid, p_guess text)
returns jsonb language sql security definer set search_path = ''
as $$
  select case when private.legacy_seat(p_room_id, p_token)
    then private.submit_room_guess(p_room_id, p_token, p_request_id, p_guess)
    else '{"status":"invalid_session"}'::jsonb end;
$$;
revoke all on function public.submit_room_guess(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.submit_room_guess(uuid, text, uuid, text) to anon;

-- Guarded v2 actions hold this same room lock before calling either
-- Clinical validator, so the current round cannot change between checks.
create or replace function private.lock_room_action(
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

  select * into rr from private.room_rounds where room_id = r.id
    order by round_number desc limit 1;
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


alter table private.room_rounds drop constraint room_rounds_room_id_key;

-- Match the 14 arcade-preview/questions.js templates, ranges and punctuation.
-- The cross-engine parity test evaluates each prompt against the JS generator.
create function private.draw_math(p_level text, p_previous text)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  a int := 3 + floor(random()*8)::int;
  b int := 2 + floor(random()*8)::int;
  c int := 2 + floor(random()*5)::int;
  rate int := (array[10,20,25,50,75])[c-1];
  k text; q text; n int;
begin
  select key into strict k from unnest(case p_level
    when 'Beginner' then array['add','subtract','multiply','divide','missing']
    when 'Average' then array['steps','priority','packs','share']
    when 'Pro' then array['brackets','mixed','percent','tickets','trays']
  end) key where key is distinct from p_previous order by random() limit 1;
  case k
    when 'add' then q:=format('%s + %s?',a,b); n:=a+b;
    when 'subtract' then q:=format('%s − %s?',a+b,b); n:=a;
    when 'multiply' then q:=format('%s × %s?',a,b); n:=a*b;
    when 'divide' then q:=format('%s ÷ %s?',a*b,b); n:=a;
    when 'missing' then q:=format('□ + %s = %s?',b,a+b); n:=a;
    when 'steps' then q:=format('%s + %s − %s?',a+c,b,c); n:=a+b;
    when 'priority' then q:=format('%s + %s × %s?',a,b,c); n:=a+b*c;
    when 'packs' then q:=format('%s packs of %s cards. How many cards in all?',a,b); n:=a*b;
    when 'share' then q:=format('%s coins split equally among %s friends. How many each?',a*b,b); n:=a;
    when 'brackets' then q:=format('(%s + %s) × %s?',a,b,c); n:=(a+b)*c;
    when 'mixed' then q:=format('%s × (%s + %s) − %s?',a,b,c,b); n:=a*(b+c)-b;
    when 'percent' then q:=format('%s%% of %s?',rate,a*20); n:=rate*a*20/100;
    when 'tickets' then q:=format('%s tickets cost $%s each. Add a $%s fee. Total in dollars?',a,b,c); n:=a*b+c;
    when 'trays' then q:=format('%s trays hold %s cups each. Remove %s cups in all. How many remain?',a,b,c); n:=a*b-c;
  end case;
  return jsonb_build_object('template',k,'prompt',q,'answer',n);
end;
$$;

-- Every v2 transition takes the parent lock first. Seat and time are never
-- supplied by the browser. Sync additionally admits old Clinical seats.
create function private.match_lock(p_id uuid, p_token text, out r private.rooms,
    out seat smallint, out stamp timestamptz, out g private.room_rounds, out failure text)
returns record language plpgsql set search_path = ''
as $$
declare h bytea := private.lobby_token_hash(p_token);
begin
  select * into r from private.rooms where id=p_id
    and h in (player1_token_hash,player2_token_hash) for update;
  if not found then failure:='invalid_session'; return; end if;
  stamp:=clock_timestamp();
  if stamp>=r.expires_at then failure:='expired'; return; end if;
  if r.closed_at is not null then failure:='closed'; return; end if;
  seat:=case when h=r.player1_token_hash then 1 else 2 end;
  select * into g from private.room_rounds where room_id=r.id order by round_number desc limit 1;
end;
$$;

create function private.finish_match(g private.room_rounds, game text, stamp timestamptz)
returns void language plpgsql set search_path = ''
as $$
declare
  a private.round_seat_progress; b private.round_seat_progress;
  winner smallint; players jsonb; outcome text;
begin
  if g.finished_at is not null then return; end if;
  if game='clinical' then
    perform private.finalize_room_round(g.id,stamp);
    return;
  end if;
  select * into strict a from private.round_seat_progress where round_id=g.id and seat=1;
  select * into strict b from private.round_seat_progress where round_id=g.id and seat=2;
  if stamp<g.deadline_at and (a.elapsed_ms is null or b.elapsed_ms is null) then return; end if;
  if game='math' then
    winner:=g.first_solver;
  else
    -- Trivia is continuous, without feedback delays. An unfinished player
    -- uses the full clock. Rank by correctness, then lower server elapsed ms.
    a.elapsed_ms:=coalesce(a.elapsed_ms,180000);
    b.elapsed_ms:=coalesce(b.elapsed_ms,180000);
    if a.correct<>b.correct then winner:=case when a.correct>b.correct then 1 else 2 end;
    elsif a.elapsed_ms<>b.elapsed_ms then winner:=case when a.elapsed_ms<b.elapsed_ms then 1 else 2 end;
    end if;
  end if;
  outcome:=case when winner is not null then 'winner'
    when game='math' or (a.answered=0 and b.answered=0) then 'no_winner' else 'draw' end;
  players:=jsonb_build_array(
    jsonb_build_object('elapsedMs',a.elapsed_ms,'correct',a.correct,'answered',a.answered),
    jsonb_build_object('elapsedMs',b.elapsed_ms,'correct',b.correct,'answered',b.answered));
  update private.room_rounds set finished_at=least(stamp,g.deadline_at),
    final_result=jsonb_build_object('outcome',outcome,'winnerSeat',winner,'players',players)
    where id=g.id and finished_at is null;
end;
$$;
-- Discovery is shared by join, reconnect, Start and completed actions.
create or replace function public.sync_room_v2(p_room_id uuid,p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ctx record; r private.rooms; g private.room_rounds; p private.round_seat_progress;
  t timestamptz; phase text:='lobby'; host boolean; guest boolean;
  opening jsonb; progress jsonb;
begin
  select * into ctx from private.match_lock(p_room_id,p_token);
  if ctx.failure is not null then return jsonb_build_object('status',ctx.failure); end if;
  r:=ctx.r; g:=ctx.g; t:=ctx.stamp;
  if r.protocol_version=1 then
    return private.room_with_metadata(public.sync_room(p_room_id,p_token));
  end if;
  if ctx.seat=1 then
    r.player1_last_seen:=t;
    update private.rooms set player1_last_seen=t where id=r.id;
  else
    r.player2_last_seen:=t;
    update private.rooms set player2_last_seen=t where id=r.id;
  end if;
  host:=r.player1_last_seen>t-interval '15 seconds';
  guest:=coalesce(r.player2_last_seen>t-interval '15 seconds',false);

  if g.id is not null then
    if t<g.started_at then
      phase:='countdown';
    else
      if g.finished_at is null and t>=g.deadline_at then
        perform private.finish_match(g,r.mode,t);
        select * into strict g from private.room_rounds where id=(ctx.g).id;
      end if;
      phase:=case when g.finished_at is null then 'playing' else 'finished' end;
      select * into strict p from private.round_seat_progress where round_id=g.id and seat=ctx.seat;
      if r.mode='clinical' then
        opening:=jsonb_build_object('id',g.id,'title',g.title,'difficulty',g.difficulty,
          'setting',g.setting,'patientDialogue',g.patient_dialogue,'question',g.question);
        progress:=jsonb_build_object('revealedClues',p.revealed_clues,'solved',p.solved,
          'elapsedSeconds',p.elapsed_seconds,'penaltySeconds',60*cardinality(p.clue_requests),
          'adjustedSeconds',p.adjusted_seconds);
      else
        opening:=case when r.mode='math' then jsonb_build_object('id',g.id,'prompt',g.content->>'prompt')
          else jsonb_build_object('id',g.id,'question',(g.content->p.answered::int) - 'answer' - 'id') end;
        progress:=jsonb_build_object('answered',p.answered,'correct',p.correct,
          'solved',p.elapsed_ms is not null,'elapsedMs',p.elapsed_ms);
      end if;
    end if;
  end if;
  return jsonb_build_object(
    'status',case when host and guest then 'ready' else 'waiting' end,
    'roomId',r.id,'roomCode',r.code,'yourSeat',ctx.seat,'mode',r.mode,'category',r.category,
    'difficulty',r.difficulty,'protocolVersion',r.protocol_version,
    'player1Connected',host,'player2Connected',guest,'connectedCount',host::int+guest::int,
    'revision',r.revision,'hostReady',r.host_ready,'guestReady',r.guest_ready,
    'serverNow',t,'phase',phase,'roundId',g.id,'roundNumber',coalesce(g.round_number,0),
    'startedAt',g.started_at,'deadlineAt',g.deadline_at,'finishedAt',g.finished_at,
    'round',opening,'myProgress',progress,'result',g.final_result
  );
end;
$$;

create function public.start_room_round_v2(p_room_id uuid, p_token text, p_expected_round_id uuid,
    p_request_id uuid, p_revision integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ctx record; r private.rooms; g private.room_rounds; c private.cases;
  payload jsonb; scheduled timestamptz; new_id uuid;
begin
  select * into ctx from private.match_lock(p_room_id,p_token);
  if ctx.failure is not null then return jsonb_build_object('status',ctx.failure); end if;
  r:=ctx.r; g:=ctx.g;
  if r.protocol_version<>2 or p_request_id is null then return '{"status":"invalid_request"}'; end if;
  if ctx.seat<>1 then return '{"status":"host_only"}'; end if;
  if g.start_request_id=p_request_id then return public.sync_room_v2(r.id,p_token); end if;
  if g.id is distinct from p_expected_round_id or exists (
    select from private.room_rounds where room_id=r.id and start_request_id=p_request_id
  ) then return '{"status":"stale_round"}'; end if;
  if p_revision is distinct from r.revision then return '{"status":"stale_revision"}'; end if;
  if g.id is not null then
    if g.finished_at is null then return '{"status":"round_not_finished"}'; end if;
    if not (r.host_ready and r.guest_ready) then return '{"status":"rematch_not_ready"}'; end if;
  end if;
  if r.player2_last_seen is null or r.player2_last_seen<=ctx.stamp-interval '15 seconds' then
    return '{"status":"not_ready"}';
  end if;

  case r.mode
    when 'clinical' then
      -- Keep 006's private override. Rotate existing Beginner cases on rematch.
      select * into c from private.cases
        where difficulty=r.difficulty
          and (r.case_override_id is null or id=r.case_override_id)
        order by case when g.id is null then (id='after-the-shift') else (id<>g.case_id) end desc,
                 random() limit 1;
      if not found then return '{"status":"case_unavailable"}'; end if;
    when 'math' then payload:=private.draw_math(r.difficulty,g.content->>'template');
    when 'trivia' then
      payload:=private.draw_trivia(r.category);
      if payload is null then return '{"status":"case_unavailable"}'; end if;
  end case;
  scheduled:=clock_timestamp()+interval '5 seconds';
  insert into private.room_rounds(room_id,round_number,start_request_id,started_at,deadline_at,
    difficulty,case_id,title,setting,patient_dialogue,question,content)
  values(r.id,coalesce(g.round_number,0)+1,p_request_id,scheduled,scheduled+interval '3 minutes',
    r.difficulty,c.id,c.title,c.setting,c.patient_dialogue,c.question,payload) returning id into new_id;
  insert into private.round_seat_progress(round_id,seat) values(new_id,1),(new_id,2);
  update private.rooms set expires_at=greatest(expires_at,scheduled+interval '8 minutes'),
    revision=revision+1,host_ready=false,guest_ready=false where id=r.id;
  return public.sync_room_v2(r.id,p_token);
end;
$$;

create function public.set_rematch_ready_v2(p_room_id uuid,p_token text,p_expected_round_id uuid,
    p_ready boolean,p_revision integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare ctx record; r private.rooms; g private.room_rounds;
begin
  select * into ctx from private.match_lock(p_room_id,p_token);
  if ctx.failure is not null then return jsonb_build_object('status',ctx.failure); end if;
  r:=ctx.r; g:=ctx.g;
  if r.protocol_version<>2 or p_ready is null then return '{"status":"invalid_request"}'; end if;
  if g.id is distinct from p_expected_round_id then return '{"status":"stale_round"}'; end if;
  if g.finished_at is null then return '{"status":"round_not_finished"}'; end if;
  if (case when ctx.seat=1 then r.host_ready else r.guest_ready end)<>p_ready then
    -- Both players can accept from the same results snapshot. A later
    -- cancellation invalidates only earlier requests by that same seat.
    if p_revision is null or p_revision<r.consent_changed[ctx.seat] or p_revision>r.revision then
      return '{"status":"stale_revision"}';
    end if;
    update private.rooms set revision=revision+1, consent_changed[ctx.seat]=revision+1,
      host_ready=case when ctx.seat=1 then p_ready else host_ready end,
      guest_ready=case when ctx.seat=2 then p_ready else guest_ready end where id=r.id;
  end if;
  return public.sync_room_v2(r.id,p_token);
end;
$$;

create function public.leave_room_v2(p_room_id uuid,p_token text,p_expected_round_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare ctx record; r private.rooms; g private.room_rounds;
begin
  select * into ctx from private.match_lock(p_room_id,p_token);
  if ctx.failure is not null then return jsonb_build_object('status',ctx.failure); end if;
  r:=ctx.r; g:=ctx.g;
  if r.protocol_version<>2 then return '{"status":"invalid_request"}'; end if;
  if g.id is distinct from p_expected_round_id then return '{"status":"stale_round"}'; end if;
  update private.rooms set revision=revision+1, consent_changed[ctx.seat]=revision+1,
    host_ready=host_ready and ctx.seat<>1,guest_ready=guest_ready and ctx.seat<>2 where id=r.id;
  return private.leave_room(r.id,p_token);
end;
$$;
-- The idempotency key is scoped to (round, authenticated seat, request).
-- Only a digest is retained. Replays return current progress, never an old
-- snapshot or a second award. A Trivia answer must also target the next slot.
create function public.submit_room_action_v2(
  p_room_id uuid,p_token text,p_round_id uuid,p_request_id uuid,
  p_action text,p_value text,p_index integer
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  ctx record; r private.rooms; g private.room_rounds; p private.round_seat_progress;
  receipt private.room_receipts; digest bytea; verdict text;
  q jsonb; ms integer; n integer;
begin
  select * into ctx from private.match_lock(p_room_id,p_token);
  if ctx.failure is not null then return jsonb_build_object('status',ctx.failure); end if;
  r:=ctx.r; g:=ctx.g;
  if r.protocol_version<>2 or p_request_id is null or p_action is null
     or octet_length(p_action)>10 or octet_length(p_value)>256 then
    return '{"status":"invalid_request"}';
  end if;
  if g.id is null then return '{"status":"round_not_started"}'; end if;
  if g.id is distinct from p_round_id then return '{"status":"stale_round"}'; end if;
  if ctx.stamp<g.started_at then return '{"status":"countdown"}'; end if;
  digest:=sha256(convert_to(jsonb_build_array(p_action,p_value,p_index)::text,'UTF8'));
  select * into receipt from private.room_receipts
    where round_id=g.id and seat=ctx.seat and request_id=p_request_id;
  if found then
    if receipt.payload_hash<>digest then return '{"status":"invalid_request"}'; end if;
    return public.sync_room_v2(r.id,p_token)||jsonb_build_object('actionStatus',receipt.status);
  end if;
  if g.finished_at is not null or ctx.stamp>=g.deadline_at then return '{"status":"round_finished"}'; end if;
  select * into strict p from private.round_seat_progress where round_id=g.id and seat=ctx.seat;
  if p.solved or p.elapsed_ms is not null then return '{"status":"already_solved"}'; end if;
  ms:=floor(extract(epoch from ctx.stamp-g.started_at)*1000)::int;

  if r.mode='clinical' and p_index is null then
    if p_action='clue' and p_value is null then
      verdict:=private.reveal_room_clue(r.id,p_token,p_request_id)->>'status';
    elsif p_action='guess' then
      verdict:=private.submit_room_guess(r.id,p_token,p_request_id,p_value)->>'status';
    else return '{"status":"invalid_request"}'; end if;
    if verdict not in ('revealed','solved','incorrect') then
      return jsonb_build_object('status',verdict);
    end if;
  elsif r.mode='math' and p_action='guess' and p_index is null then
    if p_value is null or btrim(p_value) !~ '^[0-9]{1,9}$' then return '{"status":"invalid_guess"}'; end if;
    if p_value::int=(g.content->>'answer')::int then
      update private.round_seat_progress set answered=1,correct=1,elapsed_ms=ms
        where round_id=g.id and seat=ctx.seat;
      update private.room_rounds set first_solver=coalesce(first_solver,ctx.seat)
        where id=g.id returning * into g;
      verdict:='solved';
    else verdict:='incorrect'; end if;
  elsif r.mode='trivia' and p_action='choice' then
    if p_index is distinct from p.answered then return '{"status":"invalid_request"}'; end if;
    q:=g.content->p_index;
    if p_value is null or not ((q->'choices') ? p_value) then return '{"status":"invalid_guess"}'; end if;
    n:=p.answered+1;
    update private.round_seat_progress set answered=n,
      correct=correct+(p_value=(q->>'answer'))::int,elapsed_ms=case when n=5 then ms end
      where round_id=g.id and seat=ctx.seat;
    verdict:='answered';
  else return '{"status":"invalid_request"}'; end if;

  insert into private.room_receipts values (g.id,ctx.seat,p_request_id,digest,verdict);
  if r.mode<>'clinical' and (verdict='solved' or n=5) then
    perform private.finish_match(g,r.mode,ctx.stamp);
  end if;
  return public.sync_room_v2(r.id,p_token)||jsonb_build_object('actionStatus',verdict);
end;
$$;

revoke all on function
  private.draw_math(text,text), private.match_lock(uuid,text),
  private.finish_match(private.room_rounds,text,timestamptz),
  public.sync_room_v2(uuid,text),
  public.start_room_round_v2(uuid,text,uuid,uuid,integer),
  public.set_rematch_ready_v2(uuid,text,uuid,boolean,integer),
  public.leave_room_v2(uuid,text,uuid),
  public.submit_room_action_v2(uuid,text,uuid,uuid,text,text,integer)
from public, anon, authenticated;
grant execute on function
  public.sync_room_v2(uuid,text),
  public.start_room_round_v2(uuid,text,uuid,uuid,integer),
  public.set_rematch_ready_v2(uuid,text,uuid,boolean,integer),
  public.leave_room_v2(uuid,text,uuid),
  public.submit_room_action_v2(uuid,text,uuid,uuid,text,text,integer)
to anon;
commit;
