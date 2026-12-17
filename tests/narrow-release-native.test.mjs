// Narrow release, native side: the iOS binary must contain no purchase bridge and no product ID,
// and the IPA verifier must fail closed if either appears. The verifier is executed against a synthetic IPA.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = p => readFileSync(join(ROOT, p), 'utf8')

test('workflows do not install, register or require the StoreKit bridge', () => {
  const wf = read('codemagic.yaml')
  assert.doesNotMatch(wf, /ruby scripts\/install-ios-storekit-plugin\.rb/)
  assert.doesNotMatch(wf, /registerPluginInstance\(CliniverseStoreKitPlugin\(\)\)/)
  assert.doesNotMatch(wf, /com\.cliniverse\.ai\.pro\./)
  // fail-closed guard in both workflows: the generated project must not contain the bridge
  assert.equal((wf.match(/Assert no purchase bridge/g) || []).length, 2)
  assert.equal((wf.match(/if grep -rq 'CliniverseStoreKit' ios\/App\/App; then/g) || []).length, 2)
  assert.equal(wf.split("if grep -rq 'com\\.cliniverse\\.ai\\.pro' ios/App/App; then").length - 1, 2)
  assert.doesNotMatch(wf, /^\s*! grep/m, 'a bare "! grep" does not fail a set -e step')
})

test('the native AppDelegate no longer registers the purchase bridge', () => {
  const delegate = read('native/ios/AppDelegate.swift')
  assert.doesNotMatch(delegate, /CliniverseStoreKit/)
  assert.match(delegate, /CliniverseBridgeViewController/, 'launch guard must remain')
})

test('the bridge source stays in the repo for a future PRO release but nothing references it', () => {
  assert.ok(existsSync(join(ROOT, 'native/ios/CliniverseStoreKitPlugin.swift')))
  assert.ok(existsSync(join(ROOT, 'scripts/install-ios-storekit-plugin.rb')))
  for (const f of ['codemagic.yaml', 'native/ios/AppDelegate.swift', 'scripts/configure-ios-launch-guard.mjs', 'scripts/verify-ios-ipa.sh']) {
    const src = read(f)
    // the verifier is allowed to NAME the strings it forbids; the others must not mention the plugin at all
    if (f !== 'scripts/verify-ios-ipa.sh' && f !== 'codemagic.yaml') assert.doesNotMatch(src, /install-ios-storekit-plugin|registerPluginInstance\(CliniverseStoreKit/)
  }
})

test('privacy manifest declares no purchase history in a release with no purchases', () => {
  const manifest = read('native/privacy/PrivacyInfo.xcprivacy')
  assert.doesNotMatch(manifest, /PurchaseHistory/)
  for (const t of ['EmailAddress', 'Name', 'UserID', 'OtherDiagnosticData']) assert.match(manifest, new RegExp(`NSPrivacyCollectedDataType${t}`))
  assert.match(manifest, /<key>NSPrivacyTracking<\/key>\s*<false\/>/)
})

// ── run the real verifier against a synthetic IPA ─────────────────────────────────────────────
const haveTools = process.platform === 'darwin' && existsSync('/usr/libexec/PlistBuddy')

function makeIpa(extraBinary = '') {
  const dir = mkdtempSync(join(tmpdir(), 'ipa-'))
  const app = join(dir, 'build', 'Payload', 'App.app')
  mkdirSync(join(app, 'public'), { recursive: true })
  writeFileSync(join(app, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.cliniverse.ai</string>
<key>CFBundleShortVersionString</key><string>1.1</string>
<key>CFBundleVersion</key><string>70</string>
<key>ITSAppUsesNonExemptEncryption</key><false/>
<key>CFBundleDisplayName</key><string>Cliniverse AI</string>
<key>CliniverseLaunchGuardVersion</key><string>1</string>
<key>CliniverseIconSourceSHA256</key><string>80f5ca80668ce7d95b5853cffee1a6c32e31d28974a1e4cff115498b5ea7bf09</string>
<key>MinimumOSVersion</key><string>15.0</string>
</dict></plist>`)
  writeFileSync(join(app, 'Assets.car'), 'car')
  writeFileSync(join(app, 'public', 'native-offline.html'), '<html></html>')
  copyFileSync(join(ROOT, 'native/privacy/PrivacyInfo.xcprivacy'), join(app, 'PrivacyInfo.xcprivacy'))
  writeFileSync(join(app, 'App'), 'binary CliniverseBridgeViewController ' + extraBinary)
  const ipa = join(dir, 'App.ipa')
  execFileSync('zip', ['-qr', ipa, 'Payload'], { cwd: join(dir, 'build') })
  return ipa
}
const verify = ipa => spawnSync('bash', [join(ROOT, 'scripts/verify-ios-ipa.sh'), ipa], { encoding: 'utf8' })

test('verifier PASSES a clean narrow-release IPA', { skip: !haveTools }, () => {
  const r = verify(makeIpa())
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /PASS: IPA identity and packaging checks/)
})

test('verifier HOLDS if the compiled StoreKit bridge is present', { skip: !haveTools }, () => {
  const r = verify(makeIpa('CliniverseStoreKitPlugin'))
  assert.equal(r.status, 2)
  assert.match(r.stdout, /HOLD: .*purchase bridge/i)
})

test('verifier HOLDS if a PRO product ID is present', { skip: !haveTools }, () => {
  const r = verify(makeIpa('com.cliniverse.ai.pro.monthly'))
  assert.equal(r.status, 2)
  assert.match(r.stdout, /HOLD: .*product ID/i)
})

test('verifier HOLDS if the manifest still declares purchase history', { skip: !haveTools }, () => {
  const ipa = makeIpa()
  // rebuild with a manifest that carries PurchaseHistory
  const dir = mkdtempSync(join(tmpdir(), 'ipa2-'))
  execFileSync('unzip', ['-q', ipa, '-d', dir])
  const mf = join(dir, 'Payload', 'App.app', 'PrivacyInfo.xcprivacy')
  writeFileSync(mf, readFileSync(mf, 'utf8').replace('NSPrivacyCollectedDataTypeUserID', 'NSPrivacyCollectedDataTypePurchaseHistory'))
  const out = join(dir, 'drift.ipa')
  execFileSync('zip', ['-qr', out, 'Payload'], { cwd: dir })
  const r = verify(out)
  assert.equal(r.status, 2)
  assert.match(r.stdout, /privacy data types do not match/)
})
