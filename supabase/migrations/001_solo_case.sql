begin;

-- Keep private outside the Data API's exposed schemas. Run as the table owner.
create schema if not exists private;

create table private.cases (
  id text primary key check (id = 'after-the-shift'),
  title text not null,
  difficulty text not null check (difficulty = 'Beginner'),
  setting text not null,
  patient_dialogue text not null,
  question text not null,
  clues text[] not null check (cardinality(clues) = 3),
  options text[] not null check (cardinality(options) = 4),
  answer text not null check (answer = any(options)),
  accepted_answers text[] not null,
  source text not null,
  explanation text not null
);

-- The random run ID is a bearer credential. Keep it in memory.
-- Each clue request UUID's position is its awarded clue number.
create table private.solo_runs (
  id uuid primary key default gen_random_uuid(),
  case_id text not null references private.cases(id),
  clue_requests uuid[] not null default '{}' check (cardinality(clue_requests) <= 3),
  revealed_clues text[] not null default '{}' check (cardinality(revealed_clues) = cardinality(clue_requests)),
  assisted boolean not null default false check (not assisted or cardinality(clue_requests) = 3),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  final_request uuid,
  final_guess text,
  final_result jsonb,
  check (num_nonnulls(completed_at, final_request, final_guess, final_result) in (0, 4))
);

alter table private.cases enable row level security;
alter table private.solo_runs enable row level security;
revoke all on private.cases, private.solo_runs from public, anon, authenticated;

create function public.start_after_the_shift()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  c private.cases%rowtype;
  run_id uuid;
begin
  select * into strict c from private.cases where id = 'after-the-shift';
  insert into private.solo_runs(case_id) values (c.id) returning id into run_id;
  return jsonb_build_object(
    'runId', run_id, 'title', c.title, 'difficulty', c.difficulty,
    'setting', c.setting, 'patientDialogue', c.patient_dialogue,
    'question', c.question, 'totalClues', cardinality(c.clues)
  );
end;
$$;

-- Generate one UUID per click and reuse it on transport retries.
-- Snapshot each awarded clue so a retry returns its original text.
create function public.reveal_next_clue(p_run_id uuid, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  r private.solo_runs%rowtype;
  n integer;
  clue_text text;
begin
  select * into r from private.solo_runs where id = p_run_id for update;
  if not found or p_request_id is null then
    raise exception 'Invalid request';
  end if;

  n := array_position(r.clue_requests, p_request_id);
  if n is null then
    if r.completed_at is not null or cardinality(r.clue_requests) >= 3 then
      raise exception 'No further clues available';
    end if;
    n := cardinality(r.clue_requests) + 1;
    select c.clues[n] into strict clue_text from private.cases c where c.id = r.case_id;
    update private.solo_runs
      set clue_requests = array_append(clue_requests, p_request_id),
          revealed_clues = array_append(revealed_clues, clue_text)
      where id = r.id;
  else
    clue_text := r.revealed_clues[n];
  end if;
  return jsonb_build_object('clueNumber', n, 'clue', clue_text);
end;
$$;

create function public.enable_assisted_solve(p_run_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  case_key text;
begin
  update private.solo_runs set assisted = true
    where id = p_run_id and completed_at is null and cardinality(clue_requests) = 3
    returning case_id into case_key;
  if not found then
    raise exception 'Assisted Solve unavailable';
  end if;
  return (select jsonb_build_object('options', c.options)
          from private.cases c where c.id = case_key);
end;
$$;

-- Reuse the submission UUID and original guess only when retrying.
-- Require the expected mode so a delayed typed guess cannot spend the assisted attempt.
create function public.submit_guess(
  p_run_id uuid, p_request_id uuid, p_guess text, p_assisted boolean
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  r private.solo_runs%rowtype;
  c private.cases%rowtype;
  normalized text;
  correct boolean;
  result jsonb;
begin
  select * into r from private.solo_runs where id = p_run_id for update;
  if not found or p_request_id is null or p_guess is null
     or p_assisted is distinct from r.assisted then
    raise exception 'Invalid submission';
  end if;
  if r.completed_at is not null then
    if r.final_request = p_request_id and r.final_guess = p_guess then
      return r.final_result;
    end if;
    raise exception 'Round completed';
  end if;

  select * into strict c from private.cases where id = r.case_id;
  normalized := lower(btrim(regexp_replace(p_guess, '[[:space:]]+', ' ', 'g')));
  if normalized = '' or (r.assisted and not (p_guess = any(c.options))) then
    raise exception 'Invalid submission';
  end if;
  select exists (
    select 1 from unnest(array_prepend(c.answer, c.accepted_answers)) as a(value)
    where lower(btrim(regexp_replace(a.value, '[[:space:]]+', ' ', 'g'))) = normalized
  ) into correct;

  if not correct and not r.assisted then
    return jsonb_build_object('status', 'incorrect');
  end if;

  result := jsonb_build_object(
    'status', case when correct then 'solved' else 'unsolved' end,
    'answer', c.answer, 'acceptedAnswers', c.accepted_answers,
    'explanation', c.explanation
  );
  update private.solo_runs
    set completed_at = clock_timestamp(), final_request = p_request_id,
        final_guess = p_guess, final_result = result
    where id = r.id;
  return result;
end;
$$;

revoke all on function
  public.start_after_the_shift(),
  public.reveal_next_clue(uuid, uuid),
  public.enable_assisted_solve(uuid),
  public.submit_guess(uuid, uuid, text, boolean)
from public, anon, authenticated;

grant execute on function
  public.start_after_the_shift(),
  public.reveal_next_clue(uuid, uuid),
  public.enable_assisted_solve(uuid),
  public.submit_guess(uuid, uuid, text, boolean)
to anon;

commit;
