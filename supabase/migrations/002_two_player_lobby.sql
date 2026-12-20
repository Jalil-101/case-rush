-- Draft for a small two-device test. Apply after 001 as the table owner.
-- Generate a fresh 32-byte random token per create/join intent, encoded as
-- 64 lowercase hex characters. Reuse it across retries. Send in POST bodies
-- over HTTPS only. Never put tokens in URLs or log request bodies.
begin;

create table private.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  player1_token_hash bytea not null unique,
  player2_token_hash bytea,
  retired_guest_hashes bytea[] not null default '{}',
  player1_last_seen timestamptz not null,
  player2_last_seen timestamptz,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  closed_at timestamptz,
  check (player1_token_hash <> player2_token_hash),
  check ((player2_token_hash is null) = (player2_last_seen is null)),
  check (expires_at > created_at)
);

-- Shared test budgets, including malformed calls and retries. No IP or user
-- identity is assumed. An attacker can exhaust these for everyone. These
-- counters limit admitted work, not inbound HTTP traffic or sync/leave calls.
create table private.lobby_limits (
  action text primary key check (action in ('create', 'join')),
  window_start timestamptz not null,
  attempts integer not null check (attempts >= 0)
);
insert into private.lobby_limits values
  ('create', '-infinity', 0), ('join', '-infinity', 0);

alter table private.rooms enable row level security;
alter table private.lobby_limits enable row level security;
revoke all on private.rooms, private.lobby_limits from public, anon, authenticated;

-- A separate row lock per action serializes quota updates. Return expected
-- errors as JSON instead of raising so denied guesses count on commit.
create function private.allow_lobby_attempt(p_action text)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  budget private.lobby_limits%rowtype;
  t timestamptz;
begin
  select * into strict budget from private.lobby_limits
    where action = p_action for update;
  t := clock_timestamp();
  if t >= budget.window_start + interval '1 minute' then
    update private.lobby_limits set window_start = t, attempts = 1
      where action = p_action;
  elsif budget.attempts >= (case p_action when 'create' then 6 else 30 end) then
    return false;
  else
    update private.lobby_limits set attempts = attempts + 1 where action = p_action;
  end if;
  return true;
end;
$$;

create function private.lobby_token_hash(p_token text)
returns bytea language sql immutable strict security invoker set search_path = ''
as $$
  select case when octet_length(p_token) = 64 and p_token ~ '^[0-9a-f]{64}$'
    then sha256(decode(p_token, 'hex')) end
$$;

revoke all on function private.allow_lobby_attempt(text), private.lobby_token_hash(text)
  from public, anon, authenticated;

-- Sync is the only status reader. A stale heartbeat never frees a seat.
create function public.sync_room(p_room_id uuid, p_token text)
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
    'roomId', r.id, 'roomCode', r.code, 'yourSeat', seat,
    'player1Connected', host_online, 'player2Connected', guest_online,
    'connectedCount', host_online::integer + guest_online::integer,
    'status', case when host_online and guest_online then 'ready' else 'waiting' end
  );
end;
$$;

create function public.create_room(p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  h bytea;
  room_id uuid;
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  entropy bytea;
  candidate text;
  t timestamptz;
begin
  if not private.allow_lobby_attempt('create') then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  h := private.lobby_token_hash(p_token);
  if h is null then return jsonb_build_object('status', 'invalid_token'); end if;

  -- The host hash is the idempotency key, even after closure or expiry.
  -- The budget row stays locked through commit. Unique indexes also guard
  -- against duplicate hosts and accidental code collisions.
  for attempt in 1..8 loop
    select id into room_id from private.rooms where player1_token_hash = h;
    if found then return public.sync_room(room_id, p_token); end if;

    -- First six bytes of a v4 UUID precede its fixed version/variant bits.
    -- The 32-character alphabet gives six independent five-bit symbols.
    entropy := uuid_send(gen_random_uuid());
    candidate := '';
    for i in 0..5 loop
      candidate := candidate || substr(alphabet, 1 + get_byte(entropy, i) % 32, 1);
    end loop;
    t := clock_timestamp();
    insert into private.rooms(code, player1_token_hash, player1_last_seen, created_at, expires_at)
      values (candidate, h, t, t, t + interval '15 minutes')
      on conflict do nothing returning id into room_id;
    if found then return public.sync_room(room_id, p_token); end if;
  end loop;
  return jsonb_build_object('status', 'try_again');
end;
$$;

create function public.join_room(p_code text, p_token text)
returns jsonb language plpgsql security definer set search_path = ''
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
  return public.sync_room(r.id, p_token);
end;
$$;

create function public.leave_room(p_room_id uuid, p_token text)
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

revoke all on function
  public.create_room(text), public.join_room(text, text),
  public.sync_room(uuid, text), public.leave_room(uuid, text)
from public, anon, authenticated;

grant execute on function
  public.create_room(text), public.join_room(text, text),
  public.sync_room(uuid, text), public.leave_room(uuid, text)
to anon;

commit;
