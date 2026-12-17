// Local RLS proof. Usage: PGLITE_DIR=<dir with node_modules/@electric-sql/pglite> node run.mjs [migration.sql ...]
// Phase 1 (before): replica fidelity vs production catalog + proof the exposure exists.
// Phase 2: apply the given migrations in order.
// Phase 3 (after): every legacy table is closed to anon and authenticated; needed tables still work.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const req = createRequire(join(process.env.PGLITE_DIR ?? process.cwd(), 'x.js'))
const { PGlite } = await import(pathToFileURL(req.resolve('@electric-sql/pglite')).href)

const db = new PGlite()
await db.exec(readFileSync(join(HERE, 'replica-prod-2026-12-17.sql'), 'utf8'))

let failures = 0, checks = 0
const check = (ok, msg) => { checks++; if (!ok) { failures++; console.log('  FAIL', msg) } }
const section = (t) => console.log(`\n== ${t}`)

// Production policy counts read from pg_policies on 2026-12-17 (independent of how the replica grants were built).
const PROD_POLICIES = { api_cache:0, app_errors:1, apple_subscription_events:0, case_attempts:1, case_cache:0, case_completions:2, cases:0, clinical_case_embeddings:3, clinical_documents:1, clinical_images:0, clinical_posts:0, cm_interpretations:1, cm_patients:1, consultation_reports:1, daily_cases:1, device_settings:1, doctor_profiles:0, ecg_competency_attempts:1, echo_competency_events:2, email_list:0, evaluation_cases:4, evaluation_runs:4, exam_usage:0, feedback:1, generated_cases:2, generated_questions:0, guidelines:0, intelligence_feed:0, kg_edges:1, kg_nodes:1, lab_reference:0, leaderboard:0, lecture_questions:3, lecture_votes:2, lectures:3, live_cases:1, logbook_entries:1, mcq_answers:2, mcq_attempts:1, mcq_questions:1, medical_news:2, medications:0, mood_logs:4, nexus_cases:0, nexus_messages:0, nexus_votes:0, post_comments:0, profiles:3, pubmed_articles:2, pulse_answers:0, pulse_questions:0, question_bank:4, subscriptions:1, test_table:0, user_activity:0, user_progress:0, ward_practice_checkpoints:2 }
const PROD_ANON_NO_SELECT = new Set(['apple_subscription_events','case_completions','cases','ecg_competency_attempts','echo_competency_events','leaderboard','mcq_answers','profiles','subscriptions','user_progress','ward_practice_checkpoints'])

// Tables the narrow release needs, or that other approved migrations own. Everything else is "legacy".
const KEEP = new Set(['apple_subscription_events','case_completions','cases','ecg_competency_attempts','echo_competency_events','leaderboard','mcq_answers','profiles','subscriptions','user_progress','ward_practice_checkpoints'])
const KG = ['kg_nodes', 'kg_edges']

const tables = (await db.query(`select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' order by 1`)).rows.map(r => r.relname)
const LEGACY = tables.filter(t => !KEEP.has(t) && !KG.includes(t))

const U1 = '11111111-1111-1111-1111-111111111111', U2 = '22222222-2222-2222-2222-222222222222'

