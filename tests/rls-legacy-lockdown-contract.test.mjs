// Static guard for the legacy-table lockdown drafts. The behavioural proof is
// supabase/tests/legacy-lockdown/run.mjs (local replica; results saved next to it).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const KEEP = ['apple_subscription_events','case_completions','cases','ecg_competency_attempts','echo_competency_events','leaderboard','mcq_answers','profiles','subscriptions','user_progress','ward_practice_checkpoints']
const KG = ['kg_nodes', 'kg_edges']

test('lockdown closes exactly every replica table that is not kept or knowledge-graph', () => {
  const tables = [...read('supabase/tests/legacy-lockdown/replica-prod-2026-12-17.sql').matchAll(/^create table public\.(\w+)/gm)].map((m) => m[1])
  const sql = read('supabase/drafts/rls_legacy_lockdown_v1.sql')
  const block = sql.match(/closed text\[\] := array\[([\s\S]*?)\];/)
  assert.ok(block)
  const closed = [...block[1].matchAll(/'(\w+)'/g)].map((m) => m[1])
  const expected = tables.filter((t) => !KEEP.includes(t) && !KG.includes(t))
  assert.deepEqual([...closed].sort(), [...expected].sort())
  for (const t of ['cm_patients','mood_logs','logbook_entries','device_settings','generated_cases','lectures']) assert.ok(closed.includes(t), t)
})

test('lockdown never deletes data and never touches the kept tables', () => {
  const sql = read('supabase/drafts/rls_legacy_lockdown_v1.sql')
  assert.doesNotMatch(sql, /\b(drop table|truncate|delete from|alter table [^;]* disable row level security)\b/i)
  const block = sql.match(/closed text\[\] := array\[([\s\S]*?)\];/)[1]
  for (const t of KEEP) assert.equal(block.includes(`'${t}'`), false, `${t} must not be in the closed list`)
})

test('lockdown, rollback and deletion-grant drafts exist, are marked draft, and the proof results are saved', () => {
  for (const f of ['rls_legacy_lockdown_v1.sql', 'rls_legacy_lockdown_v1.rollback.sql', 'account_deletion_service_grant_v1.sql', 'account_deletion_service_grant_v1.rollback.sql']) {
    assert.ok(existsSync(new URL(`../supabase/drafts/${f}`, import.meta.url)), f)
  }
  assert.match(read('supabase/drafts/rls_legacy_lockdown_v1.sql'), /NOT applied to staging[\s\S]*NOT applied to production/)
  assert.match(read('supabase/tests/legacy-lockdown/RESULTS-2026-12-17.txt'), /RESULT: \d+\/\d+ checks passed, 0 failed/)
})
