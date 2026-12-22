-- Final activation step only after the round-aware path is verified.
-- Same allocation and join budgets as 002, for both generations of client.
begin;
set local lock_timeout = '5s';

create function private.allocate_room(p_token text, v_protocol integer, p_mode text,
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
  if p_difficulty is null or (p_mode='clinical' and p_difficulty<>'Beginner')
    or (p_mode='math' and p_difficulty not in ('Beginner','Average','Pro'))
    or (p_mode='trivia' and p_difficulty<>'General') then
    return '{"status":"unsupported_difficulty"}';
  end if;
  if (p_mode<>'trivia' and p_category is not null) or
    (p_mode='trivia' and (p_category is null or
      p_category not in ('General','Animals','Science','Objects','Geography'))) then
    return '{"status":"unsupported_category"}';
  end if;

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

create function private.claim_seat(p_code text, p_token text, v_legacy boolean)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  h bytea;
  r private.rooms%rowtype;
  t timestamptz;
begin
  if not private.allow_lobby_attempt('join') then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  h := private.lobby_token_hash(p_token);
  if h is null then return jsonb_build_object('status', 'invalid_token'); end if;
  if p_code is null or octet_length(p_code) > 32
     or upper(btrim(p_code)) !~ '^[A-HJ-NP-Z2-9]{6}$' then
    return jsonb_build_object('status', 'invalid_code');
  end if;

  -- Hold the lock through seat assignment and response construction.
  select * into r from private.rooms where code = upper(btrim(p_code)) for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  t := clock_timestamp();
  if t >= r.expires_at then return jsonb_build_object('status', 'expired'); end if;
  if r.closed_at is not null then return jsonb_build_object('status', 'closed'); end if;
  if v_legacy and r.protocol_version<>1 then return '{"status":"upgrade_required"}'; end if;
  if h = r.player1_token_hash then return jsonb_build_object('status', 'already_host'); end if;

  -- An old retry must not undo an explicit departure.
  if h = any(r.retired_guest_hashes) then
    return jsonb_build_object('status', 'left');
  end if;
  -- A retry by the current guest succeeds even when both seats are taken.
  if r.player2_token_hash is null then
    update private.rooms set player2_token_hash = h, player2_last_seen = t
      where id = r.id;
  elsif r.player2_token_hash <> h then
    return jsonb_build_object('status', 'full');
  end if;
  if v_legacy then return public.sync_room(r.id,p_token); end if;
  return public.sync_room_v2(r.id,p_token);
end;
$$;


create or replace function public.create_room(p_token text)
returns jsonb language sql security definer set search_path = ''
as $$
  select private.allocate_room(p_token,1,'clinical','Beginner',null);
$$;

-- 007's original three-argument signature remains callable for modes
-- without a category. The frontend supplies all four named arguments.
create or replace function public.create_room_v2(p_token text,p_mode text,p_difficulty text)
returns jsonb language sql security definer set search_path = ''
as $$
  select private.allocate_room(p_token,2,p_mode,p_difficulty,null);
$$;

create function public.create_room_v2(p_token text,p_mode text,p_difficulty text,p_category text)
returns jsonb language sql security definer set search_path = ''
as $$
  select private.allocate_room(p_token,2,p_mode,p_difficulty,p_category);
$$;

create or replace function public.join_room(p_code text,p_token text)
returns jsonb language sql security definer set search_path = ''
as $$
  select private.claim_seat(p_code,p_token,true);
$$;

create or replace function public.join_room_v2(p_code text,p_token text)
returns jsonb language sql security definer set search_path = ''
as $$
  -- Phase A clients already use this signature but cannot play protocol 2.
  -- Reject incompatible codes before reserving a seat for an older client.
  select private.room_with_metadata(private.claim_seat(p_code,p_token,true));
$$;

create function public.join_room_v2(p_code text,p_token text,p_protocol integer)
returns jsonb language sql security definer set search_path = ''
as $$
  select case when p_protocol=2 then private.claim_seat(p_code,p_token,false)
    else '{"status":"upgrade_required"}'::jsonb end;
$$;

revoke all on function private.allocate_room(text,integer,text,text,text),
  private.claim_seat(text,text,boolean), public.create_room_v2(text,text,text,text),
  public.join_room_v2(text,text,integer)
  from public,anon,authenticated;
grant execute on function public.create_room_v2(text,text,text,text),
  public.join_room_v2(text,text,integer) to anon;

alter table private.rooms drop constraint rooms_phase_a_v1_only;
commit;
