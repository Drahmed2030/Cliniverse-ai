// Cloudflare move preparation (local build/preview only). Nothing here deploys, authenticates, or touches DNS.
// Contracts: the Vercel/Codemagic build path is unchanged, the release contract works without VERCEL_* variables,
// preview-only gates stay closed on Cloudflare, no secret is committed, and every env var name is documented.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { releaseEnvironment, releaseCommit } from '../app/lib/releaseEnvironment.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = p => readFileSync(join(ROOT, p), 'utf8')
const SHA = 'a'.repeat(40)

// ── release environment helper ────────────────────────────────────────────────────────────────
test('release environment: Vercel values keep working unchanged', () => {
  assert.equal(releaseEnvironment({ VERCEL_ENV: 'production' }), 'production')
  assert.equal(releaseEnvironment({ VERCEL_ENV: 'preview' }), 'preview')
  assert.equal(releaseCommit({ VERCEL_GIT_COMMIT_SHA: SHA }), SHA)
})

test('release environment: Cloudflare supplies production and commit through RELEASE_* names', () => {
  assert.equal(releaseEnvironment({ RELEASE_ENVIRONMENT: 'production' }), 'production')
  assert.equal(releaseCommit({ RELEASE_COMMIT_SHA: SHA }), SHA)
})

test('release environment: nothing is inferred, and Cloudflare can never claim preview', () => {
  assert.equal(releaseEnvironment({}), null)
  assert.equal(releaseCommit({}), null)
  assert.equal(releaseEnvironment({ RELEASE_ENVIRONMENT: 'preview' }), null, 'RELEASE_ENVIRONMENT may only say production')
  assert.equal(releaseEnvironment({ RELEASE_ENVIRONMENT: 'staging' }), null)
  assert.equal(releaseEnvironment({ VERCEL_ENV: 'preview', RELEASE_ENVIRONMENT: 'production' }), 'preview', 'VERCEL_ENV wins')
  assert.equal(releaseCommit({ RELEASE_COMMIT_SHA: 'main' }), null, 'a commit must be a full lowercase SHA')
  assert.equal(releaseCommit({ RELEASE_COMMIT_SHA: SHA.toUpperCase() }), null)
})

test('release-contract and reviewer access use the helper; preview-only gates still read VERCEL_ENV directly', () => {
  assert.match(read('app/api/release-contract/route.ts'), /releaseCommit\(process\.env\)/)
  assert.match(read('app/api/release-contract/route.ts'), /releaseEnvironment\(process\.env\)/)
  assert.match(read('app/api/reviewer-feature-access/route.ts'), /releaseEnvironment\(process\.env\)/)
  for (const f of [
    'app/neuraops-demo/layout.tsx', 'app/neuraops-demo-en/layout.tsx', 'app/labs/paywall-preview/page.tsx',
    'app/labs/echo-account-review/page.tsx', 'app/labs/ecg-account-review/page.tsx', 'app/labs/case-batch-preview/page.tsx',
    'app/api/echo-review-access/route.ts', 'app/api/ecg-review-attempt/route.ts', 'app/page.tsx',
  ]) {
    const src = read(f)
    assert.doesNotMatch(src, /RELEASE_ENVIRONMENT|releaseEnvironment/, `${f} must stay closed unless VERCEL_ENV is preview`)
    assert.match(src, /VERCEL_ENV|NODE_ENV/, `${f} keeps its original gate`)
  }
})

// ── build path ────────────────────────────────────────────────────────────────────────────────
test('the Vercel and Codemagic build path is unchanged', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.scripts.build, 'next build')
  assert.equal(pkg.scripts.start, 'next start')
  assert.equal(pkg.scripts.dev, 'next dev')
  assert.ok(pkg.dependencies.next || pkg.devDependencies?.next)
  const cm = read('codemagic.yaml')
  assert.doesNotMatch(cm, /vinext|cloudflare|wrangler|vite build/i, 'Codemagic must not build or deploy through Cloudflare tooling')
  assert.doesNotMatch(read('vercel.json'), /vinext|cloudflare/i)
})

