// Node 22.18+ runs the profile module directly with type stripping.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const {
  chooseAvatar, loadProfile, recordFinish, usingMemory,
} = require('../src/mathRushStorage.ts')

test('solo bests are per difficulty and only fresh questions can improve them', t => {
  const records = new Map()
  global.window = { localStorage: {
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
  } }
  t.after(() => { delete global.window })

  chooseAvatar('arcade-02')
  assert.equal(recordFinish('Pro', 250, true).best, null)
  recordFinish('Beginner', 2400)
  recordFinish('Average', 4200)
  recordFinish('Pro', 6800)
  assert.equal(recordFinish('Average', 350, true).improved, false)
  assert.equal(recordFinish('Pro', 7200).improved, false)
  assert.equal(recordFinish('Beginner', 1800).improved, true)
  assert.deepEqual(loadProfile(), {
    avatarId: 'arcade-02',
    bestMs: { Beginner: 1800, Average: 4200, Pro: 6800 },
  })

  window.localStorage.setItem = () => { throw new Error('Storage disabled') }
  recordFinish('Pro', 6000)
  assert.equal(usingMemory(), true)
  assert.equal(loadProfile().bestMs.Pro, 6000)
  assert.equal(loadProfile().avatarId, 'arcade-02')
})
