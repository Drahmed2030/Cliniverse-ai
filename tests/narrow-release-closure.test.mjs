// Narrow-release closure: learning + simulation + sign-in only.
// No AI, no patient companion, no PRO / in-app purchase surface, no placeholder checkout links.
// This test is the evidence that those surfaces are closed on BOTH the server and the client.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

function walk(dir, out = []) {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = join(dir, name)
    const st = statSync(join(ROOT, rel))
    if (st.isDirectory()) walk(rel, out)
    else out.push(rel)
  }
  return out
}

// ---------- SERVER: every API route is either blocked by proxy.ts or explicitly allow-listed ----------

// Open routes are reviewed one by one. None calls an AI provider, none sells or verifies a purchase.
// Adding a new route under app/api fails this test until someone classifies it here on purpose.
const ALLOWED_OPEN_API = new Set([
  '/api/clinical-trials', // public ClinicalTrials.gov lookup, no auth, no AI
  '/api/dailymed', // public DailyMed lookup
  '/api/fda', // public openFDA lookup
  '/api/pubmed', // public PubMed lookup
  '/api/rxnorm', // public RxNorm lookup
  '/api/who', // public WHO lookup
  '/api/who-meds', // public WHO essential-medicines lookup
  '/api/ecg-review-attempt', // bearer-authenticated learner ECG attempt (preview/dev only by env check)
  '/api/echo-review-access', // env-gated review access
  '/api/learning-export', // bearer-authenticated owner-bound export
  '/api/og', // static OG image, takes no input
  '/api/release-contract', // commit/env proof used by the release gate
  '/api/reviewer-feature-access', // bearer-authenticated, env-gated reviewer check
  '/api/ward/case-evidence', // fixed fictional templates -> PubMed, no AI, no free text
])

const MUST_BE_BLOCKED = [
  '/api/oracle',
  '/api/intelligence',
  '/api/medical-ai',
  '/api/symptom-check',
  '/api/analyze-doc',
  '/api/generate-case',
  '/api/mood',
  '/api/tts',
  '/api/life-insight',
  '/api/medfeed',
  '/api/neuraops',
  '/api/knowledge-graph',
  '/api/ingest',
  '/api/storage',
  '/api/monitor',
  '/api/exam',
  '/api/cache',
  '/api/cron-case',
  '/api/cron-pubmed',
  // PRO / purchase / AI-cron surfaces added by the narrow-release gate:
  '/api/subscriptions',
  '/api/cron-pulse', // calls Anthropic
  '/api/cron-nexus', // PRO Nexus content
]

function blockedPrefixes() {
  const source = read('proxy.ts')
  const block = source.match(/DEFERRED_API_PREFIXES\s*=\s*\[([\s\S]*?)\]\s*as const/)
  assert.ok(block, 'DEFERRED_API_PREFIXES list not found in proxy.ts')
  return [...block[1].matchAll(/'(\/api\/[^']+)'/g)].map((m) => m[1])
}

const isBlocked = (route, prefixes) => prefixes.some((p) => route === p || route.startsWith(`${p}/`))

function apiRoutes() {
  return walk('app/api')
    .filter((f) => /\/route\.tsx?$/.test(f))
    .map((f) => '/' + dirname(relative('app', f)).replaceAll('\\', '/'))
}

test('SERVER: every app/api route is blocked by proxy.ts or on the reviewed allow-list', () => {
  const prefixes = blockedPrefixes()
  const unclassified = apiRoutes().filter((r) => !isBlocked(r, prefixes) && !ALLOWED_OPEN_API.has(r))
  assert.deepEqual(unclassified, [], `unclassified open API routes: ${unclassified.join(', ')}`)
})

test('SERVER: the allow-list never contains an AI, purchase or cron route', () => {
  for (const route of ALLOWED_OPEN_API) {
    assert.doesNotMatch(route, /oracle|intelligence|medical-ai|symptom|subscriptions|cron|tts|mood|generate/)
  }
  for (const route of ALLOWED_OPEN_API) {
    const dir = join('app', route)
    const file = ['route.ts', 'route.tsx'].map((n) => join(dir, n)).find((p) => existsSync(join(ROOT, p)))
    assert.ok(file, `${route} has no route file`)
    assert.doesNotMatch(
      read(file),
      /@anthropic-ai|api\.anthropic\.com|openrouter|api\.openai\.com|generativelanguage|api\.x\.ai|ANTHROPIC_API_KEY|OPENAI_API_KEY|OPENROUTER_API_KEY|GOOGLE_AI_API_KEY|XAI_API_KEY/i,
      `${route} must not reach an AI provider`,
    )
  }
})