async function as(role, uid, sql) {
  const claims = role === 'anon' ? { role: 'anon' } : role === 'service_role' ? { role: 'service_role' } : { role: 'authenticated', sub: uid, email: 'learner@example.test' }
  await db.query('begin')
  try {
    await db.query(`set local role ${role}`)
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    const r = await db.query(sql)
    return { ok: true, rows: r.rows, n: r.affectedRows ?? r.rows.length }
  } catch (e) {
    return { ok: false, err: e.message }
  } finally {
    await db.query('rollback')
  }
}
const firstCol = async t => (await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position limit 1`, [t])).rows[0].column_name

// seed one row in every table as superuser so "0 rows" really means denied
for (const t of tables) await db.exec(`insert into public.${t} default values`)
await db.exec(`update public.generated_cases set is_approved=true; update public.live_cases set is_active=true, expires_at=now()+interval '1 day'`)
await db.exec(`update public.case_completions set user_id='${U2}'; update public.profiles set id='${U2}'; update public.mcq_answers set user_id='${U2}'`)

const probe = async (role, t) => {
  const c = await firstCol(t)
  const sel = await as(role, U1, `select count(*)::int as n from public.${t}`)
  const ins = await as(role, U1, `insert into public.${t} default values`)
  const upd = await as(role, U1, `update public.${t} set ${c} = ${c}`)
  const del = await as(role, U1, `delete from public.${t}`)
  return {
    canRead: sel.ok && sel.rows[0].n > 0,
    canInsert: ins.ok,
    canUpdate: upd.ok && upd.n > 0,
    canDelete: del.ok && del.n > 0,
  }
}

section('PHASE 1a: replica fidelity against production catalog')
const polCounts = Object.fromEntries((await db.query(`select tablename, count(*)::int n from pg_policies where schemaname='public' group by 1`)).rows.map(r => [r.tablename, r.n]))
check(tables.length === Object.keys(PROD_POLICIES).length, `table count ${tables.length} != production ${Object.keys(PROD_POLICIES).length}`)
for (const t of tables) check((polCounts[t] ?? 0) === PROD_POLICIES[t], `policy count ${t}: replica ${polCounts[t] ?? 0} vs production ${PROD_POLICIES[t]}`)
for (const t of tables) {
  const a = (await db.query(`select has_table_privilege('anon','public.${t}','select') s`)).rows[0].s
  check(a === !PROD_ANON_NO_SELECT.has(t), `anon select privilege ${t}`)
}
console.log(`  tables ${tables.length}, policy counts and anon-select privileges compared to production`)

section('PHASE 1b: exposure exists before the migration (anon key, no sign-in)')
const before = {}
for (const t of ['cm_patients','mood_logs','logbook_entries','device_settings','generated_cases','lectures']) {
  before[t] = await probe('anon', t)
  console.log(`  anon on ${t}:`, JSON.stringify(before[t]))
}
check(before.cm_patients.canRead && before.cm_patients.canInsert && before.cm_patients.canDelete, 'replica must reproduce anon read/insert/delete on cm_patients')
check(before.mood_logs.canRead && before.mood_logs.canUpdate && before.mood_logs.canDelete, 'replica must reproduce anon read/update/delete on mood_logs')
check(before.logbook_entries.canRead && before.logbook_entries.canInsert, 'replica must reproduce anon access to logbook_entries')
check(before.device_settings.canRead && before.device_settings.canUpdate, 'replica must reproduce anon access to device_settings')
check(before.generated_cases.canRead && before.generated_cases.canDelete, 'replica must reproduce anon access to generated_cases')
check(before.lectures.canRead && before.lectures.canInsert && before.lectures.canUpdate, 'replica must reproduce anon access to lectures')

section('PHASE 2: apply migrations')
for (const m of process.argv.slice(2)) {
  const sql = readFileSync(resolve(m), 'utf8')
  try { await db.exec(sql); console.log('  applied', m) } catch (e) { check(false, `migration ${m} failed: ${e.message}`) }
}

section(`PHASE 3a: ${LEGACY.length} legacy tables closed to anon and to a signed-in learner`)
for (const t of LEGACY) for (const role of ['anon', 'authenticated']) {
  const p = await probe(role, t)
  check(!p.canRead && !p.canInsert && !p.canUpdate && !p.canDelete, `${role} still has access to ${t}: ${JSON.stringify(p)}`)
}
const leftovers = (await db.query(`select tablename, count(*)::int n from pg_policies where schemaname='public' and tablename = any($1) group by 1`, [LEGACY])).rows
check(leftovers.length === 0, `policies remain on legacy tables: ${JSON.stringify(leftovers)}`)
const grants = (await db.query(`select table_name, grantee from information_schema.role_table_grants where table_schema='public' and table_name = any($1) and grantee in ('anon','authenticated','PUBLIC')`, [LEGACY])).rows
check(grants.length === 0, `privileges remain on legacy tables: ${JSON.stringify(grants.slice(0, 5))}`)
const rlsOff = (await db.query(`select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity`)).rows
check(rlsOff.length === 0, `RLS disabled on: ${JSON.stringify(rlsOff)}`)

section('PHASE 3b: knowledge graph is read-only for signed-in users, closed to anon')
for (const t of KG) {
  const a = await probe('anon', t), u = await probe('authenticated', t)
  check(!a.canRead && !a.canInsert && !a.canUpdate && !a.canDelete, `anon access to ${t}: ${JSON.stringify(a)}`)
  check(u.canRead && !u.canInsert && !u.canUpdate && !u.canDelete, `authenticated on ${t} should be read-only: ${JSON.stringify(u)}`)
}

section('PHASE 3c: what the narrow release needs still works')
let r = await as('authenticated', U1, `insert into public.case_completions (user_id, case_id) values ('${U1}','c1')`)
check(r.ok, `own case_completions insert: ${r.err}`)
r = await as('authenticated', U1, `insert into public.case_completions (user_id, case_id) values ('${U2}','c1')`)
check(!r.ok, 'insert case_completions for another user must be denied')
r = await as('authenticated', U1, `select count(*)::int n from public.case_completions`)
check(r.ok && r.rows[0].n === 0, 'learner must not see another user\'s case_completions')
r = await as('authenticated', U1, `insert into public.mcq_answers (user_id, mcq_id, correct) values ('${U1}','m1',true)`)
check(r.ok, `own mcq_answers insert: ${r.err}`)
r = await as('authenticated', U1, `select count(*)::int n from public.profiles`)
check(r.ok && r.rows[0].n === 0, 'learner must not see another user\'s profile')
r = await as('authenticated', U2, `select count(*)::int n from public.profiles`)
check(r.ok && r.rows[0].n === 1, 'learner must see own profile')
r = await as('authenticated', U1, `insert into public.profiles (id, name) values ('${U1}','Test')`)
check(r.ok, `own profile insert (needs the reconciled draft's grants): ${r.err}`)
r = await as('authenticated', U1, `update public.profiles set name='X' where id='${U1}'`)
check(r.ok, `own profile update: ${r.err}`)
for (const t of ['subscriptions','leaderboard','apple_subscription_events','cases','user_progress']) {
  r = await as('anon', null, `select count(*)::int n from public.${t}`)
  check(!r.ok || r.rows[0].n === 0, `anon read of ${t}`)
}

section('PHASE 3d: server paths (service_role) still work, including account deletion cleanup')
for (const t of LEGACY) {
  const s = await as('service_role', null, `select count(*)::int n from public.${t}`)
  check(s.ok && s.rows[0].n >= 1, `service_role cannot read ${t}: ${s.err}`)
}
for (const t of ['profiles','ecg_competency_attempts','exam_usage','case_completions','leaderboard','mcq_answers','user_activity','user_progress','feedback','app_errors']) {
  const d = await as('service_role', null, `delete from public.${t}`)
  check(d.ok, `service_role cleanup delete on ${t}: ${d.err}`)
}

console.log(`\nRESULT: ${checks - failures}/${checks} checks passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
