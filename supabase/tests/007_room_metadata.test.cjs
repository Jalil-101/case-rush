// node --test supabase/tests/007_room_metadata.test.cjs
// Requires @electric-sql/pglite on the Node search path. In-memory only.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')
const { readFileSync, readdirSync } = require('node:fs')
const { join } = require('node:path')
const { PGlite } = require('@electric-sql/pglite')

test('007 preserves the 006 Clinical contract', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const dir = join(__dirname, '../migrations')
  const files = readdirSync(dir).filter(f => /^00[1-7]_.*\.sql$/.test(f)).sort()
  assert.equal(files.length, 7)
  const apply = file => db.exec(readFileSync(join(dir, file), 'utf8'))
  const value = async (expr, args = []) =>
    (await db.query('select ' + expr + ' as result', args)).rows[0].result
  const rpc = (name, ...args) => value(
    'public.' + name + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ')', args)
  const token = () => randomBytes(32).toString('hex')
  const host = token(), guest = token(), stranger = token()
  await db.exec('create role anon; create role authenticated;')
  for (const file of files.slice(0, 6)) await apply(file)
  // Synthetic fixture only. Never read the workspace's private seeds.
  await db.exec(`
    insert into private.cases values ('after-the-shift', 'Test', 'Beginner', 'test',
      'test', 'test?', array['one','two','three'], array['A','B','C','D'],
      'A', array['alpha'], 'test', 'test');
    set role anon;
  `)
  const old = await rpc('create_room', host)
  assert.equal(old.status, 'waiting')
  assert.equal((await rpc('join_room', old.roomCode, guest)).yourSeat, 2)
  const start = await rpc('start_room_round', old.roomId, host)
  assert.equal(start.phase, 'countdown')
  await db.exec(`
    reset role;
    update private.room_rounds set started_at = now() - interval '10 seconds',
      deadline_at = now() + interval '170 seconds';
    set role anon;
  `)
  const clue = randomUUID()
  assert.equal((await rpc('reveal_room_clue', old.roomId, guest, clue)).clueNumber, 1)
  const before = await rpc('sync_room', old.roomId, guest)
  await db.exec('reset role')
  const state = () => value(`jsonb_build_array(
    (select to_jsonb(r) - array['mode','difficulty','protocol_version'] from private.rooms r),
    (select to_jsonb(g) from private.room_rounds g),
    (select to_jsonb(p) from private.round_seat_progress p))`)
  const original = await state()
  await apply(files[6])
  assert.ok(JSON.stringify(await state()) === JSON.stringify(original), 'legacy rows changed')
  const metadata = { mode: 'clinical', difficulty: 'Beginner', protocolVersion: 1 }
  const checkMetadata = data => {
    for (const [key, expected] of Object.entries(metadata)) assert.equal(data[key], expected)
  }
  await db.exec('set role anon')

  await t.test('recover an old seat, private progress and unchanged scoring', async () => {
    const recovery = await rpc('sync_room_v2', old.roomId, guest)
    checkMetadata(recovery)
    const { serverNow, ...snapshot } = before
    assert.deepEqual(recovery, { ...snapshot, ...metadata, serverNow: recovery.serverNow })
    assert.deepEqual(recovery.myProgress.revealedClues, ['one'])
    assert.deepEqual((await rpc('sync_room_v2', old.roomId, host)).myProgress.revealedClues, [])
    assert.equal((await rpc('join_room_v2', old.roomCode, guest)).yourSeat, 2)
    assert.equal((await rpc('reveal_room_clue', old.roomId, guest, clue)).clueNumber, 1)
    for (const seat of [host, guest]) {
      assert.equal((await rpc('submit_room_guess', old.roomId, seat, randomUUID(), 'A')).status, 'solved')
    }
    const finished = await rpc('sync_room', old.roomId, guest)
    assert.equal(finished.phase, 'finished')
    assert.equal(finished.myProgress.adjustedSeconds, finished.myProgress.elapsedSeconds + 60)
    assert.equal(finished.result.winnerSeat, 1)
    const again = await rpc('start_room_round', old.roomId, host)
    assert.equal(again.round.id, before.round.id)
    assert.deepEqual(again.result, finished.result)
  })

  await t.test('legacy create, retry, join and sync interoperate with discovery', async () => {
    const owner = token(), player = token()
    const room = await rpc('create_room', owner)
    assert.match(room.roomCode, /^[A-HJ-NP-Z2-9]{6}$/)
    assert.equal(room.yourSeat, 1)
    assert.equal((await rpc('create_room', owner)).roomId, room.roomId)
    const joined = await rpc('join_room_v2', room.roomCode.toLowerCase(), player)
    checkMetadata(joined)
    assert.equal(joined.yourSeat, 2)
    assert.equal((await rpc('join_room', room.roomCode, player)).roomId, room.roomId)
    const synced = await rpc('sync_room', room.roomId, owner)
    assert.equal(synced.status, 'ready')
    assert.equal(synced.connectedCount, 2)
    assert.equal('protocolVersion' in synced, false)
    checkMetadata(await rpc('sync_room_v2', room.roomId, player))
    assert.equal((await rpc('start_room_round', room.roomId, player)).status, 'host_only')
    assert.equal((await rpc('leave_room', room.roomId, player)).status, 'left')
    assert.deepEqual(await rpc('join_room_v2', room.roomCode, player), { status: 'left' })
    assert.equal((await rpc('join_room', room.roomCode, stranger)).yourSeat, 2)
  })

  await t.test('unauthorized calls reveal no metadata or private tables', async () => {
    assert.deepEqual(await rpc('sync_room_v2', old.roomId, stranger), { status: 'invalid_session' })
    assert.deepEqual(await rpc('join_room_v2', old.roomCode, stranger), { status: 'full' })
    assert.deepEqual(await rpc('join_room_v2', old.roomCode, ''), { status: 'invalid_token' })
    await assert.rejects(db.query('select * from private.rooms'), { code: '42501' })
    await db.exec('set role authenticated')
    try {
      for (const name of ['sync_room', 'sync_room_v2']) {
        await assert.rejects(rpc(name, old.roomId, host), { code: '42501' })
      }
    } finally { await db.exec('reset role') }
    assert.equal(await value("has_function_privilege('anon','private.room_with_metadata(jsonb)','execute')"), false)
  })

  await t.test('no incompatible rows, no second round, no bypass of create/join budgets', async () => {
    await db.exec('reset role')
    for (const change of ["mode='math'", "difficulty='Pro'", 'protocol_version=2']) {
      await assert.rejects(db.exec('update private.rooms set ' + change), { code: '23514' })
    }
    assert.equal(await value(`exists(select from pg_constraint where
      conrelid='private.room_rounds'::regclass and pg_get_constraintdef(oid)='UNIQUE (room_id)')`), true)
    const count = await value('(select count(*) from private.rooms)')
    await db.exec("update private.lobby_limits set window_start=now(), attempts=0; set role anon")
    for (const [mode, difficulty, status] of [
      ['math', 'Beginner', 'unsupported_mode'], ['trivia', 'General', 'unsupported_mode'],
      ['clinical', 'Average', 'unsupported_difficulty'], ['clinical', 'Pro', 'unsupported_difficulty'],
      ['clinical', 'Beginner', 'v2_disabled'], [null, null, 'unsupported_mode'],
    ]) assert.deepEqual(await rpc('create_room_v2', token(), mode, difficulty), { status })
    assert.equal((await rpc('create_room', token())).status, 'rate_limited')
    await db.exec('reset role')
    assert.equal(await value('(select count(*) from private.rooms)'), count)
    await db.exec("update private.lobby_limits set attempts=29 where action='join'; set role anon")
    assert.equal((await rpc('join_room_v2', old.roomCode, guest)).yourSeat, 2)
    assert.equal((await rpc('join_room', old.roomCode, guest)).status, 'rate_limited')
  })
})
