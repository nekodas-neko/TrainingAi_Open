import { NextResponse } from "next/server"
import { withNoStore } from "@/lib/api/no-store"
import { CHANGELOG } from "@trainingai/shared/changelog"
import { fetchNativeReleaseBuild, lookupLatestApkRelease } from "@/lib/github-release"
import { readBuildSha } from "@/lib/build-sha"
import { MIN_SUPPORTED_NATIVE_BUILD } from "@trainingai/shared/native-min-build"

// GET — public, cacheable version endpoint.
//
// `version` is the app's current release, shown in More and used by the changelog.
// `nativeVersion` is the version of the newest published **APK**, which is a different thing and
// the one the update card must compare against: the APK loads the UI from Railway, so nearly every
// release reaches the device with no reinstall. Comparing against `version` told the owner to
// reinstall for changes they already had, every release, which is a banner you learn to ignore.
//
// null means "could not check" — never "up to date". The card keeps quiet on null rather than
// asserting either way.
async function handleGet() {
  const version = CHANGELOG[0]?.version ?? "unknown"
  const [{ release, status }, releaseBuild] = await Promise.all([
    lookupLatestApkRelease(),
    fetchNativeReleaseBuild(),
  ])
  return NextResponse.json(
    {
      version,
      nativeVersion: release?.version ?? null,
      // Why there is no native version, when there isn't one. A bare null was undiagnosable in
      // production. Not auth-gated: the response is `Cache-Control: public`, and varying its body
      // by session is a cache-poisoning footgun for the sake of hiding whether an optional
      // integration is configured — which is not a secret.
      nativeVersionStatus: status,
      nativeBuildSha: release?.sha ?? null,
      nativeBuiltAt: release?.publishedAt ?? null,
      // OR-168. The commit this WEB deploy was built from — the only field here that identifies a
      // deploy. `version` moves only when a PR bumps the changelog, which most merges do not, and
      // `nativeBuildSha` above is the APK's sha, a different artefact entirely. Railway sets this
      // at runtime for a GitHub-sourced deploy; a release pushed with `railway up` carries it in a
      // file instead (`lib/build-sha.ts`). `app/sw.js/route.ts` keys the service-worker cache on it.
      //
      // Read it with a cache-busting param: this response is `public, max-age=300` (deliberately,
      // and the one written exemption in `check-api-no-store.js`), so an unbusted poll can answer
      // from five minutes ago and report a deploy that has not happened.
      webBuildSha: readBuildSha(),
      // #3723. The newest native app (`mobile/`) release build on `native-release-latest`, for the
      // native About screen's "A newer build is available" notice. Additive: an older client
      // ignores it. null before the first publish (none happens until after the switch-over) or
      // when GitHub could not be read; the app shows nothing then.
      nativeReleaseBuild: releaseBuild
        ? { versionName: releaseBuild.versionName, versionCode: releaseBuild.versionCode, pageUrl: releaseBuild.pageUrl }
        : null,
      // #3724. The oldest native build the server still supports (a versionCode), or null for no
      // minimum. A code constant raised by a PR, never an env var. Additive: an older client
      // ignores it, and the native app reads a missing field as no minimum.
      minSupportedNativeBuild: MIN_SUPPORTED_NATIVE_BUILD,
    },
    { headers: { "Cache-Control": "public, max-age=300" } },
  )
}

export const GET = withNoStore(handleGet)
