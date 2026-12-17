import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Runs the real handler source against a fake Supabase so ordering and
// failure behaviour are executed, not just pattern-matched.
const src = readFileSync(new URL('../supabase/functions/delete-account/index.ts', import.meta.url), 'utf8')
assert.match(src, /import \{ createClient \} from "npm:@supabase\/supabase-js@2\.109\.0";/)
const patched = src.replace(/import \{ createClient \} from "npm:[^"]+";/, 'const createClient = (globalThis as any).__createClient;')
const dir = mkdtempSync(join(tmpdir(), 'del-acct-'))
let n = 0

async function load(world) {
  let handler
  globalThis.Deno = {
    env: { get: k => ({ SUPABASE_URL: 'http://x', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's' })[k] },
    serve: h => { handler = h },
  }
  globalThis.__createClient = (_url, key) => key === 's'
    ? {
        from: table => ({ delete: () => ({ eq: async () => {
          world.log.push('delete:' + table)
          return world.failTable === table && !world.healed ? { error: { code: 'X' } } : { error: null }
        } }) }),
        auth: { admin: { deleteUser: async () => { world.log.push('authDelete'); return { error: world.failAuth ? { code: 'Y' } : null } } } },
      }
    : { auth: { getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) } }
  const file = join(dir, `handler${n++}.ts`)
  writeFileSync(file, patched)
  await import(pathToFileURL(file).href)
  return handler
}
const call = h => h(new Request('http://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ confirmation: 'DELETE' }) }))
const ORDER = ['ecg_competency_attempts','exam_usage','case_completions','leaderboard','mcq_answers','user_activity','user_progress','feedback','app_errors','profiles']

test('success: every table deleted, profile last, Auth user removed only after all data', async () => {
  const w = { log: [] }
  const res = await call(await load(w))
  assert.equal(res.status, 200)
  assert.deepEqual(w.log, [...ORDER.map(t => 'delete:' + t), 'authDelete'])
})

for (const table of ORDER) {
  test(`failure at ${table}: 500, Auth user kept, profile kept unless it is the failing step`, async () => {
    const w = { log: [], failTable: table }
    const res = await call(await load(w))
    assert.equal(res.status, 500)
    assert.ok(!w.log.includes('authDelete'), 'Auth user must survive any data failure')
    if (table !== 'profiles') assert.ok(!w.log.includes('delete:profiles'), 'profile must not be removed before the rest succeeded')
  })
}

test('retry after a mid-failure completes the deletion', async () => {
  const w = { log: [], failTable: 'user_progress' }
  const h = await load(w)
  assert.equal((await call(h)).status, 500)
  w.healed = true
  assert.equal((await call(h)).status, 200)
  assert.equal(w.log.at(-1), 'authDelete')
})

test('Auth deletion failure after data cleanup returns 500 and is retryable', async () => {
  const w = { log: [], failAuth: true }
  const h = await load(w)
  assert.equal((await call(h)).status, 500)
  w.failAuth = false
  assert.equal((await call(h)).status, 200)
})
