const assert = require('node:assert/strict')
const {generateQuestion, mathTemplates} = require('./questions.js')

for (const [level, templates] of Object.entries(mathTemplates)) {
  for (const build of Object.values(templates)) {
    for (let a=3; a<=10; a++) {
      for (let b=2; b<=9; b++) {
        for (let c=2; c<=6; c++) {
          const [prompt, answer] = build(a,b,c)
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
  console.log(level,keys.length,'templates passed')
}