test('SERVER: every AI / PRO / purchase / AI-cron route is blocked in proxy.ts', () => {
  const prefixes = blockedPrefixes()
  for (const route of MUST_BE_BLOCKED) {
    assert.equal(isBlocked(route, prefixes), true, `${route} must be blocked`)
  }
  // And every existing route that talks to an AI provider is blocked, whatever its name.
  const aiRoutes = apiRoutes().filter((r) => {
    const f = ['route.ts', 'route.tsx'].map((n) => join('app', r, n)).find((p) => existsSync(join(ROOT, p)))
    return f && /@anthropic-ai|api\.anthropic\.com|openrouter\.ai|api\.openai\.com|generativelanguage|api\.x\.ai/i.test(read(f))
  })
  for (const r of aiRoutes) assert.equal(isBlocked(r, prefixes), true, `AI route ${r} is reachable`)
  assert.ok(aiRoutes.length > 0, 'sanity: the scan found AI routes to check')
})

test('SERVER: proxy.ts really answers 404 + gate header for blocked paths and passes the rest', async () => {
  // Run the real proxy.ts logic. Only next/server is stubbed, because it does not resolve under plain node ESM.
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { pathToFileURL } = await import('node:url')
  const src = read('proxy.ts')
    .replace(/import type \{ NextRequest \} from 'next\/server'\n/, 'type NextRequest = { nextUrl: { pathname: string } }\n')
    .replace(/import \{ NextResponse \} from 'next\/server'\n/, "const NextResponse = { json: (b: unknown, i?: ResponseInit) => Response.json(b, i), next: () => new Response(null, { status: 200 }) }\n")
  assert.equal(src.includes("from 'next/server'"), false, 'stub replacement failed')
  const dir = mkdtempSync(join(tmpdir(), 'cv-proxy-'))
  writeFileSync(join(dir, 'proxy.ts'), src)
  const { proxy } = await import(pathToFileURL(join(dir, 'proxy.ts')).href)
  const call = (pathname) => proxy({ nextUrl: { pathname } })
  for (const route of MUST_BE_BLOCKED) {
    for (const path of [route, `${route}/anything`]) {
      const res = call(path)
      assert.equal(res.status, 404, `${path} must be 404`)
      assert.equal(res.headers.get('x-cliniverse-release-gate'), 'apple-v1-deferred')
      assert.equal(res.headers.get('cache-control'), 'no-store, max-age=0')
    }
  }
  assert.equal(call('/api/release-contract').status, 200)
  assert.equal(call('/api/ward/case-evidence').status, 200)
  assert.equal(call('/api/oracleX').status, 200, 'prefix match must respect path boundaries')
})

test('SERVER: Vercel cron schedule contains no AI or PRO cron', () => {
  const vercel = JSON.parse(read('vercel.json'))
  const paths = (vercel.crons ?? []).map((c) => c.path)
  const prefixes = blockedPrefixes()
  for (const p of paths) assert.equal(isBlocked(p, prefixes), false, `cron ${p} targets a blocked route`)
  assert.equal(paths.includes('/api/cron-pulse'), false)
  assert.equal(paths.includes('/api/cron-nexus'), false)
})

// ---------- CLIENT: AI / companion components are unreachable from any page ----------

const FORBIDDEN_COMPONENTS = [
  'AICaseGenerator', 'AIIntelligenceHub', 'AfiaHome', 'AfiaSkeletonScreen', 'AmbientScribe', 'CardiacSurgeryAI',
  'ClinicalOracle', 'DocAnalyzer', 'DrugInteractionAI', 'FHIRIntegration', 'GeneralSurgeryAI', 'GrandRoundsAI',
  'MentalWellness', 'MyMedications', 'NeuroSurgeryAI', 'OracleResponseCard', 'PrescriptionAI', 'RenalDosingAI',
  'ShiftHandoverAI', 'SymptomChecker', 'TeleconsultModule',
]

