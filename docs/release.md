# Releasing to Google Play

A production release is the one build that is not made on this Mac (AGENTS §11;
owner, 2026-10-28: "Full EAS cloud", "only for prod release", "like we can tag then
trigger eas?"). A `v<version>` tag on main runs `.github/workflows/release.yml`.
The workflow checks the tag, runs the same checks as a pull request, and starts
an EAS build with `eas.json`'s `production` profile: an Android app bundle for
seaznsports.com, signed with the upload key EAS holds. EAS submits it to Play's
**internal testing** track when it is built, released to its testers
(`releaseStatus: completed`, which is also eas-cli's default). The track and
the status are the controller's choices, not the owner's: nothing reaches the
public until a person promotes it in Play Console.

Development and test builds stay local: Gradle and `adb`, as AGENTS §11 says.

**iPhone test builds** (2026-12-27; the owner agreed to the Simulator build that day: "yes, run the
simulator build now"). This Mac has no Xcode, so they are made on EAS, by hand, and never submitted.
Both talk to staging, build the dev twin and show the paste box on Home:

- `pnpm exec eas build -p ios --profile ios-sim`: for a Simulator, and needs no Apple account.
- `pnpm exec eas build -p ios --profile ios-test`: signed for a real iPhone, and needs the owner's
  Apple Developer team.

## Once

Steps marked _owner_ need the owner's accounts.

1. **Expo token** (_owner_). The EAS project is `@onryde/capture`, in the
   `onryde` organisation (owner, 2026-10-28: "we want to use onryde"; moved
   from `@ashokhein/capture`, same project ID). expo.dev → `onryde` →
   Organization settings → Access tokens: make a robot user with the
   Developer role and a token for it. Add the token to GitHub as the
   repository secret `EXPO_TOKEN` (`gh secret set EXPO_TOKEN --repo
seazn-club/seazn.club.capture`).
2. **Upload key** (_owner_). Done: the upload key is EAS's default Android
   build credentials, `ycrj1dLXkY` (owner, 2026-10-28: "first one"), made by
   the September development builds. It is the only keystore on EAS: a
   second one, made the same day, was deleted. Its fingerprint, which
   Play Console shows under App integrity after the first upload:

   ```
   SHA-256  B1:1E:80:4C:33:57:5D:5C:29:9A:30:99:A2:8B:06:E3:91:90:EF:AC:22:87:52:AA:E3:42:96:28:D1:EA:3B:39
   SHA-1    1A:03:29:A8:B6:08:D1:00:17:4E:FD:F5:7A:91:A6:B7:9D:8F:16:01
   ```

   `pnpm exec eas credentials -p android` (in a terminal of its own: it asks
   questions) → `production` → Download existing keystore keeps a backup,
   outside the repo with its passwords. Google holds the app signing key (Play
   App Signing), so a lost upload key can be reset through Play support.

3. **Play Console** (_owner_). A developer account; an organisation account if
   Seazn can have one, since a personal account opened after November 2023
   must run a closed test with 12 testers for 14 days before it can publish to
   production. Create the app as `com.seazn.capture`; Play fixes the package
   name at the first upload, and it can never change.
4. **Store listing and policy forms** (_owner_):
   - app icon 512 × 512 (`assets/store/play-icon-512.png`, drawn with the
     app's own icons by `node scripts/app-icons.mjs`), a feature graphic
     1024 × 500, and 2–8 phone screenshots of the app only;
   - a privacy policy URL;
   - Data safety: camera and microphone, which stream to the organiser's
     broadcast, and the session record, sent to Seazn only on the operator's
     tap; no accounts;
   - the foreground service declaration for the `camera` and `microphone`
     types, with a short video of a broadcast running with the phone locked;
   - the content rating questionnaire, the target audience, and no ads.
5. **Play service account** (_owner_). Create a Google Cloud service account
   with a JSON key and invite it in Play Console (Users and permissions) with
   release rights for this app (<https://expo.fyi/creating-google-service-account>).
   Upload the key with `pnpm exec eas credentials -p android` → Google Service
   Account. EAS Submit then uses it; the key never enters the repo.
   Done in part (2026-10-30): the account is
   `playstore-upload@seazn-club.iam.gserviceaccount.com` (Google Cloud project
   `seazn-club`), and its key is on EAS at the `onryde` account level. Still
   owed: assign it to the app (expo.dev → capture → Credentials → Android →
   `com.seazn.capture` → Service credentials), and invite the address in Play
   Console with release rights to testing tracks. Without the assignment
   `--auto-submit` stops with "Google Service Account Keys cannot be set up in
   --non-interactive mode" after EAS has queued the build: the Action reads
   red, and the build goes on.
6. **Release environment** (_owner_, optional). The workflow's job runs in the
   GitHub environment `release`, which GitHub makes on its first run. Moving
   `EXPO_TOKEN` into that environment, with a rule that only `v*` tags may
   deploy, keeps the token from any other workflow.
7. **First release.** EAS's documentation says its first submission to an app
   that exists in Play Console makes the first internal release. If Play
   refuses it while the app is still a draft ("Only releases with status draft
   may be created on draft app"), download the app bundle from the build's
   page on expo.dev and upload it once by hand in Play Console → Testing →
   Internal testing. Later tags submit by themselves.
   Under way (2026-10-30): `v1.0.0` on `ed73461` ran the release workflow
   (run 41089365907), which queued EAS build `39c9d2f7` (1.0.0, build number
   689, keystore `ycrj1dLXkY`) and then stopped at the submit, as step 5
   explains. Its app bundle is uploaded by hand, as above.
8. **Engine token** (_owner_, before the next release; plan S2-1 Task 1).
   Create the EAS secret `NODE_AUTH_TOKEN`, a token that can read
   `@seazn-club/seazn-engine` on GitHub Packages. The pre-install hook does the
   rest, and stops the build, saying why, if the secret is missing. Verified:
   an OAuth token from `gh` with `write:packages` (which includes reading)
   installs it. Assumed from GitHub's docs, not tried: a classic personal
   access token with `read:packages`, from an account that can read the
   `seazn-club` package. A fine-grained token is not expected to work: GitHub's
   docs list the npm registry among those that take classic tokens only.

## Each release

1. **Version.** In a pull request, raise `version` in `app.json` (it is
   `1.0.0` until the first release). Each tag can be pushed once, so each
   release has its own version. The build number is the commit count, so it
   always goes up.
2. **Production serves Remote Scoring's routes** (design §7.1 and §13: "Production
   must serve it before the app's production build scores"; "The endpoint's
   production deploy goes with the 1.0.x release notes"). Before tagging,
   confirm the web's production deploy answers the routes the app calls:
   `GET /api/v1/device-link` (the bootstrap, new for this app) and
   `GET /api/v1/public/fixtures/{id}/realtime-token` (new), with the fixture's
   `events` and `rules` calls that go with them (design §7.2). With a real
   production scoring link in hand, check the two new routes. Read the token
   without echoing it, so it stays out of the shell's history, and never paste
   it into a chat or an issue:

   ```sh
   read -rs TOKEN   # paste the scoring link's token, then Enter
   curl -s -o /dev/null -w 'device-link %{http_code}\n' \
     -H "Authorization: Bearer $TOKEN" \
     https://seaznsports.com/api/v1/device-link
   curl -s -o /dev/null -w 'realtime-token %{http_code}\n' \
     -H "Authorization: Bearer $TOKEN" \
     "https://seaznsports.com/api/v1/public/fixtures/<fixture id>/realtime-token"
   unset TOKEN
   ```

   Neither may answer 404, which is a route production does not have. Without
   `device-link` a production build reports every real scoring link as invalid
   or offline, and no Remote Scoring match can open; without `realtime-token`
   matches still open and score, but lose the Realtime nudge and fall back to
   polling. If production lacks either, hold the tag until the web's deploy
   has them.

3. **Tag main** once the pull request has merged:

   ```sh
   git checkout main && git pull --ff-only
   git tag v1.0.0
   git push origin v1.0.0
   ```

   The workflow refuses a tag that does not match `app.json`'s version or is
   not on main.

4. **Watch it.** The GitHub Action ends once EAS has the build (`--no-wait`).
   The Action's log line "Build number" names the count. The build and the
   submission run on expo.dev (`@onryde/capture`, under Builds and
   Submissions).
5. **Test from Play.** Install it on a phone through the internal testing link.
   It talks to seaznsports.com, so pair it with a production stream code, go live
   once, and tap Send record to Seazn once, which has only been run against
   staging. Open one production scoring link too (Remote scoring on Home) and
   score a rally: Remote Scoring has only been run against staging as well.
   Check the build number where the installed package reports it:
   the version code in Play Console's App bundle explorer, or the record's
   `appVersion`, which reads `1.0.0-<count>`. Home's footer reads the app's
   embedded config, so it would show the count even if the package did not.
6. **Promote** in Play Console: to closed testing, or to production with a
   staged rollout. Shipping to production is a product decision: today the
   app is Live Stream and Remote Scoring for badminton (AGENTS §1; table
   tennis is plan S2-2, and the Dashboard mode is S4).

## R8: the release build is minified

Play Console flagged build 1314 (DEX optimisation low, 1% obfuscation, no R8,
56.5 MB of DEX), and the owner asked for R8 in a pull request of its own
(2026-11-24: "Ok separate pr after 68"). `app.json`'s `expo-build-properties`
sets `enableMinifyInReleaseBuilds` and `enableShrinkResourcesInReleaseBuilds`,
so every release build, the EAS `production` bundle and a local
`assembleRelease` alike, runs R8 and drops unused resources. Debug builds do
not. Measured on 2026-11-24 (arm64 release APK, dev twin): 95.7 MB with
56.6 MB of DEX before, 60.8 MB with 21.9 MB of DEX after. R8 shrinks, renames and
optimises: the generated `android/app/build.gradle` names
`proguard-android-optimize.txt` and the app adds no `-dontoptimize`. From
2026-11-24 to 2026-12-15 `app.json` added it, to keep the build as reviewed
when R8 was turned on. Play Console then scored 1.0.16 at 0% DEX optimisation
(under 25% may affect the listing; fix by February 2027), so the line was
removed. The optimiser can break reflection and JNI with no build error, so a
release build with it is checked on a phone. A prebuild over an old `android/`
folder can leave the line in `android/app/proguard-rules.pro`; prebuild with
`--clean`. R8 8.12.14 (AGP
8.12, Expo 57) warned "An error occurred when parsing kotlin metadata" for
classes compiled by Kotlin 2.3 and 2.4 (ours, StreamPack's); the R8 in AGP
9.2.1 (Expo 58) prints none. Only `kotlin-reflect` reads that metadata: in
this app, Expo's records, which Expo's own rules keep whole. The phone check
after this change is what settles it.

**Expo SDK 58** (2026-11-24; owner: "Expo upgrade in Phase 5 after R8, same
PR", after Play Console flagged deprecated edge-to-edge calls on 1.0.15).
React Native 0.88.1, AGP 9.2.1, Gradle 9.4.1, compile SDK 37, target SDK 36,
Kotlin 2.3.0 (app.json's `kotlinVersion`, which Expo 58's root
`build.gradle` reads itself). The arm64 release APK went from 60.8 MB
(21.9 MB of DEX) to 54.2 MB (14.9 MB of DEX): Expo Router 58 no longer pulls
`@expo/ui` and `expo-symbols` in, and `@expo/ui` was 424 of the app's classes
with Jetpack Compose behind them. What Play Console flagged, read from the
release DEX: React Native's `StatusBarModule` no longer touches the status
bar's colour (0.87 removed `backgroundColor` and `translucent`), and
Material's `EdgeToEdgeUtils` calls are gone. Still in the DEX: React Native's
`WindowUtilKt.enableEdgeToEdge` (`setStatusBarColor`, `setNavigationBarColor`
and `layoutInDisplayCutoutMode`), its `statusBarHide`/`statusBarShow` on the
non-edge-to-edge path (the cutout mode), Material's `BottomSheetDialog`
(`setStatusBarColor`, `getNavigationBarColor`) and AndroidX's splash screen
(`SplashScreen$Impl31`). Those are the libraries' own code: a later React
Native, Material or AndroidX release has to drop them.

**AGP 9's strict keep rules.** AGP 9.2.1 turns
`android.r8.strictFullModeForKeepRules` on by default (AGP 8.12.0's
`BooleanOption` defaults it to false, 9.2.1's to true, until AGP 10): a
`-keep class X` with no member list then keeps X's name but no longer its
no-arg constructor. The first SDK 58 release (build 1365) lost ML Kit's
`CommonComponentRegistrar` and `VisionCommonRegistrar` constructors that way
(firebase-components keeps the registrars with no member list), and the code
scanner's start logged `InvalidRegistrarException` on the phone. The capture
engine's config plugin sets the property to false, so every library's rules
mean what they meant in the build tested under AGP 8, and two explicit rules
name the constructors that matter whatever it says: the code scanner's
`consumer-rules.pro` keeps every `ComponentRegistrar`'s `<init>()`, and the
capture engine's keeps Ktor's `HttpClientEngineContainer`, which
`ServiceLoader` builds. A sweep of the release DEX against the merged
manifest's activities, services, providers, receivers, AndroidX Startup
initializers and firebase registrars, and every `META-INF/services` entry,
found no other class missing its no-arg constructor.

**Keep rules.** Each library ships its own (Expo modules, React Native,
srtdroid's core, OkHttp, coroutines). What the capture engine reads by name
is kept by its own `modules/capture-engine/android/consumer-rules.pro`, which
the app's R8 reads, each rule with a comment naming its reader, and
`GlueRulesTest` pins every rule to the name its reader uses:

- StreamPack's `audioRecord` field (`AudioSessionIds`, the mic watch) and
  srtdroid's `CoroutineSrtSocket.socket` (`SeaznSrtSink`, N49), read by
  reflection; srtdroid's own rules keep `SrtSocket.srtsocket`.
- The JNI shim's `SrtNetworkBinder.nativeBind`, found by its C name.
- StreamPack's camera source package (`CameraFailures`: a camera failure
  rebuilds the camera) and `io.ktor.network` (`TlsCloserGuard`, F-P5-12: an
  unswallowed TLS closer throw kills the process), read from class names and
  stack frames.
- Names in the session record: every `Throwable`'s class, so `error` and
  `rootError` read as before R8, and the engine's own classes for `answer`
  and `word`. `capture-start-failed {site}` is a throw's first frame outside
  the runtimes, skipping Kotlin's by its `kotlin.` prefix, so Kotlin keeps its
  names, and so do the engine, StreamPack, srtdroid, `kotlinx.coroutines` and
  `io.ktor.network`, members included.

A new reflective or name-based read in the engine needs its rule in the same
change. The engine must be checked on a phone after any rule change: a
missing rule is a crash or a silent watch failure, not a build error.

**Mapping.** AGP writes R8's mapping into the app bundle
(`BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map`), and Play
reads it from there to deobfuscate crash and ANR stack traces in Android
vitals, so the release workflow uploads nothing more. A local `assembleRelease`
leaves it at `android/app/build/outputs/mapping/release/mapping.txt`. A
record's `site` reads as before only when its frame is in a package kept above;
a frame in any other library (OkHttp, the rest of Ktor, AndroidX) is renamed,
and is read back with that build's mapping: the app bundle on the EAS
build's page on expo.dev holds it in `BUNDLE-METADATA`.

CI's Android compile (`.github/workflows/android-compile.yml`) runs
`assembleRelease`, so every pull request runs R8 as well.

## Why the build number is pinned

EAS uploads a shallow clone of the repo (depth 1), so `git rev-list --count`
on its worker is 1. The workflow counts on its full checkout and writes the
count to `build-number.txt`, untracked, which EAS uploads with the project.
`app.config.ts` reads that file before git, and refuses an EAS build without
it (`test/appConfig.test.ts`). Never commit the file and never add it to
`.gitignore`: EAS leaves a gitignored file out of its upload.
