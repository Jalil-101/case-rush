// node --test supabase/tests/010_rooms.test.cjs with PGlite on NODE_PATH.
// Promise.all queues requests on a single connection. This tests ordering
// and duplicate handling, not independent Postgres backend lock contention.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes, randomUUID: id } = require('node:crypto')
const { setup } = require('./fixture.cjs')
const { mathTemplates } = require('../../arcade-preview/questions.js')
const { bank } = require('../../trivia-preview/questions.js')

const token = () => randomBytes(32).toString('hex')
test('round-aware rooms, from an in-progress Phase A game', async t => {
  const { db, rpc, apply, owner } = await setup()
  t.after(() => db.close())
  const admin = (sql, params=[]) => owner(async () => (await db.query(sql,params)).rows)
  const reset = () => admin("update private.lobby_limits set attempts=0,window_start=now()")
  const advance = (roomId, seconds=5) => admin(`
    update private.room_rounds set started_at=now()-$2::int*interval '1s',
      deadline_at=now()+interval '3 minutes'-$2::int*interval '1s'
      where room_id=$1 and finished_at is null`, [roomId,seconds])
  const sync = (r,who) => rpc('sync_room_v2',r.roomId,who)
  const start = (r,who,request=id()) =>
    rpc('start_room_round_v2',r.roomId,who,r.roundId,request,r.revision)
  const ready = (r,who,flag=true) =>
    rpc('set_rematch_ready_v2',r.roomId,who,r.roundId,flag,r.revision)
  const create = (who,mode,level,category=null) => rpc('create_room_v2',who,mode,level,category)
  const join = (r,who) => rpc('join_room_v2',r.roomCode.toLowerCase(),who,2)
  const act = (r,who,verb,value=null,index=null,request=id()) =>
    rpc('submit_room_action_v2',r.roomId,who,r.roundId,request,verb,value,index)
  const h=token(), g=token(), outsider=token()
  const old=await rpc('create_room',h)
  await rpc('join_room_v2',old.roomCode,g)
  await rpc('start_room_round',old.roomId,h)
  await advance(old.roomId)
  await rpc('reveal_room_clue',old.roomId,g,id())
  const before=await sync(old,g)
  await owner(async () => {await apply(8);await apply(9)})
  assert.equal((await rpc('create_room_v2',token(),'clinical','Beginner')).status,'v2_disabled')
  await owner(() => apply(10))

  await t.test('legacy room retained; old and new clients, clues and scoring', async () => {
    const s=await sync(old,g)
    assert.equal(s.protocolVersion,1)
    assert.equal(s.round.id,before.round.id)
    assert.deepEqual(s.myProgress.revealedClues,['one'])
    assert.equal((await join(old,g)).yourSeat,2)
    assert.equal((await rpc('join_room_v2',old.roomCode,g)).protocolVersion,1)
    assert.equal((await rpc('join_room',old.roomCode,g)).yourSeat,2)
    assert.equal((await rpc('start_room_round',old.roomId,h)).round.id,before.round.id)
    for(const who of [g,h]) assert.equal((await rpc('submit_room_guess',old.roomId,who,id(),'alpha')).status,'solved')
    const end=await rpc('sync_room',old.roomId,h)
    assert.equal(end.result.winnerSeat,1)
    assert.equal((await start({...end,roundId:before.round.id,revision:0},h)).status,'invalid_request')
    const fresh=await rpc('create_room',token())
    assert.equal(fresh.status,'waiting')
  })

  await t.test('private tables and internal functions stay inaccessible', async () => {
    for(const table of ['room_receipts','room_rounds','round_seat_progress','rooms']) {
      await assert.rejects(db.query('select * from private.'+table),{code:'42501'})
    }
    const exposed=await admin(`select proname from pg_proc where pronamespace='private'::regnamespace
      and (has_function_privilege('anon',oid,'execute') or has_function_privilege('authenticated',oid,'execute'))`)
    assert.deepEqual(exposed,[])
    await db.exec('set role authenticated')
    try {await assert.rejects(sync(old,h),{code:'42501'})} finally {await db.exec('set role anon')}
  })

  await t.test('reject invalid settings, malformed, nonexistent, expired and closed rooms', async () => {
    await reset()
    for(const [mode,level,category,status] of [
      [null,'Beginner',null,'unsupported_mode'],['clinical','Average',null,'unsupported_difficulty'],
      ['math',null,null,'unsupported_difficulty'],['math','Pro','Animals','unsupported_category'],
      ['trivia','General',null,'unsupported_category'],['trivia','General','foo','unsupported_category']
    ]) assert.equal((await create(token(),mode,level,category)).status,status)
    assert.equal((await create(token(),'math','Pro')).status,'rate_limited')
    await reset()
    for(const code of [null,' ','ABCDE','ABCDEF0','II00OO']) {
      assert.equal((await rpc('join_room_v2',code,token(),2)).status,'invalid_code')
    }
    assert.equal((await rpc('join_room_v2','ABC234',token(),2)).status,'not_found')
    const who=token(), room=await create(who,'math','Pro')
    await admin("update private.rooms set created_at=now()-interval '1 hour',expires_at=now()-interval '1 second' where id=$1",[room.roomId])
    assert.equal((await sync(room,who)).status,'expired')
    assert.equal((await join(room,g)).status,'expired')
    const b=await create(g,'math','Average')
    assert.equal((await rpc('leave_room_v2',b.roomId,g,null)).status,'closed')
    assert.equal((await join(b,who)).status,'closed')
  })

  await t.test('server Math templates match all 14 practice generators', async () => {
    for(const [level,templates] of Object.entries(mathTemplates)) {
      const expected=new Set()
      for(const [key,fn] of Object.entries(templates))
        for(let a=3;a<=10;a++) for(let b=2;b<=9;b++) for(let c=2;c<=6;c++) {
          const [q,n]=fn(a,b,c)
          expected.add(JSON.stringify([key,q.endsWith('?')?q:q+'?',n]))
        }
      const seen=new Set()
      for(const {v} of await admin('select private.draw_math($1,null) v from generate_series(1,300)',[level])) {
        assert.ok(expected.has(JSON.stringify([v.template,v.prompt,v.answer])))
        seen.add(v.template)
      }
      assert.equal(seen.size,Object.keys(templates).length)
    }
  })

  await t.test('Trivia equal accuracy uses server time, even when guest finishes first', async () => {
    await reset()
    const host=token(), guest=token()
    const room=await create(host,'trivia','General','General')
    await join(room,guest)
    const round=await start(room,host)
    await advance(room.roomId,3)
    for(let index=0;index<5;index++){
      const q=(await sync(round,guest)).round.question
      const answer=bank.find(item=>item.prompt===q.prompt).answer
      await act(round,guest,'choice',answer,index)
      if(index===4) await advance(room.roomId,12)
      await act(round,host,'choice',answer,index)
    }
    const {result}=await sync(round,host)
    assert.deepEqual(result.players.map(p=>p.correct),[5,5])
    assert.ok(result.players[0].elapsedMs>result.players[1].elapsedMs)
    assert.equal(result.winnerSeat,2)
  })

  const codes=new Set([old.roomCode])
  for(const [mode,level,category] of [['clinical','Beginner',null],['math','Pro',null],['trivia','General','Science']]){
    await t.test(mode+' discovery, reconnect, duplicate starts and submissions, rematch, timeout',async()=>{
      await reset()
      const host=token(), guest=token()
      const [room,retry]=await Promise.all([create(host,mode,level,category),create(host,mode,level,category)])
      assert.equal(room.roomId,retry.roomId)
      assert.match(room.roomCode,/^[A-HJ-NP-Z2-9]{6}$/)
      assert.ok(!codes.has(room.roomCode)); codes.add(room.roomCode)
      assert.equal((await start(room,host)).status,'not_ready')
      assert.equal((await rpc('join_room',room.roomCode,outsider)).status,'upgrade_required')
      assert.equal((await rpc('join_room_v2',room.roomCode,outsider)).status,'upgrade_required')
      const [joined,full]=await Promise.all([join(room,guest),join(room,outsider)])
      assert.equal(full.status,'full')
      assert.equal(joined.yourSeat,2)
      assert.deepEqual([joined.mode,joined.difficulty,joined.category,joined.protocolVersion],[mode,level,category,2])
      assert.equal((await start(joined,guest)).status,'host_only')
      assert.equal((await sync(room,outsider)).status,'invalid_session')
      for(const name of ['sync_room','leave_room','start_room_round']) {
        assert.equal((await rpc(name,room.roomId,host)).status,'invalid_session')
      }
      assert.equal((await rpc('reveal_room_clue',room.roomId,guest,id())).status,'invalid_session')
      assert.equal((await rpc('submit_room_guess',room.roomId,host,id(),'A')).status,'invalid_session')
      await admin("update private.rooms set player2_last_seen=now()-interval '17 seconds' where id=$1",[room.roomId])
      assert.equal((await start(room,host)).status,'not_ready')
      assert.equal((await sync(room,guest)).yourSeat,2)
      const request=id()
      const [r,again,stale]=await Promise.all([start(room,host,request),start(room,host,request),start(room,host)])
      assert.equal(r.phase,'countdown')
      assert.equal(r.round,null)
      assert.equal(r.myProgress,null)
      assert.ok(r.roundId)
      assert.equal(again.roundId,r.roundId)
      assert.equal(stale.status,'stale_round')
      assert.equal((await sync(r,guest)).startedAt,r.startedAt)
      assert.equal((await act(r,host,'guess','1')).status,'countdown')
      await advance(room.roomId)
      const first=await sync(r,host)
      assert.deepEqual(first.round,(await sync(r,guest)).round)
      assert.equal((await act(r,outsider,'guess','1')).status,'invalid_session')
      assert.equal((await act({...r,roundId:id()},host,'guess','1')).status,'stale_round')
      assert.equal((await ready(r,guest)).status,'round_not_finished')
      if(mode==='clinical'){
        const key=id()
        for(let i=0;i<2;i++) {
          const clue=await act(r,guest,'clue',null,null,key)
          assert.deepEqual(clue.myProgress.revealedClues,['one'])
        }
        assert.deepEqual((await sync(r,host)).myProgress.revealedClues,[])
        assert.equal((await act(r,guest,'guess','A',null,key)).status,'invalid_request')
        assert.equal((await act(r,guest,'guess','B')).actionStatus,'incorrect')
        const solved=await act(r,guest,'guess','  ALPHA  ')
        assert.equal(solved.myProgress.adjustedSeconds,solved.myProgress.elapsedSeconds+60)
        assert.equal((await act(r,host,'guess','A')).actionStatus,'solved')
      } else if(mode==='math'){
        const [{n}]=await admin("select content->>'answer' n from private.room_rounds where id=$1",[r.roundId])
        assert.ok(!('answer' in first.round))
        for(const bad of ['','1e1','-1','1.0']) assert.equal((await act(r,host,'guess',bad)).status,'invalid_guess')
        assert.equal((await act(r,host,'guess','5000')).actionStatus,'incorrect')
        const key=id()
        const [one,two]=await Promise.all([act(r,host,'guess',n,null,key),act(r,guest,'guess',n)])
        assert.equal(one.phase,'playing')
        assert.equal(two.result.winnerSeat,1)
        assert.equal((await act(r,host,'guess',n,null,key)).myProgress.elapsedMs,one.myProgress.elapsedMs)
        assert.ok(two.result.players.every(p=>p.elapsedMs>=5000))
      } else {
        for(let i=0;i<5;i++){
          const s=await sync(r,host)
          const q=s.round.question
          assert.deepEqual(q,(await sync(r,guest)).round.question)
          assert.equal(q.topic,category)
          assert.ok(!('answer' in q))
          const answer=bank.find(item=>item.prompt===q.prompt).answer
          const key=id()
          assert.equal((await act(r,host,'choice',answer,i+1)).status,'invalid_request')
          // Faster guest gets fewer correct. Time cannot override accuracy.
          await act(r,guest,'choice',q.choices.find(x=>x!==answer),i)
          if(i===4) await advance(room.roomId,15)
          const next=await act(r,host,'choice',answer,i,key)
          assert.equal(next.myProgress.answered,i+1)
          assert.equal((await act(r,host,'choice',answer,i,key)).myProgress.answered,i+1)
          assert.equal((await sync(r,guest)).myProgress.answered,i+1)
        }
      }
      const end=await sync(r,guest)
      assert.equal(end.phase,'finished')
      assert.equal(end.result.winnerSeat,1)
      if(mode==='trivia') assert.ok(end.result.players[0].elapsedMs>end.result.players[1].elapsedMs)
      assert.deepEqual(end.result,(await sync(r,host)).result)
      assert.equal((await start(end,host)).status,'rematch_not_ready')
      await Promise.all([ready(end,host),ready(end,guest)])
      const both=await sync(end,host)
      assert.ok(both.hostReady && both.guestReady)
      const cancelled=await ready(both,guest,false)
      assert.equal((await ready(end,guest)).status,'stale_revision')
      assert.equal((await start(both,host)).status,'stale_revision')
      const agreed=await ready(cancelled,guest)
      const second=await start(agreed,host)
      assert.equal(second.roundNumber,2)
      assert.notEqual(second.roundId,r.roundId)
      assert.ok(!second.guestReady && !second.hostReady && !second.result)
      assert.equal((await ready(end,guest)).status,'stale_round')
      assert.equal((await rpc('leave_room_v2',r.roomId,guest,r.roundId)).status,'stale_round')
      await advance(r.roomId)
      assert.equal((await act(r,guest,'guess','A')).status,'stale_round')
      const resumed=await sync(r,guest)
      assert.equal(resumed.myProgress.solved,false)
      assert.equal((await rpc('leave_room_v2',r.roomId,guest,second.roundId)).status,'left')
      assert.equal((await join(r,outsider)).status,'full')
      assert.equal((await sync(r,guest)).roundId,second.roundId)
      await advance(r.roomId,181)
      assert.equal((await act(second,guest,'guess','1')).status,'round_finished')
      assert.equal((await sync(r,guest)).result.outcome,'no_winner')
      const [{final_result}]=await admin('select final_result from private.room_rounds where id=$1',[r.roundId])
      assert.deepEqual(final_result,end.result)
    })
  }
})
