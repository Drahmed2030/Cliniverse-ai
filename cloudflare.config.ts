import { bindings, defineConfig, defineWorker } from "cf/config";

// Non-secret release identity. The commit is baked in at BUILD time: build with
// RELEASE_COMMIT_SHA=$(git rev-parse HEAD) so /api/release-contract reports the deployed commit.
// An unset or malformed value yields commit: null, which the native release-origin check rejects (fail closed).
// No secrets belong in this file. See docs/CLOUDFLARE_CUTOVER.md for the full list of environment names.

export default defineConfig({
  worker: defineWorker({
    name: "cliniverse-ai",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-17",
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      RELEASE_ENVIRONMENT: bindings.text("production"),
      RELEASE_COMMIT_SHA: bindings.text(process.env.RELEASE_COMMIT_SHA ?? ""),
    },
  }),
});
