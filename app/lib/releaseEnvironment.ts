// Release identity that does not depend on the hosting provider.
//
// Vercel provides VERCEL_ENV and VERCEL_GIT_COMMIT_SHA. On Cloudflare Workers the same facts are supplied
// through two plain, non-secret variables: RELEASE_ENVIRONMENT and RELEASE_COMMIT_SHA.
//
// Safety rules:
//  - VERCEL_ENV always wins when present.
//  - RELEASE_ENVIRONMENT may only say "production". It can never claim "preview", so a mis-set variable can
//    never open a preview-only surface. Those gates read VERCEL_ENV directly and stay closed off Vercel.
//  - A commit is accepted only as a full lowercase 40-hex SHA (the native release-origin check compares it).

type Env = Record<string, string | undefined>

export function releaseEnvironment(env: Env): string | null {
  if (env.VERCEL_ENV) return env.VERCEL_ENV
  return env.RELEASE_ENVIRONMENT === 'production' ? 'production' : null
}

export function releaseCommit(env: Env): string | null {
  const candidate = env.VERCEL_GIT_COMMIT_SHA ?? env.RELEASE_COMMIT_SHA
  return candidate && /^[0-9a-f]{40}$/.test(candidate) ? candidate : null
}
