'use strict'

export const mathTemplates = {
  Beginner: {
    add: (a,b) => [a+' + '+b, a+b],
    subtract: (a,b) => [a+b+' − '+b, a],
    multiply: (a,b) => [a+' × '+b, a*b],
    divide: (a,b) => [a*b+' ÷ '+b, a],
    missing: (a,b) => ['□ + '+b+' = '+(a+b), a]
  },
  Average: {
    steps: (a,b,c) => [a+c+' + '+b+' − '+c, a+b],
    priority: (a,b,c) => [a+' + '+b+' × '+c, a+b*c],
    packs: (a,b) => [a+' packs of '+b+' cards. How many cards in all?', a*b],
    share: (a,b) => [a*b+' coins split equally among '+b+' friends. How many each?', a]
  },
  Pro: {
    brackets: (a,b,c) => ['('+a+' + '+b+') × '+c, (a+b)*c],
    mixed: (a,b,c) => [a+' × ('+b+' + '+c+') − '+b, a*(b+c)-b],
    percent: (a,b,c) => {
      const rate = [10,20,25,50,75][c-2]
      const total = a*20
      return [rate+'% of '+total, rate*total/100]
    },
    tickets: (a,b,c) => [a+' tickets cost $'+b+' each. Add a $'+c+' fee. Total in dollars?', a*b+c],
    trays: (a,b,c) => [a+' trays hold '+b+' cups each. Remove '+c+' cups in all. How many remain?', a*b-c]
  }
}

export function generateQuestion(level, previous, random = Math.random) {
  const templates = mathTemplates[level]
  const pick = n => Math.floor(random()*n)
  const choices = Object.keys(templates).filter(key => key !== previous?.template)
  const template = choices[pick(choices.length)]
  const a = 3+pick(8), b = 2+pick(8), c = 2+pick(5)
  const [text,answer] = templates[template](a,b,c)
  return {template, prompt: text.endsWith('?') ? text : text+'?', answer}
}

