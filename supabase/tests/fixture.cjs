// All tests use a fresh in-memory database and synthetic non-medical data.
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

async function setup() {
  const db = new PGlite()
  const dir = path.join(__dirname, '../migrations')
  const apply = async n => {
    const file = fs.readdirSync(dir).find(f => f.startsWith(String(n).padStart(3, '0') + '_'))
    await db.exec(fs.readFileSync(path.join(dir, file), 'utf8'))
  }
  await db.exec('create role anon; create role authenticated;')
  for (let i = 1; i <= 7; i++) await apply(i)
  await db.exec(`
    insert into private.cases values ('after-the-shift', 'Test', 'Beginner', 'test',
      'test', 'test?', array['one','two','three'], array['A','B','C','D'],
      'A', array['alpha','alias'], 'test', 'test');
    set role anon;
  `)
  const owner = async callback => {
    await db.exec('reset role')
    try { return await callback() } finally { await db.exec('set role anon') }
  }
  const rpc = async (name, ...args) =>
    (await db.query('select public.' + name + '(' + args.map((_,i) => '$'+(i+1)).join(',') + ') as result', args)).rows[0].result
  return { db, apply, owner, rpc }
}

module.exports = { setup }
