import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

// Source for deferred modules remains in the repository, but Apple v1 must not
// expose their server-side APIs merely because Next.js discovers route files.
const DEFERRED_API_PREFIXES = [
  '/api/analyze-doc',
  '/api/cache',
  '/api/cron-nexus',
  '/api/cron-pulse',
  '/api/cron-case',
  '/api/cron-pubmed',
  '/api/exam',
  '/api/generate-case',
  '/api/ingest',
  '/api/intelligence',
  '/api/knowledge-graph',
  '/api/life-insight',
  '/api/medfeed',
  '/api/medical-ai',
  '/api/monitor',
  '/api/mood',
  '/api/neuraops',
  '/api/oracle',
  '/api/storage',
  '/api/subscriptions',
  '/api/symptom-check',
  '/api/tts',
] as const

// Pages that exist only for preview and development. Each one also calls notFound() in its own layout or page,
// but a notFound() thrown under a streaming loading boundary can answer 200 on some runtimes (seen on the
// Cloudflare/vinext preview). Refusing here returns a real 404 before anything renders, on every platform.
const PREVIEW_ONLY_PAGE_PREFIXES = [
  '/neuraops-demo',
  '/neuraops-demo-en',
  '/labs/paywall-preview',
  '/labs/echo-account-review',
  '/labs/ecg-account-review',
] as const

function matchesPrefix(pathname: string, prefixes: readonly string[]) {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

// Same condition the pages themselves use: only a Vercel preview or local development opens them.
function previewSurfacesOpen() {
  return process.env.VERCEL_ENV === 'preview' || process.env.NODE_ENV === 'development'
}

function isDeferredApi(pathname: string) {
  return DEFERRED_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

export function proxy(request: NextRequest) {
  if (matchesPrefix(request.nextUrl.pathname, PREVIEW_ONLY_PAGE_PREFIXES) && !previewSurfacesOpen()) {
    return NextResponse.json(
      { error: 'Not found' },
      {
        status: 404,
        headers: {
          'Cache-Control': 'no-store, max-age=0',
          'X-Cliniverse-Release-Gate': 'preview-only',
        },
      },
    )
  }

  if (isDeferredApi(request.nextUrl.pathname)) {
    return NextResponse.json(
      { error: 'Not found' },
      {
        status: 404,
        headers: {
          'Cache-Control': 'no-store, max-age=0',
          'X-Cliniverse-Release-Gate': 'apple-v1-deferred',
        },
      },
    )
  }

  return NextResponse.next()
}

// Next requires this to be a static literal. Keep it in step with PREVIEW_ONLY_PAGE_PREFIXES
// (tests/narrow-release-closure.test.mjs checks every prefix has a matcher entry).
export const config = {
  matcher: [
    '/api/:path*',
    '/neuraops-demo/:path*',
    '/neuraops-demo-en/:path*',
    '/labs/paywall-preview/:path*',
    '/labs/echo-account-review/:path*',
    '/labs/ecg-account-review/:path*',
  ],
}
