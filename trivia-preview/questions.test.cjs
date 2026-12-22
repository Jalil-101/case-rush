const assert = require('node:assert/strict')
const { bank, draw, openQuestion } = require('./questions.js')

const key = {
  a1: 'Turtle', a2: 'Octopus', a3: 'Dolphin', a4: 'Butterfly', a5: 'Emperor penguin',
  s1: 'Mercury', s2: 'Ice', s3: 'Oxygen', s4: 'Gravity', s5: 'Roots',
  o1: 'Flathead', o2: 'Thermometer', o3: 'Telescope', o4: 'Ruler', o5: 'Compass needle',
  g1: 'Pacific', g2: 'South America', g3: 'Paris', g4: 'Japan', g5: 'Africa'
}

assert.equal(bank.length, 20)
assert.equal(new Set(bank.map(q => q.id)).size, 20)
assert.equal(new Set(bank.map(q => q.prompt)).size, 20)
for (const q of bank) {
  assert.equal(q.answer, key[q.id])
  assert.equal(q.choices.length, 4)
  assert.equal(new Set(q.choices.map(c => c.trim().toLowerCase())).size, 4)
  assert.equal(q.choices.filter(c => c === key[q.id]).length, 1)
  for (const choice of q.choices) {
    let t = 3000
    const accept = openQuestion(q, () => t)
    assert.equal(accept(''), null)
    t += 128.75
    assert.deepEqual(accept(choice), { correct: choice === key[q.id], ms: 128.75 })
    t += 1000
    for (const other of q.choices) assert.equal(accept(other), null)
  }
}
console.log('20 keys, 80 choices, invalid input and single-answer locks passed')

let seed = 137
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
let previous = []
const positions = new Set()
for (let i = 0; i < 1000; i++) {
  const round = draw(previous, random)
  assert.equal(round.length, 5)
  assert.equal(new Set(round.map(q => q.topic)).size, 4)
  assert.equal(new Set([...previous, ...round].map(q => q.id)).size, previous.length + 5)
  for (const q of round) {
    assert.equal(q.answer, key[q.id])
    assert.deepEqual([...q.choices].sort(), [...bank.find(b => b.id === q.id).choices].sort())
    positions.add(q.choices.indexOf(key[q.id]))
  }
  previous = round
}
assert.deepEqual([...positions].sort(), [0, 1, 2, 3])
console.log('1,000 runs: unique questions, four topics, shuffled choices and no replay overlap passed')
