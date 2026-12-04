# Harmony release process

The public port repository is https://github.com/houzijun3/orahako-hmos.
Web and Harmony versions are independent. The Harmony version and monotonically
increasing versionCode are in app/AppScope/app.json5; provenance.json records the
matching port version. Never publish local certificates, device profiles, signed
debug HAPs, account information, or test screenshots.

1. Run the required quality checks and harmony/build.ps1 using HarmonyOS SDK 26.
2. Check the About and acknowledgments screens on mobile/desktop in both themes.
   Test the native file transfer with harmony/tests/native-host.test.mjs and a device
   when one is available. Update VERIFICATION.md with the actual scope.
3. Commit and push the verified source; wait for CI. Build output must correspond to
   this source. Run node harmony/prepare-release.mjs from a clean working tree.
4. Create and push hmos-v<versionName>. The existing source workflow can publish
   the exact source archive first. Wait for it to finish if triggered; otherwise
   create a draft prerelease manually using the prepared release files.
5. Upload the prepared unsigned HAP, harmony-update.json, source ZIP,
   SOURCE_COMMIT.txt and SHA256SUMS from harmony/artifacts/release-<tag>, replacing
   any initial source/checksums with the locally checked exact-source set.
6. Set user-facing release notes, explicitly explain that the HAP is unsigned and
   requires the recipient's own signing. Publish the draft as a prerelease only
   after all assets have been checked. Verify unauthenticated asset downloads and hashes.
7. Run node harmony/publish-update-feed.mjs <tag> to atomically update the public
   harmony-updates branch after all public assets are verified. This is an explicit
   release step; the original source workflow does not update the feed.

## In-app updates

Only pressing Check for Updates reads the public harmony-updates/latest.json feed
from raw.githubusercontent.com. It avoids the anonymous GitHub API quota shared by
network exits. The feed publisher requires a public Release with complete assets;
published prereleases are included.
The app compares the real installed bundle versionCode, never the Web version.
If a newer release exists, it downloads its unsigned HAP to private cache through
Harmony request.agent, validates length and streamed SHA-256, then offers Save HAP.
The system document picker controls the destination. No install action is called.
The user signs and installs the saved HAP separately.

Leaving the About page does not cancel a download. Cancel, document reload and
plugin disposal stop it and discard the private copy. No background resumption is
promised; interrupted transfers are retried by pressing Check again.

## Offline license catalog

scripts/generate-oss-notices.mjs runs from next.config.mjs and reads the installed
production dependency closure using pnpm licenses list --prod. It includes direct
and transitive dependency versions, shipped LICENSE/COPYING/NOTICE files and project
links, plus the upstream GPL text and port notice. Platform-specific optional
packages reflect the build host. Missing npm license texts have reviewed local
supplements under harmony/legal, with upstream provenance in supplements.json;
Next.js subpackages use the same version's root license. New missing licenses fail
the build. The generated JSON is packaged offline, not committed as a build output.
