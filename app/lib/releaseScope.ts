// Narrow release scope: learning + simulation + sign-in only.
// Owner decision (2026-12-17): no AI, no patient companion, no PRO, no in-app purchases.
// This is a compile-time constant on purpose. It must not read an environment variable, so a
// deploy-time setting cannot silently reopen a purchase surface. Reopening PRO is a code change
// with its own review (StoreKit sandbox evidence, App Store Server Notifications, retention policy).
export const RELEASE_SCOPE = {
  proPurchases: false,
} as const
