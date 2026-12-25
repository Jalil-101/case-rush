// End-to-end without a hosted database or HTTP server. Build in memory,
// intercept every browser request and dispatch named arguments as anon.
// Requires PGlite, Playwright and an installed Playwright Chromium.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE || 'playwright')
const { setup, importLocal } = require('./fixture.cjs')
const { mathTemplates } = require('../../arcade-preview/questions.js')

const click = (page,name) => page.getByRole('button',{name,exact:true}).click()
const visible = (page,text) => page.getByText(text,{exact:true}).first().waitFor()
const layout = async page => assert.ok(await page.evaluate(() =>
  document.documentElement.scrollWidth <= window.innerWidth+1), 'horizontal overflow')
const home = page => visible(page,'Choose your mode')
async function answer(page,i) {
  await visible(page,'Question '+i+' of 5')
  await page.keyboard.press('1')
}
async function solve(page,answer) {
  await page.fill('#room-guess',answer)
  await click(page,'Submit Answer')
}

test('production React app + local PostgreSQL, desktop and phone-sized contexts', async t=>{
  const { build } = await import('vite')
  const origin='http://127.0.0.1:4117'
  const {output}=await build({
    envDir:false, logLevel:'error', define:{
      'import.meta.env.VITE_SUPABASE_URL':JSON.stringify(origin),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':JSON.stringify('local-test')
    }, build:{write:false}
  })
  const localCases=process.env.CASE_RUSH_LAUNCH_TEST==='1'
  const { db, owner, apply }=await setup({localCases})
  t.after(()=>db.close())
  await owner(async()=>{
    for(const n of [8,9,10,11,12]) await apply(n)
    if(localCases) return importLocal(db,'launch_bank')
    await db.exec(`insert into private.cases
      select level, title, level, setting, patient_dialogue, question, clues,
        options, answer, accepted_answers, source, explanation
      from private.cases cross join (values ('Average'),('Pro')) as tiers(level)`)
  })
  const cases=await owner(async()=>(await db.query(
    'select title, difficulty, accepted_answers[1] as alias from private.cases'
  )).rows)
  async function caseAlias(page,difficulty) {
    const title=await page.locator('h1').innerText()
    const c=cases.find(row=>row.title===title && row.difficulty===difficulty)
    assert.ok(c?.alias)
    return c.alias
  }
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  const errors=[]
  const sessions=await Promise.all([{width:1280,height:800},{width:375,height:740}].map(async viewport=>{
    const page=await browser.newPage({viewport,serviceWorkers:'block'})
    page.setDefaultTimeout(11500)
    page.on('pageerror',e=>errors.push(e.name))
    await page.route('**/*',async route=>{
      const req=route.request()
      const url=new URL(req.url())
      if(url.origin!==origin) return route.abort()
      const rpc=url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_0-9]+)$/)
      if(rpc){
        const args=Object.entries(req.postDataJSON())
        assert.ok(args.every(([key])=>/^p_[a-z_]+$/.test(key)))
        const sql='select public.'+rpc[1]+'('+args.map(([key],i)=>key+'=> $'+(i+1)).join(',')+') as data'
        try {
          const result=await db.query(sql,args.map(([,v])=>v))
          return route.fulfill({json:result.rows[0].data})
        } catch(e) {
          errors.push(rpc[1]+': '+e.code)
          return route.fulfill({status:400,json:{code:'SQL_ERROR'}})
        }
      }
      const file=output.find(f=>f.fileName===(url.pathname.slice(1)||'index.html'))
      if(!file) return route.abort()
      const type={html:'text/html; charset=utf-8',js:'text/javascript',css:'text/css',webp:'image/webp',svg:'image/svg+xml',png:'image/png'}
      return route.fulfill({contentType:type[file.fileName.split('.').pop()],body:file.code??Buffer.from(file.source)})
    })
    await page.goto(origin)
    await home(page)
    await layout(page)
    return page
  }))
  const [a,b]=sessions
  const both=fn=>Promise.all(sessions.map(fn))
  const modes=['Clinical Cases','Math Rush','Trivia Rush']
  for(const mode of modes){
    await t.test(mode+' join from another mode and Home, play, results, leave',async()=>{
      await click(a,'Play a friend in '+mode)
      if(mode==='Trivia Rush') await a.selectOption('#room-category','Animals')
      if(mode==='Math Rush') await a.getByRole('radio',{name:'Average'}).check()
      if(mode==='Clinical Cases') await a.getByRole('radio',{name:'Pro'}).check()
      await click(a,'Create Room')
      const code=await a.inputValue('#share-code')
      const other=modes[(modes.indexOf(mode)+1)%modes.length]
      await click(b,'Play a friend in '+other)
      await visible(b,'Join with Code')
      await visible(b,'Create Room')
      await layout(b)
      const field=b.getByRole('textbox',{name:'Room code'})
      await field.fill('ABC0IO')
      await click(b,'Join')
      await b.locator('#code-error').waitFor()
      await layout(b)
      await field.fill(code==='ABC234'?'DEF567':'ABC234')
      await click(b,'Join')
      await visible(b,'Room not found. Check your code.')
      await field.focus()
      await b.keyboard.insertText('  '+code.toLowerCase()+'  ')
      if(mode==='Math Rush') await field.press('Enter')
      else await click(b,'Join')
      await visible(b,'2/2 players connected')
      assert.equal(await b.inputValue('#share-code'),code)
      const setting=mode==='Clinical Cases'?'Pro':mode==='Math Rush'?'Average':'Animals'
      await visible(b,'Player 2 (you) · '+setting)
      await click(b,'Leave & Go Home')
      await home(b)
      await click(b,'Join with a code')
      await b.fill('#join-code','0')
      await click(b,'Join Room')
      await b.getByRole('alert').waitFor()
      await b.fill('#join-code',code)
      await click(b,'Join Room')
      await visible(b,'2/2 players connected')
      await click(a,'Start Round')
      await both(p=>visible(p,'Round starts in'))
      await b.reload()
      if(mode==='Trivia Rush'){
        for(let i=1;i<=5;i++){
          await both(p=>visible(p,'Question '+i+' of 5'))
          const q=await both(p=>p.locator('[aria-describedby=trivia-step]').innerText())
          assert.equal(q[0],q[1])
          await both(layout)
          await both(p=>answer(p,i))
        }
      }else{
        await both(p=>p.locator('#room-guess').waitFor())
        await both(layout)
        if(mode==='Clinical Cases'){
          await click(b,'Ask for a clue')
          await visible(b,'Your clues · 1/3')
          await b.reload()
          await visible(b,'Your clues · 1/3')
          await visible(a,'Your clues · 0/3')
          const alias=await caseAlias(a,'Pro')
          await both(p=>solve(p,alias))
        }else{
          const prompt=await a.locator('h2').innerText()
          assert.equal(prompt,await b.locator('h2').innerText())
          const n=mathAnswer('Average',prompt)
          await solve(a,'0')
          await visible(a,'Not quite. Try again.')
          await both(p=>solve(p,n))
        }
      }
      await both(p=>visible(p,'Rematch'))
      await both(layout)
      if(mode==='Clinical Cases'){
        await visible(a,'You won!')
        await both(p=>click(p,'Rematch'))
        await click(a,'Start Rematch')
        await both(p=>p.getByText(/Round 2/).waitFor())
        await both(p=>visible(p,'Your clues · 0/3'))
        const alias=await caseAlias(a,'Pro')
        await both(p=>solve(p,alias))
        await both(p=>visible(p,'Rematch'))
      }
      await click(a,'Home')
      await visible(b,'Your opponent left or disconnected.')
      await click(b,'Home')
      await both(home)
    })
    if(errors.length) assert.fail(errors.join(','))
  }

  await t.test('Math guest leaves during play, host sees a durable win without waiting',async()=>{
    await click(a,'Play a friend in Math Rush')
    assert.deepEqual(await a.locator('fieldset label').allTextContents(),['Beginner','Average','Pro'])
    await click(a,'Create Room')
    await click(b,'Join with a code')
    await b.fill('#join-code',await a.inputValue('#share-code'))
    await click(b,'Join Room')
    await click(a,'Start Round')
    await both(p=>p.locator('#room-guess').waitFor())
    await click(b,'Leave Room & Forfeit')
    await home(b)
    const win='You win! Your opponent forfeited'
    await visible(a,win)
    await a.reload()
    await visible(a,win)
    assert.equal(await a.locator('#room-guess').count(),0)
    assert.equal(await a.getByText(/Waiting for|Rematch/).count(),0)
    await click(a,'Home')
    await home(a)
  })

  await t.test('Clinical solo, Math solo and refresh',async()=>{
    await click(b,'Play solo in Clinical Cases')
    await layout(b)
    await b.getByRole('radio',{name:'Average'}).check()
    await click(b,'Start Case')
    await b.locator('.solo-case header').filter({hasText:'Average ·'}).waitFor()
    await click(b,'Ask for a clue (+1:00)')
    await visible(b,'Clues revealed 1/3')
    await b.getByRole('timer').filter({hasText:/Elapsed 0:0[1-9]/}).waitFor()
    await b.locator('#guess').fill(await caseAlias(b,'Average'))
    await click(b,'Submit Answer')
    await visible(b,'Adjusted time')
    const stats=await b.locator('.round-stats dd').allTextContents()
    const seconds=time=>time.split(':').reduce((n,part)=>60*n+Number(part),0)
    assert.equal(seconds(stats[3]),seconds(stats[0])+60)
    assert.ok(seconds(stats[0])>0)
    await click(b,'← Home')
    await click(b,'Math Rush solo practice')
    await click(b,'Beginner')
    await b.getByLabel('Your answer').waitFor()
    const prompt=await b.locator('article > div').nth(1).innerText()
    await b.getByLabel('Your answer').fill(mathAnswer('Beginner',prompt))
    await click(b,'Submit')
    await visible(b,'Rematch')
    await b.reload()
    await visible(b,'Rematch')
    await click(b,'Back to Case Rush home')
    await home(b)
  })
  await t.test('Trivia practice, daily refresh, shared ranks, no second run',async()=>{
    await both(p=>p.goto(origin))
    await both(p=>click(p,'Play solo in Trivia Rush'))
    await click(a,'Start practice')
    for(let i=1;i<=5;i++) await answer(a,i)
    await visible(a,'Play Again')
    const ids=()=>a.evaluate(()=>history.state.triviaResult.ids)
    const previous=await ids()
    await a.reload()
    await click(a,'Play Again')
    for(let i=1;i<=5;i++) await answer(a,i)
    await visible(a,'Play Again')
    assert.equal(new Set([...previous,...await ids()]).size,10)
    await both(p=>click(p,'Daily challenge'))
    await both(p=>click(p,'Start daily'))
    for(let i=1;i<=5;i++){
      await both(p=>answer(p,i))
      if(i===1){await visible(b,'Question 2 of 5');await b.reload()}
    }
    await both(p=>visible(p,'Daily complete'))
    await a.reload()
    await visible(a,'Daily complete')
    await both(p=>click(p,'Refresh standings'))
    await both(p=>p.locator('tbody tr').nth(1).waitFor())
    await both(layout)
    assert.equal(await a.getByText('Start daily').count(),0)
    await both(p=>click(p,'← Home'))
    await both(home)
  })
  assert.deepEqual(errors,[])
})

function mathAnswer(level,prompt){
  for(const fn of Object.values(mathTemplates[level]))
    for(let a=3;a<=10;a++) for(let b=2;b<=9;b++) for(let c=2;c<=6;c++){
      const [q,n]=fn(a,b,c)
      if((q.endsWith('?')?q:q+'?')===prompt) return String(n)
    }
  throw new Error('Missing template')
}
