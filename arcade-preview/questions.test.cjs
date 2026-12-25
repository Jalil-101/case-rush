const assert = require('node:assert/strict')
const {generateQuestion, mathTemplates} = require('./questions.js')

// Read operands from the displayed text, independently of generator inputs.
const solve = {
  add: (x,y) => x+y, subtract: (x,y) => x-y, multiply: (x,y) => x*y,
  divide: (x,y) => x/y, missing: (x,y) => y-x,
  steps: (x,y,z) => x+y-z, priority: (x,y,z) => x+y*z,
  packs: (x,y) => x*y, share: (x,y) => x/y,
  brackets: (x,y,z) => x*z+y*z, mixed: (x,y,z,w) => x*y+x*z-w,
  percent: (x,y) => y*x/100, tickets: (x,y,z) => x*y+z, trays: (x,y,z) => x*y-z,
}
for (const [level, templates] of Object.entries(mathTemplates)) {
  const prompts = new Map()
  for (const [name, build] of Object.entries(templates)) {
    for (let a=3; a<=10; a++) {
      for (let b=2; b<=9; b++) {
        for (let c=2; c<=6; c++) {
          const [prompt, answer] = build(a,b,c)
          assert.equal(solve[name](...prompt.match(/\d+/g).map(Number)),answer,prompt)
          if (prompts.has(prompt)) assert.equal(prompts.get(prompt),answer)
          prompts.set(prompt,answer)
          assert.ok(Number.isInteger(answer) && answer>=0, prompt)
          if (prompt.includes('÷')) {
            const [dividend, divisor] = prompt.split(' ÷ ').map(Number)
            assert.equal(dividend % divisor,0)
            assert.equal(dividend / divisor,answer)
          }
        }
      }
    }
  }
  const keys = Object.keys(templates)
  keys.forEach((key,i)=>{
    const previous = generateQuestion(level,null,()=>i/keys.length)
    assert.equal(previous.template,key)
    for(let j=0;j<keys.length-1;j++){
      const next = generateQuestion(level,previous,()=>j/(keys.length-1))
      assert.notEqual(next.template,key)
      assert.notEqual(next.prompt,previous.prompt)
    }
  })
  assert.ok(prompts.size >= 300)
  console.log(level,keys.length,'templates passed,',prompts.size,'distinct prompts')
}