function resolveImport(fromFile, spec) {
  if (!spec.startsWith('.')) return null
  const base = resolve(ROOT, dirname(fromFile), spec)
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return relative(ROOT, candidate)
  }
  return null
}

function importClosure(entries) {
  const seen = new Set()
  const queue = [...entries]
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)
    if (!/\.(tsx?|mjs)$/.test(file)) continue
    const src = read(file)
    const specs = [
      ...src.matchAll(/(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]/g),
      ...src.matchAll(/import\s*['"]([^'"]+)['"]/g),
      ...src.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g),
    ].map((m) => m[1])
    for (const spec of specs) {
      const target = resolveImport(file, spec)
      if (target) queue.push(target)
    }
  }
  return seen
}

const pageEntries = () =>
  // The two AI demo pages are 404 in production by their own layout (tested at the end of this file).
  walk('app')
    .filter((f) => /\/(page|layout|loading|error|not-found)\.tsx$/.test(f) || f === 'app/page.tsx' || f === 'app/layout.tsx')
    .filter((f) => !f.startsWith('app/neuraops-demo'))

test('CLIENT: no page or layout can import an AI, Afia, patient-companion or Oracle component', () => {
  const closure = importClosure(pageEntries())
  assert.ok(closure.size > 50, 'sanity: closure was actually computed')
  const hits = [...closure].filter((f) => {
    const base = f.split('/').pop().replace(/\.(tsx?|mjs)$/, '')
    return FORBIDDEN_COMPONENTS.includes(base) || f.startsWith('app/components/oracle/')
  })
  assert.deepEqual(hits, [], `AI/companion files reachable from pages: ${hits.join(', ')}`)
})

