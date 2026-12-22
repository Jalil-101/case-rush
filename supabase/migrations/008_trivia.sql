-- Apply as the owner after 007. The same draw powers both Trivia formats.
begin;
set local lock_timeout = '5s';

create table private.trivia_questions (
  id text primary key,
  topic text not null check (topic in ('Animals', 'Science', 'Objects', 'Geography')),
  prompt text not null unique,
  choices text[] not null check (cardinality(choices) = 4),
  answer text not null check (answer = any(choices))
);

-- Mirrors trivia-preview/questions.js. The integration test checks all rows.
insert into private.trivia_questions (id, topic, prompt, choices, answer)
select id, topic, prompt, options, options[1] from (values
  ('a1','Animals','Which of these is a reptile?',array['Turtle','Frog','Salmon','Rabbit']),
  ('a2','Animals','Which animal has eight arms?',array['Octopus','Lobster','Tuna','Seal']),
  ('a3','Animals','Which of these is a mammal?',array['Dolphin','Trout','Shark','Seahorse']),
  ('a4','Animals','Which insect grows from a caterpillar?',array['Butterfly','Beetle','Dragonfly','Bee']),
  ('a5','Animals','Which flightless bird nests in Antarctica?',array['Emperor penguin','Ostrich','Emu','Kiwi']),
  ('s1','Science','Which planet is closest to the Sun?',array['Mercury','Mars','Venus','Earth']),
  ('s2','Science','What is water called when it freezes solid?',array['Ice','Steam','Mist','Dew']),
  ('s3','Science','Which gas do people need to breathe?',array['Oxygen','Neon','Helium','Hydrogen']),
  ('s4','Science','What pulls a falling apple toward Earth?',array['Gravity','Friction','Magnetism','Buoyancy']),
  ('s5','Science','Which part of a sunflower absorbs soil water?',array['Roots','Petals','Seeds','Pollen']),
  ('o1','Objects','Which screwdriver tip is a single flat blade?',array['Flathead','Phillips','Hex','Torx']),
  ('o2','Objects','Which instrument measures temperature?',array['Thermometer','Barometer','Stopwatch','Scale']),
  ('o3','Objects','Which instrument is built to view galaxies?',array['Telescope','Microscope','Stethoscope','Magnifying glass']),
  ('o4','Objects','Which tool has marks for measuring length?',array['Ruler','Whisk','Stopwatch','Sieve']),
  ('o5','Objects','Which needle is designed to point north?',array['Compass needle','Sewing needle','Record player needle','Knitting needle']),
  ('g1','Geography','Which ocean covers the most area?',array['Pacific','Atlantic','Indian','Arctic']),
  ('g2','Geography','Which continent is Brazil on?',array['South America','Africa','Asia','Europe']),
  ('g3','Geography','What is the capital of France?',array['Paris','Madrid','Rome','Berlin']),
  ('g4','Geography','Which country is home to Mount Fuji?',array['Japan','China','Nepal','Thailand']),
  ('g5','Geography','Which continent contains the Sahara?',array['Africa','Asia','Australia','North America'])
) as bank(id,topic,prompt,options);

create function private.draw_trivia(p_category text)
returns jsonb language sql volatile security invoker set search_path = ''
as $$
  -- General draws one per topic plus one extra, then randomizes display order.
  with picked as (
    select q.*, row_number() over (partition by topic order by random()) as n
    from private.trivia_questions q
    where p_category = 'General' or topic = p_category
    order by n, random() limit 5
  )
  select jsonb_agg(jsonb_build_object(
    'id', id, 'topic', topic, 'prompt', prompt, 'answer', answer,
    'choices', (select jsonb_agg(choice order by random()) from unnest(choices) choice)
  ) order by random()) from picked having count(*) = 5;
$$;

create table private.trivia_days (
  day date primary key,
  questions jsonb not null check (jsonb_array_length(questions) = 5)
);

