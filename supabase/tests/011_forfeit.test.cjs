// In-memory rehearsal. PGlite serializes work on one connection, so exercise
// both lock orders explicitly as well as queued simultaneous calls.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes, randomUUID: id } = require('node:crypto')
const { setup } = require('./fixture.cjs')
const token = () => randomBytes(32).toString('hex')

test('011 explicit room departures',async t=>{
  const { db, owner, apply, rpc }=await setup()
  t.after(()=>db.close())
  await owner(async()=>{for (const n of [8,9,10]) await apply(n)})
  const admin = (sql,args=[]) => owner(async()=> (await db.query(sql,args)).rows)
  const sync = (room,who) => rpc('sync_room_v2',room.roomId,who)
  const leave = (room,who) => rpc('leave_room_v2',room.roomId,who,room.roundId)
  const play = (room,who,answer) =>
    rpc('submit_room_action_v2',room.roomId,who,room.roundId,id(),'guess',answer,null)
  const advance = (room,seconds=3) => admin(`
    update private.room_rounds set started_at=now()-$2::int*interval '1s',
      deadline_at=now()+interval '3 minutes'-$2::int*interval '1s'
      where id=$1 and finished_at is null`,[room.roundId,seconds])
  const start = (room,host) =>
    rpc('start_room_round_v2',room.roomId,host,room.roundId,id(),room.revision)
  async function match(mode='math',level='Beginner',topic=null){
    await admin("update private.lobby_limits set attempts=0,window_start=now()")
    const host=token(), guest=token()
    const room=await rpc('create_room_v2',host,mode,level,topic)
    assert.equal((await rpc('join_room_v2',room.roomCode,guest,2)).yourSeat,2)
    const round=await start(room,host)
    assert.equal(round.phase,'countdown')
    return {host,guest,round}
  }
  const solution = async round =>
    (await admin("select content->>'answer' as answer from private.room_rounds where id=$1",[round.roundId]))[0].answer
  function checkWin(snapshot,loser){
    assert.equal(snapshot.phase,'finished')
    assert.equal(snapshot.result.winnerSeat,3-loser)
    assert.equal(snapshot.result.forfeitedSeat,loser)
    assert.equal(snapshot.result.outcome,'winner')
    assert.ok(!('answer' in snapshot.result))
  }

  // A scheduled 010 match survives the upgrade. Losing presence is not Leave.
  const existing=await match()
  await owner(()=>apply(11))
  await t.test('authorization, lost heartbeat, recovery, guest leaves before correct answer',async()=>{
    const {round,host,guest}=existing
    await advance(round)
    await assert.rejects(rpc('exit_room',round.roomId,guest,2,round.roundId),{code:'42883'})
    await assert.rejects(db.query('select private.exit_room($1,$2,2,$3)',[round.roomId,guest,round.roundId]),{code:'42501'})
    assert.equal((await leave(round,token())).status,'invalid_session')
    assert.equal((await rpc('leave_room',round.roomId,guest)).status,'invalid_session')
    assert.equal((await leave({...round,roundId:null},guest)).status,'stale_round')
    await admin("update private.rooms set player2_last_seen=now()-interval '1 minute' where id=$1",[round.roomId])
    const waiting=await sync(round,host)
    assert.equal(waiting.phase,'playing')
    assert.equal(waiting.status,'waiting')
    assert.equal((await sync(round,guest)).status,'ready')
    const n=await solution(round)
    const [left,late]=await Promise.all([leave(round,guest),play(round,host,n)])
    assert.equal(left.status,'left')
    assert.equal(late.status,'round_finished')
    checkWin(await sync(round,host),2)
  })

  const settings=[['clinical','Beginner'],...['Beginner','Average','Pro'].map(l=>['math',l]),
    ...['General','Animals','Science','Objects','Geography'].map(c=>['trivia','General',c])]
  for (const args of settings) {
    await t.test(args.join(' ')+' either seat, duplicate exits and competing departures',async()=>{
      for(const loser of [1,2]){
        const {round,host,guest}=await match(...args)
        const [out,stay]=loser===1?[host,guest]:[guest,host]
        await advance(round)
        if(args[0]==='math') assert.equal((await play(round,stay,await solution(round))).actionStatus,'solved')
        const [a,b]=await Promise.all([leave(round,out),leave(round,out)])
        assert.equal(a.status,'left')
        assert.deepEqual(b,a)
        const win=await sync(round,stay)
        checkWin(win,loser)
        assert.equal(win.revision,round.revision+1)
        assert.equal((await play(round,out,'A')).status,'round_finished')
        await leave(round,stay)
        const restored=await sync(round,out)
        assert.deepEqual(restored.result,win.result)
        assert.equal(restored.finishedAt,win.finishedAt)
      }
    })
  }

  await t.test('first leave during countdown wins the race; no question or solution leaked',async()=>{
    const {round,host,guest}=await match('clinical')
    await Promise.all([leave(round,host),leave(round,guest)])
    const snap=await sync(round,guest)
    assert.equal(snap.round,null)
    assert.equal(snap.result.winnerSeat,2)
    assert.ok(!('answer' in snap.result))
  })

  await t.test('final answer commits first, rematch and deadline departure preserve normal results',async()=>{
    const {round,host,guest}=await match()
    await advance(round)
    const n=await solution(round)
    await play(round,host,n)
    const [completed]=await Promise.all([play(round,guest,n),leave(round,host)])
    assert.equal(completed.result.winnerSeat,1)
    assert.ok(!completed.result.forfeitedSeat)
    assert.deepEqual((await sync(round,guest)).result,completed.result)
    const back=await sync(round,host)
    for(const who of [host,guest]){
      await rpc('set_rematch_ready_v2',round.roomId,who,round.roundId,true,back.revision)
    }
    const second=await start(await sync(round,host),host)
    assert.equal(second.roundNumber,2)
    await advance(second)
    assert.equal((await leave(round,host)).status,'stale_round')
    assert.equal((await sync(second,guest)).phase,'playing')
    await play(second,host,await solution(second))
    await advance(second,181)
    await leave(second,host)
    const latest=await sync(second,guest)
    assert.equal(latest.result.winnerSeat,1)
    assert.ok(!latest.result.forfeitedSeat)
  })

  await t.test('legacy Clinical v1 and pre-start release',async()=>{
    const host=token(),guest=token()
    const r=await rpc('create_room',host)
    await rpc('join_room',r.roomCode,token())
    // A separate v2 room exercises lobby release and closure.
    const lobby=await rpc('create_room_v2',guest,'math','Pro',null)
    await rpc('join_room_v2',lobby.roomCode,host,2)
    assert.equal((await leave(lobby,host)).status,'left')
    assert.equal((await sync(lobby,guest)).phase,'lobby')
    assert.equal((await leave(lobby,guest)).status,'closed')
    await rpc('start_room_round',r.roomId,host)
    await advance({roundId:(await admin('select id from private.room_rounds where room_id=$1',[r.roomId]))[0].id})
    assert.equal((await rpc('leave_room',r.roomId,host)).status,'left')
    checkWin(await sync(r,host),1)
  })
})
