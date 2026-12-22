-- Phase A. Apply after 006 as the same owner. No changes to legacy RPCs.
begin;
set local lock_timeout = '5s';

alter table private.rooms
  add column mode text not null default 'clinical',
  add column difficulty text not null default 'Beginner',
  add column protocol_version smallint not null default 1,
  add constraint rooms_mode check (mode in ('clinical', 'math', 'trivia')),
  add constraint rooms_protocol check (protocol_version in (1, 2)),
  add constraint rooms_legacy_settings check (
    protocol_version <> 1 or (mode = 'clinical' and difficulty = 'Beginner')
  ),
  -- Legacy join and gameplay assume every room is compatible. Keep this
  -- until all legacy entry points are isolated and v2 gameplay is tested.
  add constraint rooms_phase_a_v1_only check (protocol_version = 1);

-- Called only with the output of an authenticated legacy RPC, while that
-- RPC's room lock is still held. Never expose metadata on a failed request.
create function private.room_with_metadata(p_snapshot jsonb)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  r private.rooms%rowtype;
begin
  if not (p_snapshot ? 'roomId') then return p_snapshot; end if;
  select * into strict r from private.rooms where id = (p_snapshot->>'roomId')::uuid;
  return p_snapshot || jsonb_build_object(
    'mode', r.mode, 'difficulty', r.difficulty, 'protocolVersion', r.protocol_version
  );
end;
$$;

create function public.join_room_v2(p_code text, p_token text)
returns jsonb language sql security definer set search_path = ''
as $$
  select private.room_with_metadata(public.join_room(p_code, p_token));
$$;

create function public.sync_room_v2(p_room_id uuid, p_token text)
returns jsonb language sql security definer set search_path = ''
as $$
  select private.room_with_metadata(public.sync_room(p_room_id, p_token));
$$;

-- Fail closed. Never downgrade a v2 create to an implicit v1 reservation.
create function public.create_room_v2(p_token text, p_mode text, p_difficulty text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not private.allow_lobby_attempt('create') then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  if private.lobby_token_hash(p_token) is null then
    return jsonb_build_object('status', 'invalid_token');
  end if;
  if p_mode is distinct from 'clinical' then
    return jsonb_build_object('status', 'unsupported_mode');
  end if;
  if p_difficulty is distinct from 'Beginner' then
    return jsonb_build_object('status', 'unsupported_difficulty');
  end if;
  return jsonb_build_object('status', 'v2_disabled');
end;
$$;

revoke all on function private.room_with_metadata(jsonb),
  public.create_room_v2(text, text, text), public.join_room_v2(text, text),
  public.sync_room_v2(uuid, text) from public, anon, authenticated;
grant execute on function public.create_room_v2(text, text, text),
  public.join_room_v2(text, text), public.sync_room_v2(uuid, text) to anon;

commit;
