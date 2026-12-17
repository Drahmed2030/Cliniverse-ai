// Legal and support pages must describe the narrow release only:
// learning and simulation, sign-in and sign-up, no purchases, no AI, in-app account deletion.
// Retention periods are an owner decision and must not be invented here.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
// visible text only: drop the metadata block, tags, and collapse whitespace
function visibleText(path) {
  return read(path)
    .replace(/export const metadata = \{[\s\S]*?\n\}\n/, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&apos;|&rsquo;/g, "'")
    .replace(/\s+/g, ' ')
}

const PAGES = { privacy: 'app/privacy/page.tsx', terms: 'app/terms/page.tsx', support: 'app/support/page.tsx' }

const REQUIRED = {
  privacy: [
    /clinical learning and simulation/i,
    /sign-in email/i,
    /create an account/i,
    /Me tab[\s\S]{0,80}Delete account/i,
    /does not offer purchases/i,
    /does not include AI features/i,
    /not intended for entering or storing identifiable patient/i,
    /support@cliniverseai\.com|Support page/i,
  ],
  terms: [
    /learning and simulation/i,
    /create an account|sign in/i,
    /Delete account/i,
    /does not offer purchases/i,
    /not a substitute for independent professional judgment/i,
    /do not represent licensure/i,
  ],
  support: [/support@cliniverseai\.com/, /Delete account/i],
}

// Sentences that deliberately name the removed features in the negative. They are removed before the ban scan.
const NEGATIVE_STATEMENTS = [
  /does not include AI features[^.]*\./gi,
  /does not offer purchases[^.]*\./gi,
]

const BANNED = [
  /\bPRO\b/,
  /StoreKit/i,
  /subscription/i,
  /in-app purchase/i,
  /App Store/i,
  /Apple processes/i,
  /renew/i,
  /paywall|free trial/i,
  /\bAI-enabled\b|\bAI features\b|\bAI service\b|generated content|Oracle|chatbot|machine learning/i,
  /payment-card|payment card/i,
  /Lemon Squeezy/i,
]

for (const [name, path] of Object.entries(PAGES)) {
  test(`${name}: states the narrow release and nothing else`, () => {
    const text = visibleText(path)
    for (const re of REQUIRED[name]) assert.match(text, re, `${name} must match ${re}`)
  })

  test(`${name}: no PRO, purchase, subscription or AI claims remain`, () => {
    let text = visibleText(path).replace(/Cliniverse AI/g, 'Cliniverse')
    for (const re of NEGATIVE_STATEMENTS) text = text.replace(re, ' ')
    for (const re of BANNED) assert.doesNotMatch(text, re, `${name} still contains ${re}`)
  })
}

test('privacy and terms carry the new revision date and no invented retention period', () => {
  for (const key of ['privacy', 'terms']) {
    const text = visibleText(PAGES[key])
    assert.match(text, /Last updated: December 17, 2026/)
    assert.doesNotMatch(text, /\b\d+\s*(days?|months?|years?)\b/i, `${key} must not state a retention period`)
  }
})

test('the deletion wording matches what the app does', () => {
  const action = read('app/components/auth/DeleteAccountAction.tsx')
  assert.match(action, /Delete account/)
  assert.match(action, /Type DELETE to confirm/)
  assert.match(read('app/components/release/MeHub.tsx'), /DeleteAccountAction/)
})
