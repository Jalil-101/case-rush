import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import ts from 'typescript'
import { loadEnv } from 'vite'

function requireSafe(condition, reason) {
  if (!condition) throw new Error(reason)
}

function isAnonJwt(value) {
  try {
    const parts = value.split('.')
    return parts.length === 3 &&
      JSON.parse(Buffer.from(parts[1], 'base64url').toString()).role === 'anon'
  } catch {
    return false
  }
}

// Use the same production environment Vite resolves. Never print values.
const env = loadEnv('production', process.cwd())
const url = env.VITE_SUPABASE_URL
const key = env.VITE_SUPABASE_PUBLISHABLE_KEY
requireSafe(/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(url) &&
  (/^sb_publishable_[\w-]{20,}$/.test(key) || isAnonJwt(key)),
  'Expected a hosted Supabase URL and a publishable or legacy anon key.')
requireSafe(Object.keys(env).length === 2, 'Unexpected VITE_ configuration.')

if (!process.argv.includes('--env')) {
  const { config, error } = ts.readConfigFile('wrangler.jsonc', ts.sys.readFile)
  requireSafe(!error && config.name === 'caserush' && config.workers_dev === true &&
    config.preview_urls === false && config.assets?.directory === './dist',
    'Expected the caserush Worker with production enabled, previews off and dist assets.')
  const root = 'dist'
  requireSafe(lstatSync(root).isDirectory(), 'Expected a local dist directory.')
  const allowed = /^(?:index\.html|_headers|favicon\.svg|icons\.svg|assets\/[\w-]+-[\w-]{8}\.(?:js|css|png|webp))$/
  const files = readdirSync(root, { recursive: true })
  let bundle = ''
  for (const file of files) {
    const path = root + '/' + file.replaceAll('\\', '/')
    const stat = lstatSync(path)
    if (stat.isDirectory() && file === 'assets') continue
    requireSafe(stat.isFile() && allowed.test(path.slice(root.length + 1)),
      'Unexpected file or symlink in dist. Rebuild and inspect the output.')
    bundle += readFileSync(path, 'utf8') + '\n'
  }
  requireSafe(files.includes('index.html') && files.includes('_headers') &&
    bundle.includes(url) && bundle.includes(key), 'Missing or outdated production build.')
  // Supabase's client includes the bare key prefix in its own checks.
  requireSafe(!/sb_secret_[\w-]{16,}|-----BEGIN [\w ]*PRIVATE KEY|postgres(?:ql)?:\/\/|sourceMappingURL=|\.local\.sql|private\.cases|launch-(beginner|average|pro)-\d/i.test(bundle),
    'Possible credentials, source map or private content in dist.')
  for (const [token] of bundle.matchAll(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g)) {
    requireSafe(token === key && isAnonJwt(token), 'Unexpected JWT in dist.')
  }
  console.log('Static asset and browser configuration checks passed.')
}
