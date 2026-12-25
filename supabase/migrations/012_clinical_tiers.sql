-- After 011, as the same owner. Apply the private launch seed next.
-- v1 keeps rooms_legacy_settings and the original solo and room RPCs.
begin;
set local lock_timeout = '5s';

alter table private.cases
  drop constraint cases_difficulty_check,
  add constraint cases_difficulty_check check (difficulty in ('Beginner','Average','Pro'));

alter table private.rooms
  drop constraint supported_settings,
  add constraint supported_settings check (
    (mode in ('clinical','math') and difficulty in ('Beginner','Average','Pro') and category is null) or
    (mode = 'trivia' and difficulty = 'General' and category is not null
      and category in ('General','Animals','Science','Objects','Geography'))
  );

create function public.start_solo_case(p_difficulty text, p_previous_run_id uuid default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  c private.cases%rowtype;
  run_id uuid;
begin
  select * into c from private.cases
    where difficulty=p_difficulty
    order by (id is distinct from (select case_id from private.solo_runs where id=p_previous_run_id)) desc,
             random() limit 1;
  if not found then raise exception 'Case unavailable'; end if;
  insert into private.solo_runs(case_id) values (c.id) returning id into run_id;
  return jsonb_build_object(
    'runId', run_id, 'title', c.title, 'difficulty', c.difficulty,
    'setting', c.setting, 'patientDialogue', c.patient_dialogue,
    'question', c.question, 'totalClues', cardinality(c.clues)
  );
end;
$$;
revoke all on function public.start_solo_case(text,uuid) from public,anon,authenticated;
grant execute on function public.start_solo_case(text,uuid) to anon;

-- Retain the signatures, grants, budgets and round locking from 009/010.
create or replace function private.allocate_room(p_token text, v_protocol integer, p_mode text,
  p_difficulty text, p_category text)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  h bytea;
  room_id uuid;
  existing private.rooms;
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  entropy bytea;
  candidate text;
  t timestamptz;
begin
  if not private.allow_lobby_attempt('create') then return '{"status":"rate_limited"}'; end if;
  h:=private.lobby_token_hash(p_token);
  if h is null then return '{"status":"invalid_token"}'; end if;
  if p_mode is null or p_mode not in ('clinical','math','trivia') then
    return '{"status":"unsupported_mode"}';
  end if;
  if p_difficulty is null or (p_mode in ('clinical','math') and p_difficulty not in ('Beginner','Average','Pro'))
    or (p_mode='trivia' and p_difficulty<>'General') then
    return '{"status":"unsupported_difficulty"}';
  end if;
  if (p_mode<>'trivia' and p_category is not null) or
    (p_mode='trivia' and (p_category is null or
      p_category not in ('General','Animals','Science','Objects','Geography'))) then
    return '{"status":"unsupported_category"}';
  end if;

  -- Don't open an empty tier in the interval before the private seed runs.
  if p_mode='clinical' and v_protocol=2 and not exists (
    select from private.cases where difficulty=p_difficulty
  ) then return '{"status":"case_unavailable"}'; end if;

  -- The host hash is the idempotency key, even after closure or expiry.
  -- The budget row stays locked through commit. Unique indexes also guard
  -- against duplicate hosts and accidental code collisions.
  for attempt in 1..8 loop
    select * into existing from private.rooms where player1_token_hash = h;
    if found then
      if (existing.protocol_version,existing.mode,existing.difficulty,existing.category)
          is distinct from (v_protocol,p_mode,p_difficulty,p_category) then
        return '{"status":"invalid_request"}';
      end if;
      room_id:=existing.id;
      exit;
    end if;

    -- First six bytes of a v4 UUID precede its fixed version/variant bits.
    -- The 32-character alphabet gives six independent five-bit symbols.
    entropy := uuid_send(gen_random_uuid());
    candidate := '';
    for i in 0..5 loop
      candidate := candidate || substr(alphabet, 1 + get_byte(entropy, i) % 32, 1);
    end loop;
    t := clock_timestamp();
    insert into private.rooms(code, player1_token_hash, player1_last_seen, created_at, expires_at,
      protocol_version, mode, difficulty, category)
      values (candidate, h, t, t, t + interval '15 minutes',v_protocol,p_mode,p_difficulty,p_category)
      on conflict do nothing returning id into room_id;
    exit when found;
  end loop;
  if room_id is null then return '{"status":"try_again"}'; end if;
  if v_protocol=1 then return public.sync_room(room_id,p_token); end if;
  return public.sync_room_v2(room_id,p_token);
end;
$$;

create or replace function public.start_room_round_v2(p_room_id uuid, p_token text, p_expected_round_id uuid,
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
      -- Honor 006 overrides, otherwise rotate within the selected tier.
      select * into c from private.cases
        where difficulty=r.difficulty
          and (r.case_override_id is null or id=r.case_override_id)
        order by (id is distinct from g.case_id) desc,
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

commit;
