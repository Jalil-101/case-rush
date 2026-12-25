-- Case Rush c15999e | Run this single SELECT as the 007 owner before 008.
-- Uses effective objects, not CLI history. Contains no calls to game RPCs.
-- Only a clean 007 baseline should pass. Run outside any long-lived transaction.
-- Fingerprints are drift indicators, not security checks. Inspect mismatches
-- before proceeding: even a comment or PostgreSQL deparser change can affect them.
-- Tables: ordered columns, types, nullability, defaults and validated constraints.
-- Functions: named arguments, result, language, security, strictness, volatility,
-- configuration and body (CR removed). ACLs and owners are checked separately.
with expected(obj,sig) as (values
('cases','01d37a9a69e4d1e42c2f670f00e69af4'),
('lobby_limits','c991edb278f92adf3bb6b6d149990dc0'),
('private.allow_lobby_attempt','0d036ce364b049f01b0d6af6ceccea44'),
('private.finalize_room_round','636ced4e20c5c77d044155c2679eebae'),
('private.lobby_token_hash','9a3aaae4166d90c8272843efb533c3b9'),
('private.lock_room_action','b81e38c05de244652c3b4e019927b5b5'),
('private.lock_round_progress','b16f12b4c0cfea0824b033e5cc1d42dd'),
('private.room_with_metadata','2293cc05b5be1af2131e2a0da1bba173'),
('public.create_room','3fab35e78057d50b5014f362e2eaee00'),
('public.create_room_v2','ae9ad2762cb7edd2285f70d0847d4ef9'),
('public.enable_assisted_solve','821f72e8ff2e0d0ec7586ff2f6d44e59'),
('public.join_room','f2fd8538d9f502a70d695d193c410b3f'),
('public.join_room_v2','203ac795d2664461e1addefa3a748d97'),
('public.leave_room','5e1c04ab42d6841456ba610e2c78146d'),
('public.reveal_next_clue','31d824ba1d2febe317d60d94f8162daa'),
('public.reveal_room_clue','b1b3fca1e8ae29731f999936aa2ed921'),
('public.start_after_the_shift','da5841831870e0435c69bc829df5c98e'),
('public.start_room_round','4477e2b47e72f71aa750be2af1f3d146'),
('public.submit_guess','3e10fbe37911e9b0a371e8904b019a40'),
('public.submit_room_guess','9f125550a7e6cf7b15902fc5951b4879'),
('public.sync_room','5ced66f9989271fddf7d4c588258da04'),
('public.sync_room_v2','849ce14752b041b02f8d9161340e3b83'),
('room_rounds','be2d272ab0e08781015ecaf10986a467'),
('rooms','533cee3c021bc3df788f12b20a0a7ee6'),
('round_seat_progress','e447901193032a429fe9a0ee143555bf'),
('solo_runs','392caa506ad60f524cb111de124593b9')
),
t as (
 select c.*, md5(
   (select string_agg(concat_ws(':',a.attname,format_type(a.atttypid,a.atttypmod),
      a.attnotnull,pg_get_expr(d.adbin,d.adrelid)),',' order by a.attnum)
    from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped)
   || '|' ||
   (select string_agg(k.conname||':'||replace(pg_get_constraintdef(k.oid),'private.',''),
      ',' order by k.conname collate "C")
    from pg_constraint k where k.conrelid=c.oid and k.contype<>'n' and k.convalidated)
 ) as sig
 from pg_class c where c.relnamespace=to_regnamespace('private') and c.relkind='r'
),
f as (
 select p.*, n.nspname||'.'||p.proname as fn,
   md5(concat_ws('|',replace(pg_get_function_arguments(p.oid),'private.',''),
     pg_get_function_result(p.oid),l.lanname,p.prosecdef,p.proisstrict,p.provolatile,
     p.proconfig::text,trim(both chr(10) from replace(p.prosrc,chr(13),'')))) as sig
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 join pg_language l on l.oid=p.prolang
 where n.nspname in ('public','private')
),
tabs as (
 select t.* from t join expected e on e.obj=t.relname
),
routines as (
 select f.* from f join expected e on e.obj=f.fn
),
actual as (
 select relname::text obj,sig from tabs union all select fn,sig from routines
),
drift as (
 select e.obj from expected e left join actual a using(obj)
 group by e.obj,e.sig having count(a.obj)<>1 or min(a.sig) is distinct from e.sig
),
issues(msg) as (
 select 'Check owner role, writable primary, UTF8, SQL/PLpgSQL and schema permissions'
 where current_setting('transaction_read_only')<>'off' or pg_is_in_recovery()
    or current_setting('server_encoding')<>'UTF8'
    or to_regprocedure('pg_catalog.gen_random_uuid()') is null
    or to_regprocedure('pg_catalog.sha256(bytea)') is null
    or exists(select from unnest(array['sql','plpgsql']) l
      where not exists(select from pg_language where lanname=l and has_language_privilege(oid,'USAGE')))
    or exists(select from unnest(array['public','private']) s
      where not exists(select from pg_namespace where nspname=s
        and has_schema_privilege(oid,'CREATE') and has_schema_privilege(oid,'USAGE')))
 union all
 select 'Check API roles, schema grants and RLS bypass: '||r
 from unnest(array['anon','authenticated']) r
 where not exists(select from pg_roles where rolname=r and not rolsuper and not rolbypassrls
    and has_schema_privilege(oid,to_regnamespace('public'),'USAGE')
    and not has_schema_privilege(oid,to_regnamespace('public'),'CREATE')
    and not has_schema_privilege(oid,to_regnamespace('private'),'CREATE,USAGE'))
 union all
 select 'Compare with 001-007 (missing, altered or overloaded): '||obj from drift
 union all
 select 'Check owner, RLS, policies, constraints, indexes or grants: private.'||relname
 from tabs t where relowner<>current_user::regrole or not relrowsecurity or relforcerowsecurity
    or exists(select from pg_policy where polrelid=t.oid)
    or exists(select from pg_constraint where conrelid=t.oid and not convalidated)
    or exists(select from pg_index where indrelid=t.oid and not (indisvalid and indisready))
    or exists(select from pg_roles where rolname in ('anon','authenticated')
      and (has_table_privilege(oid,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        or has_any_column_privilege(oid,t.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
 union all
 select 'Check owner or EXECUTE grants: '||fn from routines
 where proowner<>current_user::regrole
    or has_function_privilege(to_regrole('anon'),oid,'EXECUTE')<>(pronamespace=to_regnamespace('public'))
    or has_function_privilege(to_regrole('authenticated'),oid,'EXECUTE')
    or exists(select from aclexplode(coalesce(proacl,acldefault('f',proowner))) where grantee=0)
 union all
 select 'Check nonstandard app triggers: private.'||t.relname from tabs t
 where exists(select from pg_trigger where tgrelid=t.oid and not tgisinternal)
 union all
 select 'Review unexpected 009 column: private.'||t.relname||'.'||a.attname
 from tabs t join pg_attribute a on a.attrelid=t.oid and a.attnum>0 and not a.attisdropped
 where (t.relname='rooms' and a.attname in ('category','revision','consent_changed','host_ready','guest_ready'))
    or (t.relname='room_rounds' and a.attname in ('round_number','start_request_id','content','first_solver'))
    or (t.relname='round_seat_progress' and a.attname in ('answered','correct','elapsed_ms'))
 union all
 select 'Check missing drop target: private.'||x.tab||'.'||x.con
 from (values ('rooms','rooms_phase_a_v1_only'),('room_rounds','room_rounds_room_id_key')) x(tab,con)
 where not exists(select from pg_constraint k where k.conrelid=to_regclass('private.'||x.tab)
                  and k.conname=x.con and k.convalidated)
 union all
 select 'Resolve conflicting constraint: private.'||t.relname||'.'||k.conname
 from tabs t join pg_constraint k on k.conrelid=t.oid
 where (t.relname='rooms' and k.conname='supported_settings')
    or (t.relname='room_rounds' and k.conname='round_content')
 union all
 select 'Check Data API settings: private must stay unexposed'
 where 'private'=any(string_to_array(regexp_replace(current_setting('pgrst.db_schemas',true),'[ "]+','','g'),','))
 union all
 select 'Resolve existing relation or type: private.'||x
 from unnest(array['trivia_questions','trivia_questions_pkey','trivia_questions_prompt_key',
   'trivia_days','trivia_days_pkey','trivia_attempts','trivia_attempts_pkey','trivia_daily_ranks',
   'room_receipts','room_receipts_pkey','room_rounds_room_id_round_number_key',
   'room_rounds_room_id_start_request_id_key']) x
 where to_regclass('private.'||x) is not null or to_regtype('private.'||x) is not null
 union all
 select 'Resolve function collision: '||fn from f where fn in (
   'private.draw_trivia','public.daily_trivia','private.legacy_seat','private.sync_room',
   'private.start_room_round','private.leave_room','private.reveal_room_clue',
   'private.submit_room_guess','private.draw_math','private.match_lock','private.finish_match',
   'public.start_room_round_v2','public.set_rematch_ready_v2','public.leave_room_v2',
   'public.submit_room_action_v2','private.allocate_room','private.claim_seat')
 union all
 select 'Review other app grants or external default privileges on moved RPC: '||fn
 from routines r where fn in ('public.sync_room','public.start_room_round','public.leave_room',
   'public.reveal_room_clue','public.submit_room_guess') and exists (
    select from aclexplode(r.proacl) a join pg_roles u on u.oid=a.grantee
    where u.oid<>r.proowner and u.rolname not in ('anon','authenticated')
      and not u.rolsuper and not u.rolbypassrls
      and has_schema_privilege(u.oid,to_regnamespace('private'),'USAGE'))
 union all
 select 'Review dependency on moved RPC: '||fn from routines r
 where fn in ('public.sync_room','public.start_room_round','public.leave_room',
              'public.reveal_room_clue','public.submit_room_guess')
   and exists(select from pg_depend where refclassid='pg_proc'::regclass and refobjid=r.oid)
 union all
 select 'Review dependent objects before dropping room_rounds_room_id_key'
 from pg_constraint c where c.conrelid=to_regclass('private.room_rounds')
   and c.conname='room_rounds_room_id_key' and exists(
     select from pg_depend where deptype='n' and (
       (refclassid='pg_class'::regclass and refobjid=c.conindid) or
       (refclassid='pg_constraint'::regclass and refobjid=c.oid)))
 union all
 select 'Wait for other locks on private.'||t.relname from tabs t
 where t.relname in ('rooms','room_rounds','round_seat_progress')
   and exists(select from pg_locks where relation=t.oid and pid is distinct from pg_backend_pid()
     and database=(select oid from pg_database where datname=current_database()))
),
-- Only issue fixed SELECTs against known accessible application tables.
-- Delaying their parsing lets a missing table or column produce a FAIL row.
data_issues as (
 select unnest(xpath('/table/row/msg/text()',case
   when exists(select from drift where obj not like '%.%')
     or exists(select from tabs where relowner<>current_user::regrole or relforcerowsecurity)
     or has_schema_privilege(to_regnamespace('private'),'USAGE') is not true
   then xmlparse(document '<table><row><msg>Data checks skipped. Resolve schema or ownership first.</msg></row></table>')
   else query_to_xml($checks$
     select 'Restore create/join budget rows before opening rooms' as msg
       where (select count(*) from private.lobby_limits where action in ('create','join'))<>2
     union all
     select 'Verify default Beginner case provisioning'
       where not exists(select from private.cases where id='after-the-shift' and difficulty='Beginner')
     union all
     select 'Review invalid Beginner openings, clues, choices or answers: '||count(*)
     from private.cases c where difficulty<>'Beginner' or array_lower(clues,1)<>1
       or array_ndims(clues)<>1 or array_ndims(options)<>1
       or (answer=any(options)) is not true
       or (select count(distinct lower(btrim(x))) from unnest(options) x)<>4
       or exists(select from unnest(clues||options||array[title,setting,patient_dialogue,question,answer,explanation]) x
                 where nullif(btrim(x),'') is null)
     having count(*)>0
     union all
     select 'Review incompatible v1 rooms, seat hashes or overrides: '||count(*)
     from private.rooms r where (mode,difficulty,protocol_version) is distinct from ('clinical'::text,'Beginner'::text,1)
       or octet_length(player1_token_hash)<>32 or octet_length(player2_token_hash)<>32
       or (case_override_id is not null and not exists(
         select from private.cases where id=r.case_override_id and difficulty='Beginner'))
     having count(*)>0
     union all
     select 'Inspect duplicate round assignments: '||count(*) from (
       select room_id from private.room_rounds group by room_id having count(*)>1
     ) duplicates having count(*)>0
     union all
     select 'Inspect legacy round links, seats or result integrity: '||count(*)
     from private.room_rounds g left join private.rooms r on r.id=g.room_id
     left join private.cases c on c.id=g.case_id
     where r.id is null or c.id is null or g.difficulty<>'Beginner'
        or (r.closed_at is null and r.player2_token_hash is null)
        or (g.finished_at is not null and
          (g.final_result->>'outcome' is null or g.final_result->>'outcome' not in ('winner','draw','no_winner')))
     having count(*)>0
     union all
     select 'Inspect private seat links, clue counts or frozen scores: '||count(*)
     from private.round_seat_progress p left join private.room_rounds g on g.id=p.round_id
     where g.id is null or (g.started_at is not null and p.solved and
        (p.solved_at is null or p.elapsed_seconds is null or
         p.adjusted_seconds is distinct from p.elapsed_seconds+60*cardinality(p.clue_requests)))
     having count(*)>0
     union all
     select 'Wait for active matches or connected rooms to clear: '||count(*)
     from private.rooms r left join private.room_rounds g on g.room_id=r.id
     where r.closed_at is null and r.expires_at>now() and (
       greatest(r.player1_last_seen,r.player2_last_seen)>now()-interval '15 seconds'
       or (g.id is not null and g.finished_at is null and (g.deadline_at is null or g.deadline_at>now())))
     having count(*)>0
   $checks$,false,false,'') end))::text as msg
),
failures as (select msg from issues union select msg from data_issues)
select case when count(*)=0 then 'PASS' else 'FAIL' end as preflight,
       count(*) as failures, string_agg(msg,E'\n' order by msg) as details
from failures;