test('Cloudflare config exists with a local preview path and no deploy in tests or CI', () => {
  assert.ok(existsSync(join(ROOT, 'vite.config.ts')) || existsSync(join(ROOT, 'vite.config.mts')))
  assert.ok(existsSync(join(ROOT, 'cloudflare.config.ts')))
  const vite = existsSync(join(ROOT, 'vite.config.ts')) ? read('vite.config.ts') : read('vite.config.mts')
  assert.match(vite, /vinext/)
  assert.match(vite, /cloudflare/i)
  const pkg = JSON.parse(read('package.json'))
  assert.ok(pkg.scripts['build:vinext'], 'build:vinext script')
  assert.ok(pkg.scripts['start:vinext'], 'start:vinext (local preview) script')
  for (const dir of ['.github/workflows']) {
    if (!existsSync(join(ROOT, dir))) continue
    for (const f of readdirSync(join(ROOT, dir))) assert.doesNotMatch(read(`${dir}/${f}`), /vinext-cloudflare deploy|@vinext\/cloudflare deploy|wrangler deploy/)
  }
})

// ── no secrets ────────────────────────────────────────────────────────────────────────────────
test('no secret values in the Cloudflare files or docs (env names only)', () => {
  const files = ['cloudflare.config.ts', 'docs/CLOUDFLARE_CUTOVER.md', 'scripts/cloudflare-local-proof.mjs']
  for (const f of files) {
    assert.ok(existsSync(join(ROOT, f)), `${f} exists`)
    const src = read(f)
    assert.doesNotMatch(src, /eyJ[A-Za-z0-9_-]{20,}/, `${f}: JWT-like value`)
    assert.doesNotMatch(src, /\bsk-[A-Za-z0-9_-]{16,}/, `${f}: API-key-like value`)
    assert.doesNotMatch(src, /\bsb_(secret|publishable)_[A-Za-z0-9_-]{8,}/, `${f}: Supabase key`)
    assert.doesNotMatch(src, /\b[0-9a-f]{32,}\b(?<!\b[0-9a-f]{40}\b)/, `${f}: long hex value`)
    assert.doesNotMatch(src, /(API_KEY|SECRET|TOKEN|SERVICE_ROLE_KEY)\s*[:=]\s*['"][^'"]{6,}['"]/, `${f}: secret assigned a value`)
  }
})

test('every environment variable name the app reads is documented, and AI/cron/storage names are marked "do not set"', () => {
  const doc = read('docs/CLOUDFLARE_CUTOVER.md')
  const names = new Set()
  const walk = d => { for (const e of readdirSync(join(ROOT, d))) { const p = join(d, e); const s = statSync(join(ROOT, p)); if (s.isDirectory()) { if (e !== 'node_modules') walk(p) } else if (/\.(ts|tsx)$/.test(e)) for (const m of read(p).matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) names.add(m[1]) } }
  walk('app'); for (const m of read('proxy.ts').matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) names.add(m[1])
  for (const n of ['RELEASE_ENVIRONMENT', 'RELEASE_COMMIT_SHA']) names.add(n)
  const missing = [...names].filter(n => !doc.includes(n))
  assert.deepEqual(missing, [], `undocumented env names: ${missing.join(', ')}`)
  const doNotSet = doc.slice(doc.indexOf('Do NOT set'))
  for (const n of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'XAI_API_KEY', 'GOOGLE_AI_API_KEY', 'OPENROUTER_API_KEY', 'CRON_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'AWS_SECRET_ACCESS_KEY', 'TELEGRAM_BOT_TOKEN', 'RELEASE_ENABLE_ORACLE'])
    assert.ok(doNotSet.includes(n), `${n} must be listed under "Do NOT set"`)
})

test('the cutover doc states cost, blockers, cutover and rollback', () => {
  const doc = read('docs/CLOUDFLARE_CUTOVER.md')
  for (const h of ['## Cost', '## Blockers', '## Cutover', '## Rollback', '## Environment names']) assert.ok(doc.includes(h), `missing section ${h}`)
  assert.match(doc, /No DNS/i)
})

// ── the local proof script is the executable evidence; run it only when pointed at a preview ──────
test('local proof script exists and covers every closure class', () => {
  const src = read('scripts/cloudflare-local-proof.mjs')
  for (const p of ['/api/oracle', '/api/subscriptions/apple/verify', '/api/cron-pulse', '/api/cron-nexus', '/api/release-contract', '/privacy', '/terms', '/support', '/reset-password', '/labs/paywall-preview', '/neuraops-demo'])
    assert.ok(src.includes(p), `proof covers ${p}`)
  assert.match(src, /apple-v1-deferred/)
  assert.match(src, /localhost|127\.0\.0\.1/, 'must refuse non-local targets')
})
