-- Apply after 010 as the same owner. Only an explicit Leave forfeits.
begin;
set local lock_timeout = '5s';

-- Both RPCs use the same room lock as Start, answers and deadline scoring.
-- The v1 wrapper is safe without a round argument because v1 has no rematch.
create function private.exit_room(p_room_id uuid, p_token text, p_protocol integer,
                                  p_expected_round_id uuid)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  ctx record;
  r private.rooms;
  g private.room_rounds;
  result jsonb;
begin
  select * into ctx from private.match_lock(p_room_id,p_token);
  if ctx.failure is not null then return jsonb_build_object('status',ctx.failure); end if;
  r := ctx.r;
  g := ctx.g;
  if r.protocol_version <> p_protocol then
    return jsonb_build_object('status',case when p_protocol=1 then 'invalid_session' else 'invalid_request' end);
  end if;
  if p_protocol=2 and g.id is distinct from p_expected_round_id then
    return '{"status":"stale_round"}';
  end if;

  if g.started_at is not null and g.finished_at is null then
    if ctx.stamp >= g.deadline_at then
      -- The timer may have expired before either client polled for results.
      perform private.finish_match(g,r.mode,ctx.stamp);
    else
      result := jsonb_build_object('outcome','winner','winnerSeat',3-ctx.seat,
                                   'forfeitedSeat',ctx.seat);
      -- Keep the two-player shape for older 010 clients, without disclosing
      -- case answers, private clues or a partial Trivia answer history.
      if r.mode <> 'clinical' then
        select result || jsonb_build_object('players',jsonb_agg(jsonb_build_object(
          'elapsedMs',elapsed_ms,'correct',correct,'answered',answered
        ) order by seat)) into result
        from private.round_seat_progress where round_id=g.id;
      end if;
      -- Countdown exits are terminal too. 005 requires finished_at within
      -- the scheduled window, so the earliest legal finish is started_at.
      update private.room_rounds
        set finished_at=greatest(ctx.stamp,g.started_at), final_result=result
        where id=g.id and finished_at is null;
    end if;
  end if;

  if p_protocol=2 and (case when ctx.seat=1 then r.player1_last_seen
                           else r.player2_last_seen end) <> '-infinity'::timestamptz then
    update private.rooms set revision=revision+1, consent_changed[ctx.seat]=revision+1,
      host_ready=host_ready and ctx.seat<>1, guest_ready=guest_ready and ctx.seat<>2
      where id=r.id;
  end if;
  -- Retain the original lobby release/closure and post-Start seat reservation.
  return private.leave_room(r.id,p_token);
end;
$$;
revoke all on function private.exit_room(uuid,text,integer,uuid) from public,anon,authenticated;

-- CREATE OR REPLACE retains the 009 grants and PostgREST parameter names.
create or replace function public.leave_room(p_room_id uuid,p_token text)
returns jsonb language sql security definer set search_path = ''
as $$
  select private.exit_room(p_room_id,p_token,1,null);
$$;

create or replace function public.leave_room_v2(p_room_id uuid,p_token text,p_expected_round_id uuid)
returns jsonb language sql security definer set search_path = ''
as $$
  select private.exit_room(p_room_id,p_token,2,p_expected_round_id);
$$;

commit;
