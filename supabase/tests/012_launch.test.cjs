// Disposable PGlite only. Requires the ignored launch and two legacy seed files.
// Never log private data, including in assertion diffs.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes, randomUUID: id } = require('node:crypto')
const { existsSync } = require('node:fs')
const { join } = require('node:path')
const { setup, importLocal } = require('./fixture.cjs')
const { bank } = require('../../trivia-preview/questions.js')

const token = () => randomBytes(32).toString('hex')
const unique = xs => new Set(xs.map(x => x.trim().toLowerCase())).size === xs.length
const available = existsSync(join(__dirname, '../launch_bank.local.sql'))

test('012 launch content', { skip: !available && 'Private launch seed unavailable' }, async t => {
  const { db, rpc, apply, owner } = await setup({localCases:true})
  t.after(() => db.close())
  const query = (sql,args=[]) => owner(async () => (await db.query(sql,args)).rows)
  const one = async (sql,args) => (await query(sql,args))[0]
  const seed = () => owner(() => importLocal(db,'launch_bank'))
  await owner(async () => { for (let n=8;n<=11;n++) await apply(n) })

  async function room(mode,level,category=null) {
    const host=token(), guest=token()
    const r=await rpc('create_room_v2',host,mode,level,category)
    const joined=await rpc('join_room_v2',r.roomCode,guest,2)
    assert.equal(joined.difficulty,level)
    assert.equal(joined.mode,mode)
    const sync=who=>rpc('sync_room_v2',r.roomId,who)
    async function start() {
      const s=await sync(host)
      if(s.roundId) {
        for(const who of [host,guest]) await rpc('set_rematch_ready_v2',r.roomId,who,s.roundId,true,s.revision)
      }
      const ready=await sync(host)
      const game=await rpc('start_room_round_v2',r.roomId,host,ready.roundId,id(),ready.revision)
      assert.equal(game.phase,'countdown')
      assert.equal(game.roundNumber,s.roundNumber+1)
      await query(`update private.room_rounds set started_at=now()-interval '3 seconds',
        deadline_at=now()+interval '177 seconds' where id=$1`,[game.roundId])
      const play=await sync(guest)
      assert.equal(play.phase,'playing')
      return play
    }
    const act=(round,who,action,value=null,index=null) =>
      rpc('submit_room_action_v2',r.roomId,who,round.roundId,id(),action,value,index)
    return {host,guest,sync,start,act}
  }

  const legacy=await rpc('start_after_the_shift')
  const oldCases=await query('select * from private.cases order by id')
  const oldRoom=await room('clinical','Beginner')
  const oldGame=await oldRoom.start()
  await oldRoom.act(oldGame,oldRoom.guest,'clue')
  const trivia=await room('trivia','General','Animals')
  const quiz=await trivia.start()
  const snapshot=()=>one('select content from private.room_rounds where id=$1',[quiz.roundId])
  const frozen=await snapshot()
  await trivia.act(quiz,trivia.host,'choice',frozen.content[0].answer,0)
  const a=token(), b=token()
  const {day}=await rpc('daily_trivia',a,'status',null,null,null)
  const daily=(who,action='status',i=null,choice=null)=>rpc('daily_trivia',who,action,day,i,choice)
  const first=await daily(a,'start')
  const dailySnapshot=()=>one('select questions from private.trivia_days where day=$1',[day])
  const original=await dailySnapshot()
  const answer=i=>original.questions[i].choices.indexOf(original.questions[i].answer)
  const second=await daily(a,'answer',0,answer(0))
  const attempt=()=>one('select responses,correct,elapsed_ms,released_at from private.trivia_attempts')
  const before=await attempt()
  await owner(()=>apply(12))
  assert.equal((await rpc('create_room_v2',token(),'clinical','Pro',null)).status,'case_unavailable')
  await seed()
  await seed()

  await t.test('two imports preserve active solo, clue, room, daily order, progress and timer',async()=>{
    assert.ok(JSON.stringify(oldCases)===JSON.stringify(await query(
      "select * from private.cases where id not like 'launch-%' order by id")))
    const c=oldCases.find(row=>row.title===legacy.title)
    assert.equal((await rpc('submit_guess',legacy.runId,id(),c.answer,false)).status,'solved')
    const resumed=await oldRoom.sync(oldRoom.guest)
    assert.ok(resumed.roundId===oldGame.roundId && resumed.myProgress.revealedClues[0]===c.clues[0])
    for(const who of [oldRoom.guest,oldRoom.host]) {
      assert.equal((await oldRoom.act(oldGame,who,'guess',c.answer)).actionStatus,'solved')
    }
    assert.equal((await oldRoom.sync(oldRoom.host)).result.winnerSeat,1)
    assert.deepEqual(await dailySnapshot(),original)
    assert.deepEqual(await attempt(),before)
    assert.deepEqual(await daily(a,'start'),second)
    assert.deepEqual(await daily(b,'start'),first)
    await daily(b,'answer',0,(answer(0)+1)%4)
    for(let i=1;i<5;i++) {
      assert.deepEqual(await daily(a),await daily(b))
      for(const who of [a,b]) await daily(who,'answer',i,answer(i))
    }
    const result=await daily(a)
    assert.deepEqual(result.standings.map(s=>s.correct),[5,4])
    assert.deepEqual(await daily(a,'start'),result)
    assert.deepEqual(await snapshot(),frozen)
    assert.equal((await trivia.sync(trivia.host)).myProgress.answered,1)
    for(let i=0;i<5;i++) {
      const key=frozen.content[i].answer
      if(i) await trivia.act(quiz,trivia.host,'choice',key,i)
      await trivia.act(quiz,trivia.guest,'choice',frozen.content[i].choices.find(c=>c!==key),i)
    }
    assert.equal((await trivia.sync(trivia.guest)).result.winnerSeat,1)
    assert.deepEqual(await daily(a),result)
  })

  await t.test('full practice parity, category coverage and post-import Trivia rematch',async()=>{
    const rows=await query('select * from private.trivia_questions order by id')
    assert.deepEqual(rows,[...bank].sort((x,y)=>x.id<y.id?-1:1))
    for(const topic of ['General','Animals','Science','Geography','Objects']) {
      const draws=await query('select private.draw_trivia($1) as questions from generate_series(1,$2::int)',
        [topic,topic==='General'?500:120])
      const seen=new Set()
      for(const {questions} of draws) {
        assert.equal(new Set(questions.map(q=>q.id)).size,5)
        assert.equal(new Set(questions.map(q=>q.topic)).size,topic==='General'?4:1)
        for(const q of questions) {
          if(topic!=='General') assert.equal(q.topic,topic)
          seen.add(q.id)
        }
      }
      assert.equal(seen.size,topic==='General'?80:20)
    }
    const game=await trivia.start()
    const {content}=await one('select content from private.room_rounds where id=$1',[game.roundId])
    for(const [i,q] of content.entries()) {
      assert.equal(q.topic,'Animals')
      for(const who of [trivia.host,trivia.guest]) {
        const s=await trivia.sync(who)
        assert.equal(s.round.question.prompt,q.prompt)
        assert.ok(!('answer' in s.round.question))
        const key=bank.find(item=>item.prompt===q.prompt).answer
        await trivia.act(game,who,'choice',key,i)
      }
    }
    assert.deepEqual((await trivia.sync(trivia.host)).result.players.map(p=>p.correct),[5,5])
  })

  const cases=await query('select * from private.cases')
  await t.test('clinical content shape, distractors, references, all typed aliases and assisted solves',async()=>{
    assert.equal(cases.length,32)
    assert.ok(unique(cases.map(c=>c.title)) && unique(cases.map(c=>c.question)))
    let aliases=0
    for(const c of cases) {
      assert.ok(c.source.trim() && c.explanation.trim() && c.setting.trim() && c.patient_dialogue.trim())
      if(c.id.startsWith('launch-')) assert.ok(c.source.includes('https://'))
      assert.ok(c.options.length===4 && c.options.includes(c.answer) && unique(c.options))
      assert.ok(c.clues.length===3 && unique(c.clues) && c.clues.every(s=>s.trim()))
      assert.ok(c.accepted_answers.length && unique(c.accepted_answers))
      const run=async()=> (await one('insert into private.solo_runs(case_id) values ($1) returning id',[c.id])).id
      for(const alias of c.accepted_answers) {
        const input='  '+alias.toUpperCase().replaceAll(' ','   ')+'  '
        assert.ok(alias.trim() && Buffer.byteLength(input)<=256)
        assert.equal((await rpc('submit_guess',await run(),id(),input,false)).status,'solved')
        aliases++
      }
      const rid=await run()
      for(const wrong of c.options.filter(x=>x!==c.answer)) {
        assert.equal((await rpc('submit_guess',rid,id(),wrong,false)).status,'incorrect')
      }
      for(const clue of c.clues) assert.ok((await rpc('reveal_next_clue',rid,id())).clue===clue)
      const {options}=await rpc('enable_assisted_solve',rid)
      assert.ok(options.includes(c.answer))
      const result=await rpc('submit_guess',rid,id(),c.answer,true)
      assert.ok(result.status==='solved' && result.explanation===c.explanation)
    }
    t.diagnostic(aliases+' accepted aliases')
  })

  await query('update private.lobby_limits set attempts=0,window_start=now()')
  for(const [level,total] of [['Beginner',12],['Average',10],['Pro',10]]) {
    await t.test(level+' solo selection, two seats, rotating rematch and all case overrides',async()=>{
      const tier=cases.filter(c=>c.difficulty===level)
      assert.equal(tier.length,total)
      let previous=null
      for(let i=0;i<12;i++) {
        const opening=await rpc('start_solo_case',level,previous?.runId??null)
        const c=tier.find(c=>c.title===opening.title)
        assert.ok(c && opening.title!==previous?.title && opening.difficulty===level)
        assert.ok(!('answer' in opening) && !('options' in opening))
        assert.equal((await rpc('submit_guess',opening.runId,id(),c.answer,false)).status,'solved')
        previous=opening
      }
      const match=await room('clinical',level)
      let last=null
      for(const forced of [null,null,...tier]) {
        if(forced) await query('update private.rooms set case_override_id=$1 where id=$2',[forced.id,last.roomId])
        const game=await match.start()
        const c=tier.find(c=>c.title===game.round.title)
        assert.ok(c && game.difficulty===level)
        assert.ok(forced ? c.id===forced.id : c.title!==last?.round.title)
        if(last) assert.equal((await match.act(last,match.host,'guess',c.answer)).status,'stale_round')
        const clue=await match.act(game,match.guest,'clue')
        assert.ok(clue.myProgress.revealedClues[0]===c.clues[0])
        const host=await match.sync(match.host)
        assert.ok(host.round.title===c.title && !host.myProgress.revealedClues.length)
        const solved=await match.act(game,match.guest,'guess',c.accepted_answers[0])
        assert.equal(solved.actionStatus,'solved')
        assert.equal(solved.myProgress.adjustedSeconds,solved.myProgress.elapsedSeconds+60)
        const end=await match.act(game,match.host,'guess',c.answer)
        assert.ok(end.result.winnerSeat===1 && end.result.explanation===c.explanation)
        last=game
      }
      const final=await match.start()
      await rpc('leave_room_v2',final.roomId,match.guest,final.roundId)
      const {result}=await match.sync(match.host)
      assert.ok(result.winnerSeat===1 && result.forfeitedSeat===2)
    })
  }

  await t.test('invalid tier and direct private access rejected, legacy stays Beginner',async()=>{
    await assert.rejects(rpc('start_solo_case','Other',null),{code:'P0001'})
    assert.equal((await rpc('create_room_v2',token(),'clinical','Other',null)).status,'unsupported_difficulty')
    await assert.rejects(db.query('select * from private.cases'),{code:'42501'})
    const who=token()
    const created=await rpc('create_room',who)
    const old=await rpc('sync_room_v2',created.roomId,who)
    assert.equal(old.protocolVersion,1)
    assert.equal(old.difficulty,'Beginner')
    await assert.rejects(query("update private.rooms set difficulty='Pro' where id=$1",[old.roomId]),{code:'23514'})
  })

  await t.test('a conflicting ID aborts the whole import without overwriting or partial inserts',async()=>{
    await query("delete from private.trivia_questions where id='a6'")
    await query("update private.trivia_questions set prompt='Test conflict' where id='g20'")
    await assert.rejects(seed(),/P0001/)
    const result=await query("select id,prompt from private.trivia_questions where id in ('a6','g20')")
    assert.deepEqual(result,[{id:'g20',prompt:'Test conflict'}])
  })
})
