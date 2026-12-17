# Narrow release: what the real Codemagic build must prove

Scope: learning and simulation, in-app sign-up/sign-in, no AI, no PRO, no purchases.
Written 2026-12-17. The repo-side changes are tested locally; none of the items below can be proven without a real Codemagic (macOS, Xcode 26.6) build and a signed IPA.

## What changed natively
- `native/ios/AppDelegate.swift` no longer registers `CliniverseStoreKitPlugin`.
- `codemagic.yaml` (both workflows) no longer runs `scripts/install-ios-storekit-plugin.rb`; a step "Assert no purchase bridge" fails the build if the generated project mentions `CliniverseStoreKit` or `com.cliniverse.ai.pro`.
- `scripts/verify-ios-ipa.sh` now HOLDs (exit 2) if the signed app contains the bridge or a PRO product ID, and no longer requires either. Its privacy check now expects four collected data types (no `PurchaseHistory`).
- `native/privacy/PrivacyInfo.xcprivacy` no longer declares purchase history.
- Kept for a future PRO release, unreferenced: `native/ios/CliniverseStoreKitPlugin.swift`, `scripts/install-ios-storekit-plugin.rb`.

## What the build must prove (cannot be shown locally)
1. `npm ci`, `npm run build`, and the "Verify canonical RC web origin" step pass. This needs the live site up and reporting the same commit as `CM_COMMIT` at `/api/release-contract`.
2. `cap add ios` plus the launch guard produce an `AppDelegate.swift` that compiles WITHOUT the StoreKit plugin (no unresolved symbol).
3. The "Assert no purchase bridge" step passes in both workflows.
4. The App target compiles and links; no StoreKit-related link or capability error; no In-App Purchase capability is added to the entitlements or provisioning profile.
5. `verify-ios-ipa.sh` prints the PASS lines on the real signed IPA, including the four-type privacy manifest check.
6. The signed IPA run on a real device or simulator: launches, shows the welcome screen, sign-up and sign-in work, the Delete account flow works, and Explore/Learn show no PRO or purchase UI.
7. App Store Connect: App Privacy answers match the manifest (no purchase history), and the app record has no in-app purchase products attached.

## Not covered by repo changes
- App Store Connect state, screenshots and metadata, and the App Privacy questionnaire.
- The screenshot-evidence workflow's Swift UI test still waits on the Me subtitle "Account, plan and preferences."
