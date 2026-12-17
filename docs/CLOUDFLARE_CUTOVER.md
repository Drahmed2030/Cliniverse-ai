# Cloudflare move: preparation, cost, blockers, cutover and rollback

Status: **prepared locally, not deployed.** No DNS change, no deploy, no account login, no payment, nothing published.
Written 2026-12-18 on branch `prep/cloudflare-move-2026-12-18` (cut from the head of PR #39).
Scope is unchanged: learning and simulation, in-app sign-up/sign-in, no AI, no PRO, no purchases.

## What was added

- Adapter: **vinext 1.x** (Cloudflare's Next.js-on-Workers implementation, the default in Cloudflare's Next.js guide), with `@cloudflare/vite-plugin` v2 and the `cf` CLI. Chosen after `vinext check`: 98% compatible, `proxy.ts` supported, 0 issues. The other option, `@opennextjs/cloudflare` (OpenNext), was not evaluated further.
- `vite.config.mts`, `cloudflare.config.ts` (Worker `cliniverse-ai`, assets binding, two plain release variables), scripts `build:vinext`, `start:vinext` (local workerd preview), `dev:vinext`, `deploy:vinext`.
- `app/lib/releaseEnvironment.ts`: `/api/release-contract` and `/api/reviewer-feature-access` read `VERCEL_*` first, then `RELEASE_ENVIRONMENT` / `RELEASE_COMMIT_SHA`. `RELEASE_ENVIRONMENT` can only say `production`; it can never open a preview-only surface.
- `proxy.ts` now also refuses the five preview-only pages with a real 404 before rendering (see "Found during preparation").
- `scripts/cloudflare-local-proof.mjs`: local-only proof (refuses non-local hosts, sends no credentials, writes nothing).
- The Vercel and Codemagic path is unchanged: `build` is still `next build`, `start` is still `next start`, `codemagic.yaml` does not mention Cloudflare.

## Found during preparation

1. **vinext needs React 19.3.1 or later.** The RC pinned 19.2.4. `react`, `react-dom` and `react-server-dom-webpack` are now pinned to exactly 19.3.1. This is in the shared dependency tree, so Vercel and Codemagic builds use it too. Eight existing packages changed version in `package-lock.json` (react, react-dom, scheduler, postcss, nanoid, `@jridgewell/sourcemap-codec`, enhanced-resolve, tapable); 209 were added; none removed.
2. **Soft 404 on Cloudflare.** `notFound()` thrown in a layout under the root loading boundary answered HTTP 200 (a loading shell, no gated content) on the first request, and 404 only once cached. Next.js answers 404. Fixed by refusing the paths in `proxy.ts` first; this also hardens Vercel.
3. **Release identity.** The native release-origin check requires `environment: "production"` and the build commit from `/api/release-contract`. Both came only from `VERCEL_*`. On Cloudflare they come from `RELEASE_ENVIRONMENT` (a plain var) and `RELEASE_COMMIT_SHA` (baked in at build).
4. `"type": "module"` (added by `vinext init`) was **not** kept: `next.config.js` is CommonJS and the Vercel path must not change. The Vite config is `.mts` instead.

## Local evidence (2026-12-18)

All against the local workerd preview (`npm run start:vinext`), built from commit `e1dfe02` with `RELEASE_COMMIT_SHA` set. Nothing left this machine except reads of public Cloudflare documentation and public DNS.

- `node scripts/cloudflare-local-proof.mjs`: **85 of 85 checks passed** (output in `docs/CLOUDFLARE_LOCAL_PROOF_2026-12-18.txt`).
  - Every prefix in `proxy.ts` (AI, PRO, subscriptions, crons, storage, deferred APIs) answers 404 with `X-Cliniverse-Release-Gate: apple-v1-deferred`, for GET and POST. `/api/oracle`, `/api/subscriptions/apple/verify`, `/api/cron-pulse` and `/api/cron-nexus` are covered explicitly.
  - The five preview-only pages answer 404 on the first request. `/api/echo-review-access` and `/api/ecg-review-attempt` are not open, and `/api/reviewer-feature-access` asks for a token (401).
  - `/api/release-contract`: product and channel correct, `environment: production`, `commit` equal to the build commit, not cacheable. This is what `scripts/verify-native-release-origin.mjs` checks; the script itself only accepts the real `https://www.cliniverseai.com` origin, so it has to be run after cutover.
  - `/privacy`, `/terms`, `/support` return 200 with the retention decision, no PRO, purchase or AI wording, and the support address. `/privacy.html` redirects to `/privacy`.
  - `/reset-password` returns 200 with `Referrer-Policy: no-referrer`, `Cache-Control: no-store` and `X-Robots-Tag: noindex`; `/sw.js` is never cached.
- Browser checks against the Worker preview with a stubbed Supabase (no production calls): sign-in and sign-up forms render; signed-in tabs show no PRO, plan, paywall or AI text; no Cardiology Operations or Nexus entries; no Google or Apple buttons; the Delete account flow stays disabled until exactly `DELETE`, calls `delete-account`, clears storage and returns to the welcome screen; the reset-password page handles an invalid link, the 8-character rule, a mismatch, the success state, removes the tokens from the address bar and signs out all sessions.
- Static assets, the offline page and the web manifest are served by the assets binding.
- `next build`, `tsc --noEmit` and the full suite (1053 tests) pass on the shared dependency tree. `npm ci --dry-run` accepts the new lockfile.

**Not exercised locally:** a real sign-up, mail delivery, password recovery or deletion through the Worker (these call Supabase from the browser and are host-independent, but have not been repeated from a Cloudflare origin), real Worker startup time and CPU, custom domains, DNS and TLS, and the Codemagic build.

## Known local gotcha

`npm run build:vinext` overwrites the generated `.next/types/routes.d.ts`, so `npx tsc --noEmit` fails in that working copy until `npm run build` (`next build`) regenerates it. A fresh checkout, the Vercel build and the Codemagic build do not have this problem. Order for a full local check: `npm run build`, then `npx tsc --noEmit`, then (optionally) `npm run build:vinext` and the proof.

## Cost

Source: Cloudflare Workers pricing and limits pages, read 2026-12-18. Check them again before paying.

| Item | Amount |
| --- | --- |
| Workers Paid plan | **USD 5 per month** minimum per account |
| Included | 10 million requests and 30 million CPU-milliseconds per month |
| Beyond that | USD 0.30 per extra million requests; USD 0.02 per extra million CPU-milliseconds |
| Data transfer (egress) | no charge |
| Static asset requests (JS, CSS, images such as the ECG cases) | free and unlimited |
| Workers Free plan | 100,000 requests per day and 10 ms CPU per invocation (server-rendered pages are likely to exceed 10 ms; use Paid) |
| DNS hosting for the domain | free plan; the domain registration stays where it is |
| Spending cap | a Workers spending limit can be set in the dashboard |

Expected cost for the narrow release: **about USD 5 per month**, plus the existing domain registration. Not included: Supabase (separate), Apple Developer Program, Codemagic. Vercel would be USD 20 per month if kept; it is not needed once the Worker serves the domain, but it is the only rollback target (see Rollback).

Measured locally: the Worker code is about 8 MiB uncompressed (limit 64 MiB on both plans; Cloudflare states there is no compressed limit). Static assets: 117 files, 43 MiB, largest about 4.8 MB (limit 25 MiB each, 20,000 files on Free).

## Blockers

Nothing below can be resolved from this repository.

1. **Cloudflare account, payment method and the Workers Paid plan** (owner action).
2. **The domain's DNS must move to Cloudflare** for the Worker to serve `www.cliniverseai.com`. It is hosted at the registrar's nameservers today (`dns1/dns2.registrar-servers.com`). The same zone also carries mail and sender records that must survive the move, found by public lookup:
   - `MX` to iCloud (`mx01/mx02.mail.icloud.com`), `TXT` SPF `include:icloud.com`, `TXT apple-domain=...`, DMARC at `_dmarc`, DKIM `CNAME sig1._domainkey` to `icloudmailadmin.com`;
   - the sign-up and password-reset sender: `send.auth.cliniverseai.com` (CNAME to `send.forge.rmta.net`, SPF TXT) and whatever else the SMTP provider issued. **A lookup cannot list a whole zone.** Export the full zone file from the current DNS host and diff it against Cloudflare's import before changing nameservers.
3. **Rollback target is Vercel, and Vercel is blocked (HTTP 402).** Until the Vercel account is paid, there is nothing to roll back to. The site is already down today, so the move cannot be worse than the status quo, but a failed cutover has no fallback unless Vercel is restored first. Do not delete the Vercel project.
4. **Not measurable here:** Worker startup time (limit 1 second) with an 8 MiB bundle, real CPU time per request, and cold-start behaviour. These need a real deploy.
5. **vinext is a reimplementation of the Next.js API, not Next itself.** It scored 98% in the compatibility check and passed every local check below, but parity with Next 16.5.2 is not guaranteed on every route. The Vercel build remains available.
6. **The React bump** (19.2.4 to 19.3.1) reaches the Vercel and Codemagic builds. `next build`, the type check and the full test suite pass. No device, simulator or real-browser regression pass has been run on it.
7. **Native proof still needs Codemagic** (see `docs/NARROW_RELEASE_NATIVE_PROOF.md`). Its origin check needs the Worker to report the same commit as the build.
8. **Not verified:** how `www` versus the apex is handled today. The apex has an `A` record at a Vercel address and `www` is a CNAME to Vercel DNS. Decide the apex-to-www redirect on Cloudflare.

## Cutover

Every step needs the owner. Nothing here has been run.

**Stage 0: before touching DNS**
1. Create the Cloudflare account, add a payment method, subscribe to Workers Paid, set a spending limit.
2. `npx cf auth login` (browser login). Do not paste tokens into chat or commit them.
3. Build from the exact commit that will ship, with the commit baked in:
   `RELEASE_COMMIT_SHA=$(git rev-parse HEAD) npm run build:vinext`
4. Preview locally: `npm run start:vinext -- --port 4180`, then
   `node scripts/cloudflare-local-proof.mjs http://localhost:4180 $(git rev-parse HEAD)` must print `ALL CHECKS PASSED`.
5. First deploy to a `workers.dev` address only (no custom domain): `npm run deploy:vinext`. Run the same checks against that address with a real browser: sign-up, sign-in, password recovery mail, Delete account (use the approved throwaway address), legal pages.

**Stage 1: move DNS hosting without changing any traffic**
6. Export the full current zone. Add `cliniverseai.com` to Cloudflare. Import records. Make every record **DNS only (grey cloud)** and identical to today (apex and `www` still pointing at Vercel).
7. Diff Cloudflare's list against the export. Confirm MX, SPF, DKIM, DMARC, `apple-domain`, `send.auth` records and any others are present.
8. At the registrar, change the nameservers to the two Cloudflare ones. Mail and the (blocked) site behave exactly as before. Wait at least 24 to 48 hours and confirm: a test mail to the support address arrives, a sign-up confirmation mail arrives from `no-reply@auth.cliniverseai.com`.

**Stage 2: point the web at the Worker**
9. In the Worker settings, attach the custom domains `www.cliniverseai.com` (and the apex, with a redirect rule to `www`). Replace the Vercel `A`/`CNAME` records for those names. TTL is short on Cloudflare-managed records.
10. Re-run the proof against `https://www.cliniverseai.com` (the proof script refuses non-local hosts on purpose; run `node scripts/verify-native-release-origin.mjs https://www.cliniverseai.com/api/release-contract <build commit>` and the manual browser checks instead).
11. Supabase: Site URL and redirect list already use `https://www.cliniverseai.com`. No change expected. Confirm after the cutover by requesting one recovery mail with the approved address.
12. Build the iOS app on Codemagic from the same commit (its origin check must pass).

## Rollback

- **Worker misbehaves, Vercel is paid and healthy:** in Cloudflare DNS set the apex and `www` records back to the Vercel values from the Stage 1 export. This takes effect within the record's TTL (minutes), because only two records change. Nameservers stay on Cloudflare.
- **Cloudflare account or DNS problem:** change the nameservers at the registrar back to `dns1/dns2.registrar-servers.com`. This is **slow** (nameserver changes can take 24 to 48 hours to propagate), which is why Stage 1 and Stage 2 are separate. Mail records were never altered in Stage 2.
- **Vercel is not paid:** there is no earlier healthy state to return to. In that case the fallback is to fix forward on Cloudflare, or pay Vercel first.
- **Code rollback:** `npm run deploy:vinext` from the previous commit, or revert the custom-domain binding. The Vercel build path (`next build`) is untouched by this branch.
- Never remove the Stage 1 zone export or the Vercel project until the Worker has served production traffic for a few days.

## Environment names

Names only. No values appear in this repository. The production Worker needs **no secrets** for the narrow release.

Set (non-secret, in `cloudflare.config.ts`):
- `RELEASE_ENVIRONMENT` = `production`
- `RELEASE_COMMIT_SHA` = the full commit SHA, supplied at build time from the shell

Optional secret (raises lookup rate limits for the reference routes): `NCBI_API_KEY`.

Provided by the platform or Vercel only. Leave **unset** on Cloudflare so preview-only surfaces stay closed: `VERCEL_ENV`, `VERCEL_GIT_COMMIT_SHA`, `VERCEL_GIT_COMMIT_REF`. `NODE_ENV` is set by the build.

Public configuration, not needed on Cloudflare because the public Supabase address and key are compiled into the app (`app/lib/supabaseConfig.ts`): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_ENGAGEMENT_PROVIDER`, `CLINIVERSE_SUPABASE_URL`.

Do NOT set (AI, cron, storage, service-role and preview/QA switches; the deferred routes that use them are blocked by `proxy.ts`, and setting them would only create risk):
- AI: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `XAI_API_KEY`, `GOOGLE_AI_API_KEY`, `OPENROUTER_API_KEY`, `RELEASE_ENABLE_ORACLE`, `RELEASE_ENABLE_KNOWLEDGE_MATCH`
- Cron and admin: `CRON_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`
- Storage and alerts: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `AWS_S3_BUCKET`, `TELEGRAM_BOT_TOKEN`
- QA switches: `CASE_ACCOUNT_PREVIEW_ENABLED`