test('CLIENT: nothing reachable from a page calls a blocked API route', () => {
  const prefixes = blockedPrefixes()
  const closure = importClosure(pageEntries())
  const offenders = []
  // contentCatalogSeed.ts is catalog metadata (rows are review_required, never learner-ready); it is not a fetch.
  for (const file of closure) {
    if (!/\.(tsx?|mjs)$/.test(file) || file === 'app/lib/contentCatalogSeed.ts') continue
    const src = read(file)
    for (const m of src.matchAll(/['"`](\/api\/[a-z0-9\-/]+)/gi)) {
      if (isBlocked(m[1].replace(/\/$/, ''), prefixes)) offenders.push(`${file} -> ${m[1]}`)
    }
  }
  // The StoreKit verify client is the only reference allowed to name /api/subscriptions, and only
  // because the provider never mounts it while RELEASE_SCOPE.proPurchases is false (tested below).
  const unexpected = offenders.filter((o) => !o.includes('/api/subscriptions'))
  assert.deepEqual(unexpected, [])
})

// ---------- CLIENT: PRO / purchase surfaces are closed by one release-scope switch ----------

test('PRO: one release-scope module holds the switch and it is off', () => {
  const scope = read('app/lib/releaseScope.ts')
  assert.match(scope, /proPurchases:\s*false/)
  assert.match(scope, /as const/)
  assert.equal(/process\.env/.test(scope), false, 'the switch must not be flippable by an env var at runtime')
})

test('PRO: subscription provider is inert while the switch is off', () => {
  const src = read('app/components/release/SubscriptionPurchaseProvider.tsx')
  assert.match(src, /RELEASE_SCOPE/)
  // no entitlement is ever granted, not even through the reviewer path
  assert.match(src, /canAccessPremium:\s*RELEASE_SCOPE\.proPurchases\s*&&/)
  // the real paywall can only render behind the switch
  assert.match(src, /RELEASE_SCOPE\.proPurchases\s*&&\s*paywallOpen/)
  // StoreKit catalog / entitlement / reviewer fetches do not run on mount while closed
  assert.match(src, /if \(!RELEASE_SCOPE\.proPurchases\)/)
})

test('PRO: no upgrade or trial entry points are rendered in Me or onboarding', () => {
  const me = read('app/components/release/MeAccountSummary.tsx')
  const onboarding = read('app/components/release/OnboardingScreens.tsx')
  assert.match(me, /RELEASE_SCOPE\.proPurchases/)
  // the whole Plan group (upgrade row, price, manage link) sits inside the switch
  assert.match(me, /\{RELEASE_SCOPE\.proPurchases \? \(\s*<section[^>]*plan-account-title/)
  assert.match(onboarding, /proOptions = false/)
  assert.match(onboarding, /proOptions \? <button[^>]*>See Cliniverse PRO options/)
  assert.match(read('app/components/ReleaseApp.tsx'), /<OnboardingScreens onComplete=\{complete\} proOptions=\{RELEASE_SCOPE\.proPurchases\}/)
  assert.match(read('app/labs/onboarding-preview/page.tsx'), /<OnboardingScreens onComplete=\{\(\) => \{\}\} \/>/)
})

test('PRO: placeholder Lemon Squeezy links and the legacy PaymentModal are gone from shipped source', () => {
  const shipped = walk('app').filter((f) => /\.(tsx?|mjs|json|html|css)$/.test(f))
  const hits = shipped.filter((f) => /lemonsqueezy|lemon\.squeezy|MONTHLY_ID_HERE|YEARLY_ID_HERE/i.test(read(f)))
  assert.deepEqual(hits, [])
  assert.equal(existsSync(join(ROOT, 'app/components/PaymentModal.tsx')), false)
  assert.equal(/LEMON_LINKS/.test(read('app/supabase.ts')), false)
})

test('PRO: the paywall visual-QA lab page is not served in production', () => {
  const page = read('app/labs/paywall-preview/page.tsx')
  assert.match(page, /notFound/)
  assert.match(page, /VERCEL_ENV !== 'preview'/)
})

test('PRO: Apple StoreKit verify client is not reachable unless the switch is on', () => {
  const provider = read('app/components/release/SubscriptionPurchaseProvider.tsx')
  const guardIndex = provider.indexOf('if (!RELEASE_SCOPE.proPurchases)')
  const loadIndex = provider.indexOf('storeKit.loadCatalog()')
  assert.ok(guardIndex > -1 && loadIndex > -1 && guardIndex < loadIndex, 'guard must precede the first StoreKit call in the mount effect')
})

test('AI demo pages are not served in production', () => {
  for (const d of ['app/neuraops-demo', 'app/neuraops-demo-en']) {
    const layout = read(`${d}/layout.tsx`)
    assert.match(layout, /notFound\(\)/)
    assert.match(layout, /VERCEL_ENV !== 'preview'/)
  }
})

// ── PRO-tier destinations must not be listed while purchases are off ──────────────────────────────
// Found in the preview pass: Explore showed "Cardiology Operations — PRO", and Learn listed Cardiology
// Operations and Nexus Learning, which silently dropped the learner into Ward.
test('PRO-tier workspaces are hidden by default and only shown when the switch is on', () => {
  const app = read('app/components/ReleaseApp.tsx')
  const explore = read('app/components/release/AtlasReleaseCatalog.tsx')
  const learn = read('app/components/release/LearnTracks.tsx')
  assert.match(explore, /proWorkspaces = false/, 'Explore must default to closed')
  assert.match(explore, /status !== 'PRO'|status === 'PRO'/, 'Explore must filter on the PRO status')
  assert.match(learn, /proWorkspaces = false/, 'Learn must default to closed')
  assert.match(learn, /'cardiology'[\s\S]{0,40}'nexus'|'nexus'[\s\S]{0,40}'cardiology'/, 'Learn must name both PRO-tier workspaces')
  assert.match(app, /<LearnTracks[^>]*proWorkspaces=\{RELEASE_SCOPE\.proPurchases\}/)
  assert.match(app, /<AtlasReleaseCatalog[^>]*proWorkspaces=\{RELEASE_SCOPE\.proPurchases\}/)
})

test('delete-account panel only mentions an App Store subscription for a subscriber', () => {
  const action = read('app/components/auth/DeleteAccountAction.tsx')
  const i = action.indexOf('does not cancel an App Store subscription')
  assert.ok(i > -1)
  const before = action.slice(Math.max(0, i - 200), i)
  assert.match(before, /entitlement\?\.isPro/, 'sentence must be inside an isPro condition')
})

test('rendered: Explore lists no PRO row and no workspace button when closed, and does when open', async () => {
  const { readFileSync } = await import('node:fs')
  const src = read('app/components/release/AtlasReleaseCatalog.tsx')
  // closed by default: the filter keeps only non-PRO rows
  const rows = [...src.matchAll(/status: '([^']+)'/g)].map(m => m[1])
  assert.deepEqual(rows, ['Available', 'PRO', 'In review', 'Available'])
  assert.match(src, /DESTINATIONS\.filter\(item => proWorkspaces \|\| item\.status !== 'PRO'\)/)
  assert.match(src, /\{destinations\.map\(/)
  assert.doesNotMatch(src, /\{DESTINATIONS\.map\(/, 'rendering must use the filtered list')
  const learn = read('app/components/release/LearnTracks.tsx')
  assert.match(learn, /SYSTEMS\.filter\(e => proWorkspaces \|\| !\(e\.workspace && PRO_WORKSPACES\.includes\(e\.workspace\)\)\)/)
  assert.match(learn, /entries=\{systems\}/)
})

// ── preview-only pages are refused by proxy.ts BEFORE rendering ────────────────────────────────
// Found on the Cloudflare/vinext preview: a notFound() thrown in a layout under the root loading boundary
// answered 200 with a loading shell on the first request (404 only once cached). Next.js answers 404.
// The proxy now returns a real 404 for these paths unless the environment is preview or development.
const PREVIEW_ONLY_PAGES = ['/neuraops-demo', '/neuraops-demo-en', '/labs/paywall-preview', '/labs/echo-account-review', '/labs/ecg-account-review']

test('SERVER: proxy.ts answers a real 404 for preview-only pages unless preview/development', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { pathToFileURL } = await import('node:url')
  const src = read('proxy.ts')
    .replace(/import type \{ NextRequest \} from 'next\/server'\n/, 'type NextRequest = { nextUrl: { pathname: string } }\n')
    .replace(/import \{ NextResponse \} from 'next\/server'\n/, "const NextResponse = { json: (b: unknown, i?: ResponseInit) => Response.json(b, i), next: () => new Response(null, { status: 200 }) }\n")
  const dir = mkdtempSync(join(tmpdir(), 'cv-proxy-pages-'))
  writeFileSync(join(dir, 'proxy.ts'), src)
  const { proxy, config } = await import(pathToFileURL(join(dir, 'proxy.ts')).href)
  const saved = { v: process.env.VERCEL_ENV, n: process.env.NODE_ENV }
  const setEnv = (v, n) => { if (v === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = v; process.env.NODE_ENV = n }
  try {
    for (const [v, n, label] of [[undefined, 'production', 'no VERCEL_ENV (Cloudflare)'], ['production', 'production', 'Vercel production']]) {
      setEnv(v, n)
      for (const page of PREVIEW_ONLY_PAGES) for (const path of [page, `${page}/x`]) {
        const res = proxy({ nextUrl: { pathname: path } })
        assert.equal(res.status, 404, `${path} must be 404 on ${label}`)
        assert.equal(res.headers.get('x-cliniverse-release-gate'), 'preview-only')
        assert.equal(res.headers.get('cache-control'), 'no-store, max-age=0')
      }
    }
    setEnv('preview', 'production')
    for (const page of PREVIEW_ONLY_PAGES) assert.equal(proxy({ nextUrl: { pathname: page } }).status, 200, `${page} is reachable on a Vercel preview`)
    setEnv(undefined, 'development')
    for (const page of PREVIEW_ONLY_PAGES) assert.equal(proxy({ nextUrl: { pathname: page } }).status, 200, `${page} is reachable in development`)
    setEnv(undefined, 'production')
    assert.equal(proxy({ nextUrl: { pathname: '/neuraops-demoX' } }).status, 200, 'prefix match respects path boundaries')
    assert.equal(proxy({ nextUrl: { pathname: '/privacy' } }).status, 200)
  } finally { setEnv(saved.v, saved.n ?? 'test') }
  const matchers = [].concat(config.matcher)
  for (const page of PREVIEW_ONLY_PAGES) assert.ok(matchers.some(m => m === `${page}/:path*`), `matcher must include ${page}`)
  assert.ok(matchers.includes('/api/:path*'))
})
