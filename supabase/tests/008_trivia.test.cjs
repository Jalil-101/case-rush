// Disposable PGlite only. No connection string or private case fixtures.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const { readFileSync, readdirSync } = require('node:fs')
const { join } = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const { bank } = require('../../trivia-preview/questions.js')

test('008 shared bank and UTC daily competition', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const dir = join(__dirname, '../migrations')
  await db.exec('create role anon; create role authenticated;')
  for (const file of readdirSync(dir).filter(f => /^00[1-8]_.*\.sql$/.test(f)).sort()) {
    await db.exec(readFileSync(join(dir, file), 'utf8'))
  }
  const value = async (expr, params = []) => (await db.query('select ' + expr + ' as result', params)).rows[0].result
  const draw = topic => value('private.draw_trivia($1)', [topic])
  const day = await value("(clock_timestamp() at time zone 'UTC')::date::text")
  const yesterday = await value("($1::date - 1)::text", [day])
  const daily = (token, action = 'status', index = null, choice = null, date = day) =>
    value('public.daily_trivia($1, $2, $3, $4, $5)', [token, action, date, index, choice])
  const player = () => randomBytes(32).toString('hex')
  const a = player(), b = player(), c = player()

  await t.test('questions, topics, choices and keys agree with practice', async () => {
    assert.equal(await draw('invalid'), null)
    for (const topic of new Set(bank.map(q => q.topic))) {
      const questions = await draw(topic)
      assert.equal(questions.length, 5)
      assert.equal(new Set(questions.map(q => q.id)).size, 5)
      for (const q of questions) {
        assert.equal(q.topic, topic)
        const expected = bank.find(item => item.id === q.id)
        assert.deepEqual({ ...q, choices: [...q.choices].sort() }, { ...expected, choices: [...expected.choices].sort() })
      }
    }
    for (let i = 0; i < 10; i++) {
      const questions = await draw('General')
      assert.equal(new Set(questions.map(q => q.id)).size, 5)
      assert.equal(new Set(questions.map(q => q.topic)).size, 4)
    }
  })

  await db.exec("set timezone='Pacific/Kiritimati'; set role anon")
  await t.test('privacy, invalid tokens, expired day and status without starting', async () => {
    await assert.rejects(draw('General'), { code: '42501' })
    for (const name of ['trivia_questions', 'trivia_days', 'trivia_attempts']) {
      await assert.rejects(db.query('select * from private.' + name), { code: '42501' })
    }
    assert.equal((await daily('', 'start')).status, 'invalid_token')
    assert.equal((await daily(a, 'start', null, null, yesterday)).status, 'day_changed')
    assert.equal((await daily(a, 'submit_score')).status, 'invalid_request')
    assert.deepEqual(await daily(a), { status: 'ready', day, standings: [] })
    assert.deepEqual(await daily(a, 'answer', 0, 0), await daily(a))
  })

  const indexFor = (q, correct) => {
    const key = bank.find(item => item.prompt === q.prompt).answer
    return q.choices.findIndex(choice => (choice === key) === correct)
  }
  await t.test('one shared order, resume, no skip, stale, duplicate or post-finish mutation', async () => {
    const first = await daily(a, 'start')
    assert.equal(first.status, 'playing')
    assert.deepEqual(await daily(a, 'answer', 1, 0), first)
    assert.deepEqual(await daily(a, 'answer', 0, 4), first)
    assert.deepEqual(await daily(a, 'answer', 0, null), first)
    assert.equal((await daily(a, 'answer', 0, 1, yesterday)).status, 'day_changed')
    await daily(b, 'start')
    await daily(c, 'start')
    // Simulate a slow player and a slower perfect scorer, independently of CPU speed.
    await db.exec('reset role')
    for (const [token, seconds] of [[a, 30], [b, 15]]) {
      await db.query(`update private.trivia_attempts set released_at = released_at - $1::integer * interval '1 second'
        where player_hash = private.lobby_token_hash($2)`, [seconds, token])
    }
    await db.exec('set role anon')
    for (let i = 0; i < 5; i++) {
      const current = await daily(a)
      assert.equal(current.index, i)
      assert.deepEqual(Object.keys(current.question).sort(), ['choices','prompt','topic'])
      assert.deepEqual(await daily(b, 'start'), current)
      assert.deepEqual(await daily(c), current)
      const right = indexFor(current.question, true)
      const wrong = indexFor(current.question, false)
      const [next] = await Promise.all([
        daily(a, 'answer', i, right), daily(a, 'answer', i, wrong),
      ])
      assert.deepEqual(await daily(a, 'answer', i, wrong), next)
      await daily(b, 'answer', i, right)
      await daily(c, 'answer', i, i === 0 ? wrong : right)
    }
    const final = await daily(a)
    assert.equal(final.status, 'finished')
    assert.deepEqual(await daily(a, 'start'), final)
    assert.deepEqual(await daily(a, 'answer', 4, 0), final)
    assert.deepEqual(final.standings.map(row => [row.rank, row.correct, row.mine]), [
      [1,5,false], [2,5,true], [3,4,false],
    ])
    assert.ok(final.standings[1].ms >= 30000)
    assert.equal((await daily(b)).standings[0].mine, true)
    assert.equal((await daily(c)).standings[2].mine, true)
    assert.deepEqual(Object.keys(final.standings[0]).sort(), ['correct','mine','ms','player','rank'])
    await db.exec('reset role')
    assert.equal(await value('(select count(*)::int from private.trivia_days)'), 1)
    assert.equal(await value('(select count(*)::int from private.trivia_attempts)'), 3)
  })
})
