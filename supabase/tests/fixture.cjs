// All tests use a fresh in-memory database. Only explicit local bank tests
// load ignored SQL. Never forward SQL error objects containing private content.
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')

async function importLocal(db, name) {
  const sql = fs.readFileSync(path.join(__dirname, '..', name + '.local.sql'), 'utf8')
  try {
    await db.exec(sql)
  } catch (error) {
    await db.exec('rollback')
    throw new Error(name + ' import failed (' + error.code + ')')
  }
}

async function setup({ localCases = false } = {}) {
  const db = new PGlite()
  const dir = path.join(__dirname, '../migrations')
  const apply = async n => {
    const file = fs.readdirSync(dir).find(f => f.startsWith(String(n).padStart(3, '0') + '_'))
    await db.exec(fs.readFileSync(path.join(dir, file), 'utf8'))
  }
  await db.exec('create role anon; create role authenticated;')
  for (let i = 1; i <= 7; i++) await apply(i)
  if (localCases) {
    await importLocal(db, 'after-the-shift')
    await importLocal(db, 'beginner-case-02')
  } else await db.exec(`
    insert into private.cases values ('after-the-shift', 'Test', 'Beginner', 'test',
      'test', 'test?', array['one','two','three'], array['A','B','C','D'],
      'A', array['alpha','alias'], 'test', 'test');
  `)
  await db.exec('set role anon')
  const owner = async callback => {
    await db.exec('reset role')
    try { return await callback() } finally { await db.exec('set role anon') }
  }
  const rpc = async (name, ...args) =>
    (await db.query('select public.' + name + '(' + args.map((_,i) => '$'+(i+1)).join(',') + ') as result', args)).rows[0].result
  return { db, apply, owner, rpc }
}

module.exports = { setup, importLocal }
