-- Apply after 005 as the same owner. Keep the Beginner, content shape,
-- foreign key and one-round-per-room constraints. No new browser access.
begin;

alter table private.cases drop constraint cases_id_check;
alter table private.room_rounds drop constraint room_rounds_case_id_check;
alter table private.rooms
  add column case_override_id text references private.cases(id);

-- Only the first Start reads the private override. Subsequent actions use
-- the case_id already stored on the round. CREATE OR REPLACE retains 005's ACL.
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
      from private.cases c
      where c.id = coalesce(r.case_override_id, 'after-the-shift')
        and c.difficulty = 'Beginner';
    if not found then return jsonb_build_object('status', 'case_unavailable'); end if;
    update private.rooms
      set expires_at = greatest(expires_at, scheduled + interval '3 minutes' + interval '5 minutes')
      where id = r.id;
  end if;

  -- One response builder for host Start, duplicate Start and both seats' sync.
  return public.sync_room(r.id, p_token);
end;
$$;

commit;
