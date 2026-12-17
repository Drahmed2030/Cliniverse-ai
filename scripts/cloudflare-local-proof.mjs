#!/usr/bin/env node
// Local-only proof that the Cloudflare (vinext/workerd) preview behaves like the Vercel release.
// Usage: node scripts/cloudflare-local-proof.mjs [baseUrl] [expectedCommit]
//   baseUrl defaults to http://localhost:4180 (npm run start:vinext -- --port 4180)
// It refuses any non-local target, sends no credentials and never writes to Supabase.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const base = (process.argv[2] ?? 'http://localhost:4180').replace(/\/$/, '')
const expectedCommit = process.argv[3] ?? process.env.RELEASE_COMMIT_SHA ?? ''
const host = new URL(base).hostname
if (host !== 'localhost' && host !== '127.0.0.1') { console.error(`REFUSED: ${host} is not local`); process.exit(2) }

let failed = 0
const ok = (cond, label, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? '  [' + detail + ']' : ''}`); if (!cond) failed++ }
const get = (p, init) => fetch(base + p, { redirect: 'manual', ...init })
const text = async r => (await r.text()).replace(/\s+/g, ' ')

// 1. Deferred API prefixes (AI, PRO, subscriptions, crons, storage, ...): every one, both methods.
const deferred = [...readFileSync(join(ROOT, 'proxy.ts'), 'utf8').matchAll(/'(\/api\/[a-z0-9-]+)'/g)].map(m => m[1])
const mustCover = ['/api/oracle', '/api/subscriptions/apple/verify', '/api/cron-pulse', '/api/cron-nexus']
for (const p of mustCover) ok(deferred.some(d => p === d || p.startsWith(d + '/')), `proxy list covers ${p}`)
for (const prefix of deferred) {
  for (const method of ['GET', 'POST']) {
    const r = await get(prefix + (prefix === '/api/subscriptions' ? '/apple/verify' : ''), { method, body: method === 'POST' ? '{}' : undefined, headers: { 'content-type': 'application/json' } })
    ok(r.status === 404 && r.headers.get('x-cliniverse-release-gate') === 'apple-v1-deferred', `${method} ${prefix} closed`, `${r.status} gate=${r.headers.get('x-cliniverse-release-gate')}`)
  }
}
for (const p of ['/api/oracle/anything', '/api/subscriptions/apple/verify', '/api/cron-pulse', '/api/cron-nexus']) {
  const r = await get(p, { method: 'POST', body: '{}' })
  ok(r.status === 404 && r.headers.get('x-cliniverse-release-gate') === 'apple-v1-deferred', `POST ${p} closed`, String(r.status))
}

// 2. Preview-only pages and APIs stay closed (VERCEL_ENV is never preview on Cloudflare).
for (const p of ['/labs/paywall-preview', '/neuraops-demo', '/neuraops-demo-en', '/labs/echo-account-review', '/labs/ecg-account-review']) {
  const r = await get(p); ok(r.status === 404, `page ${p} is 404`, String(r.status))
}
for (const p of ['/api/echo-review-access', '/api/ecg-review-attempt']) {
  const r = await get(p); ok(r.status !== 200, `${p} is not open`, String(r.status))
}
const rev = await get('/api/reviewer-feature-access')
ok(rev.status === 401, 'reviewer access needs a token (same as Vercel production)', String(rev.status))

// 3. Release contract: what scripts/verify-native-release-origin.mjs checks, against this preview.
const rc = await get('/api/release-contract'); const contract = await rc.json().catch(() => ({}))
ok(rc.status === 200, '/api/release-contract 200', String(rc.status))
ok(contract.product === 'Cliniverse AI' && contract.channel === 'apple-v1', 'contract product and channel', JSON.stringify([contract.product, contract.channel]))
ok(contract.environment === 'production', 'contract environment is production', String(contract.environment))
ok(/^[0-9a-f]{40}$/.test(contract.commit ?? ''), 'contract commit is a full SHA')
ok(expectedCommit !== '' && contract.commit === expectedCommit, 'contract commit equals the build commit', `${contract.commit} vs ${expectedCommit}`)
ok(/no-store/.test(rc.headers.get('cache-control') ?? ''), 'contract is not cacheable')

// 4. Legal and support pages: served, narrow wording, retention decision present, nothing closed leaks in.
const BANNED = /\b(PRO|StoreKit|Oracle|Lemon|paywall|subscription|renews?)\b/
for (const p of ['/privacy', '/terms', '/support']) {
  const r = await get(p); const body = await text(r)
  ok(r.status === 200, `${p} 200`, String(r.status))
  const visible = body.replace(/<script.*?<\/script>/g, ' ').replace(/<style.*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/does not offer purchases[^.]*\./gi, ' ').replace(/does not include AI features[^.]*\./gi, ' ')
  ok(!BANNED.test(visible), `${p} has no PRO/purchase/AI wording`)
  ok(/immediate and permanent/i.test(visible) && /within 30 days/i.test(visible), `${p} states the retention decision`)
}
ok((await get('/support').then(text)).includes('support@cliniverseai.com'), '/support shows the support address')
const pr = await get('/privacy.html'); ok([301, 307, 308].includes(pr.status) && (pr.headers.get('location') ?? '').endsWith('/privacy'), '/privacy.html redirects to /privacy', `${pr.status} ${pr.headers.get('location')}`)

// 5. Password reset page: headers that keep one-time tokens out of Referer and caches, and the invalid-link state.
const rs = await get('/reset-password'); const rsBody = await text(rs)
ok(rs.status === 200, '/reset-password 200', String(rs.status))
ok(rs.headers.get('referrer-policy') === 'no-referrer', 'reset-password: Referrer-Policy no-referrer', String(rs.headers.get('referrer-policy')))
ok(/no-store/.test(rs.headers.get('cache-control') ?? ''), 'reset-password: Cache-Control no-store', String(rs.headers.get('cache-control')))
ok(/noindex/.test(rs.headers.get('x-robots-tag') ?? ''), 'reset-password: X-Robots-Tag noindex')
ok(/Reset your password/.test(rsBody), 'reset-password page renders')

// 6. App shell and service-worker headers.
const home = await get('/'); ok(home.status === 200, '/ (sign-in shell) 200', String(home.status))
const sw = await get('/sw.js'); ok(sw.status === 404 || /no-cache|no-store/.test(sw.headers.get('cache-control') ?? ''), '/sw.js is never cached by the browser', `${sw.status} ${sw.headers.get('cache-control')}`)
const asset = await get('/native-offline.html'); ok(asset.status === 200, 'native offline recovery page served', String(asset.status))

console.log(failed === 0 ? '\nALL CHECKS PASSED' : `\n${failed} CHECK(S) FAILED`)
process.exit(failed === 0 ? 0 : 1)