create table private.trivia_attempts (
  day date not null references private.trivia_days(day),
  player_hash bytea not null,
  nickname text not null default upper(left(gen_random_uuid()::text, 8)),
  released_at timestamptz not null,
  responses integer[] not null default '{}' check (cardinality(responses) <= 5),
  correct integer not null default 0 check (correct between 0 and cardinality(responses)),
  elapsed_ms integer not null default 0 check (elapsed_ms >= 0),
  finished_at timestamptz,
  check ((finished_at is not null) = (cardinality(responses) = 5)),
  primary key (day, player_hash)
);

create index trivia_daily_ranks on private.trivia_attempts(day, correct desc, elapsed_ms)
  where finished_at is not null;

alter table private.trivia_questions enable row level security;
alter table private.trivia_days enable row level security;
alter table private.trivia_attempts enable row level security;
revoke all on private.trivia_questions, private.trivia_days, private.trivia_attempts
  from public, anon, authenticated;
revoke all on function private.draw_trivia(text) from public, anon, authenticated;

-- One resumable run per browser credential per UTC day. Status never starts
-- the timer. Only the current prompt is visible before the result.
create function public.daily_trivia(
  p_token text, p_action text, p_day date, p_index integer, p_choice integer
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  h bytea := private.lobby_token_hash(p_token);
  today date := (clock_timestamp() at time zone 'UTC')::date;
  t timestamptz;
  a private.trivia_attempts%rowtype;
  questions jsonb;
  n integer;
  standings jsonb;
begin
  if h is null then return jsonb_build_object('status','invalid_token'); end if;
  if p_action is null or p_action not in ('status','start','answer') then
    return jsonb_build_object('status','invalid_request');
  end if;
  if p_action <> 'status' and p_day is distinct from today then
    return jsonb_build_object('status','day_changed');
  end if;
  if p_action = 'start' then
    if not exists (select from private.trivia_days where day = today) then
      insert into private.trivia_days(day, questions) values (today, private.draw_trivia('General'))
      on conflict (day) do nothing;
    end if;
    insert into private.trivia_attempts(day, player_hash, released_at)
      values (today, h, clock_timestamp()) on conflict (day, player_hash) do nothing;
  end if;
  select * into a from private.trivia_attempts
    where day = today and player_hash = h for update;
  t := clock_timestamp();
  if (t at time zone 'UTC')::date <> today then
    return jsonb_build_object('status','day_changed');
  end if;

  if a.day is not null and a.finished_at is null then
    select d.questions into strict questions from private.trivia_days d where d.day = today;
    n := cardinality(a.responses);
    -- The day and question index identify an answer slot. Replays and stale
    -- responses simply return authoritative state without resetting time.
    if p_action = 'answer' and p_index = n and p_choice between 0 and 3 then
      update private.trivia_attempts set
        responses = array_append(responses, p_choice),
        correct = correct + ((questions->n->'choices'->>p_choice) = (questions->n->>'answer'))::integer,
        elapsed_ms = elapsed_ms + greatest(0, round(extract(epoch from t - released_at)*1000)::integer),
        released_at = t,
        finished_at = case when n = 4 then t end
      where day = today and player_hash = h returning * into a;
      n := n + 1;
    end if;
    if n < 5 then
      return jsonb_build_object('status','playing','day',today,'index',n,
        'question', (questions->n) - 'answer' - 'id');
    end if;
  end if;

  -- Include the player's own position outside the first ten. Exact ties
  -- share a rank. No persistent player identifier is returned.
  select coalesce(jsonb_agg(jsonb_build_object(
    'rank', place, 'player', nickname, 'mine', mine, 'correct', correct, 'ms', elapsed_ms
  ) order by pos), '[]'::jsonb) into standings from (
    select nickname, player_hash = h as mine, correct, elapsed_ms,
      rank() over (order by correct desc, elapsed_ms) as place,
      row_number() over (order by correct desc, elapsed_ms, nickname) as pos
    from private.trivia_attempts where day = today and finished_at is not null
  ) ranked where pos <= 10 or mine;
  return jsonb_build_object(
    'status',case when a.finished_at is null then 'ready' else 'finished' end,
    'day',today,'standings',standings
  );
end;
$$;

revoke all on function public.daily_trivia(text,text,date,integer,integer)
  from public, anon, authenticated;
grant execute on function public.daily_trivia(text,text,date,integer,integer) to anon;
commit;
