const assert = require('node:assert/strict')
const { bank, draw, openQuestion } = require('./questions.js')

const key = {
  a1: 'Turtle', a2: 'Octopus', a3: 'Dolphin', a4: 'Butterfly', a5: 'Emperor penguin',
  s1: 'Mercury', s2: 'Ice', s3: 'Oxygen', s4: 'Gravity', s5: 'Roots',
  o1: 'Flathead', o2: 'Thermometer', o3: 'Telescope', o4: 'Ruler', o5: 'Compass needle',
  g1: 'Pacific', g2: 'South America', g3: 'Paris', g4: 'Japan', g5: 'Africa',
  a6: 'Elephant', a7: 'Frog', a8: 'Koala', a9: 'Bat', a10: 'Humpback whale',
  a11: 'Honeybee', a12: 'Tiger', a13: 'Clam', a14: 'Foal', a15: 'Platypus',
  a16: 'Bamboo', a17: 'Birds', a18: 'Garden spider', a19: 'Six', a20: 'Zebra',
  s6: 'Saturn', s7: 'Evaporation', s8: 'Copper', s9: 'Carbon dioxide', s10: 'Cell wall',
  s11: 'Earth spinning', s12: 'Ampere', s13: '100 degrees', s14: 'Kinetic', s15: 'Sound waves',
  s16: 'Nucleus', s17: 'Electron', s18: 'Basalt', s19: 'Condensation', s20: 'Friction',
  o6: 'Colander', o7: 'Wrench', o8: 'Barometer', o9: 'Piano', o10: 'Drawing compass',
  o11: 'Zipper', o12: 'Stethoscope', o13: 'Spirit level', o14: 'Thimble', o15: 'Grater',
  o16: 'Flatbed scanner', o17: 'Claw hammer', o18: 'Stopwatch', o19: 'Rain gauge', o20: 'Chain',
  g6: 'Nile', g7: 'Italy', g8: 'Ottawa', g9: 'Antarctica', g10: 'Himalayas',
  g11: 'Atlantic', g12: 'Australia', g13: 'London', g14: 'United States', g15: 'Equator',
  g16: 'Spain', g17: 'Atacama', g18: 'South America', g19: 'New Zealand', g20: 'Mediterranean Sea'
}

assert.equal(bank.length, 80)
assert.equal(new Set(bank.map(q => q.id)).size, bank.length)
assert.equal(new Set(bank.map(q => q.prompt.toLowerCase().replace(/[^a-z0-9]/g, ''))).size, bank.length)
for (const topic of ['Animals','Science','Objects','Geography']) {
  assert.equal(bank.filter(q => q.topic === topic).length, 20)
}
for (const q of bank) {
  assert.equal(q.id[0], q.topic[0].toLowerCase())
  assert.ok(q.prompt.endsWith('?') && q.choices.every(c => c.trim() && c === c.trim()))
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
console.log('80 keys, 320 choices, invalid input and single-answer locks passed')

let seed = 137
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
let previous = []
const positions = new Set()
const seen = new Set()
for (let i = 0; i < 1000; i++) {
  const round = draw(previous, random)
  assert.equal(round.length, 5)
  assert.equal(new Set(round.map(q => q.topic)).size, 4)
  assert.equal(new Set([...previous, ...round].map(q => q.id)).size, previous.length + 5)
  for (const q of round) {
    seen.add(q.id)
    assert.equal(q.answer, key[q.id])
    assert.deepEqual([...q.choices].sort(), [...bank.find(b => b.id === q.id).choices].sort())
    positions.add(q.choices.indexOf(key[q.id]))
  }
  previous = round
}
assert.deepEqual([...positions].sort(), [0, 1, 2, 3])
assert.equal(seen.size, bank.length)
console.log('1,000 runs: unique questions, four topics, shuffled choices and no replay overlap passed')
