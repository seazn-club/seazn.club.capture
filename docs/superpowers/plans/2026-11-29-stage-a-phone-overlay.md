# Stage A (phone): the phone draws the web score page into its video — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** when the server says `scoreSource: "phone"`, the Android app hosts the match's web score page on a private
virtual display and composites it into both its preview and its encoded video; with `"server"` it shows it on the
preview only; otherwise nothing.

**Architecture:** every decision is a pure reducer in the engine core (`OverlayPolicy`), tested on the JVM in CI. The
Android side is thin glue: a pairing-owned `ScoreOverlayHost` (VirtualDisplay + Presentation + WebView, from the
spike) and the app's copy of StreamPack's surface processor, which reads the policy's two flags (preview, encoder) per
frame. JS learns only an `overlay` word in the snapshot and shows a status line.

**Tech Stack:** Kotlin (core JVM module + Expo module), StreamPack 3.2.1 (strict), Android WebView, TypeScript/React
Native for the status line, vitest, Gradle core tests.

**Spec:** `docs/superpowers/specs/2026-11-29-stage-a-phone-overlay-design.md` (approved 2026-11-29). Read it first;
§6.2, §7 and §8 bind this plan. The web half is a separate plan, written in the web repo.

**Depends on (web, lands first, spec §9 step 1):** `scoreSource` and `overlayUrl` in `capture-descriptor.v1` and the
waiting answers of `capture-beat.v1`; the phone's own overlay key in `overlayUrl`; the page's `host=phone` mode with the
health channel below. Task 1 cannot start until those contracts are on web main.

## Global Constraints

- Build on `main` in a new worktree and branch `feat/stage-a-phone-overlay`. The spike (`spike/phone-overlay`) is
  reference only: nothing is cherry-picked; code taken from it is rebuilt to AGENTS.md's rules and reviewed.
- StreamPack stays `strictly '3.2.1'`. Copied StreamPack files keep their Apache 2.0 header plus one line saying what
  changed.
- 720p30, 3000k ceiling; the degradation ladder (AGENTS §8) is unchanged and never sheds the score.
- The phone never draws a score of its own (no React Native, no native scoreboard). It only hosts the web page.
- `overlayUrl` carries a credential from now on: never in a record line, log line, error, snapshot or exception
  message. It moves from `PUBLIC_URL_KEYS` to `NEVER` in `SessionRecord.kt`, `src/services/scrub.ts` and
  `modules/capture-engine/src/scrub/allow-list.json`.
- The page loads only from `Hosts.onSeazn(url, env)` (the build's Seazn host, https). No navigation away, no dialogs,
  no file or content access, no JavaScript bridge object. The one channel from page to app is the title (below).
- Stale rule: the page reporting stale for **60 s** continuously removes the score from both outputs until fresh.
- Health channel (controller's call, spec §11 leaves it to the builder; the web plan must match it exactly): the page
  sets `document.title` to `seazn-overlay:ready`, `seazn-overlay:alive:<n>` (n increments, at least every 10 s),
  `seazn-overlay:stale` or `seazn-overlay:fresh`. Anything else is ignored. No alive for **30 s** counts as stale.
- Reload backoff after a page failure (controller's call): 2, 4, 8, 16, then 30 s for every later attempt; a ready page
  resets it.
- Copy: en/es/fr/nl, house voice, no review flag. Status lines are urgent tier (`LINE_TIER`).
- Contracts change only through `pnpm contracts:vendor` and the pin test.
- Local checks: scoped tsc + changed tests (`pnpm vitest related <files> --run`); core with
  `cd modules/capture-engine/android/core && ./gradlew test`; lint/prettier/full suite on CI. Local Android builds
  arm64 only (`-PreactNativeArchitectures=arm64-v8a`); revert `package.json` after prebuild.

## Review Focus

1. **Wrong-host or empty `overlayUrl`** (staging URL on a production build, `http://`, blank): nothing loads, the
   policy is `refused`, the operator sees "Score can't be shown" — pinned in Task 2.
2. **Waiting answer and descriptor disagree** (waiting said `phone`, descriptor says `server`): the descriptor wins
   for the broadcast and the encoder never draws — pinned in Task 2.
3. **Court code repeats the same URL in every beat, then the next match's URL**: no reload per beat, exactly one
   reload on the new URL — pinned in Task 2.
4. **Stale flapping around 60 s** (stale 59 s, fresh, stale again): removal needs 60 s continuous; fresh restores at
   once — pinned in Task 2.
5. **Process death mid-broadcast / rejoin**: the policy rebuilds from the held descriptor, starts `loading`, and the
   encoder draws nothing until `ready` — pinned in Task 2.

---

### Task 1: Read `scoreSource` and `overlayUrl` from the wire

**Files:**

- Modify: `contracts/*` via `pnpm contracts:vendor` (pin in `contracts/VENDORED.json`)
- Modify: `modules/capture-engine/android/core/src/main/kotlin/com/seazn/capture/engine/adapter/Bodies.kt` (`waiting()`
  ~:166-187, `broadcast()` ~:264-273, `beatWaiting()` ~:220)
- Modify: `.../core/Pairing.kt:163` (`WaitingFields`), `.../core/Answers.kt:33-61` (`BroadcastDescriptor`,
  `config()`), `.../core/SessionConfig.kt:28`
- Modify: `modules/capture-engine/src/wire/waiting-vectors.json`, `session-vectors.json`, `server-bodies.json`
- Modify: `src/domain/credentials/waitingFields.ts:132` (TS reader of the waiting branch)
- Test: `.../core/src/test/kotlin/.../adapter/BodiesTest.kt` (replace the overlayUrl-ignored tests at ~:398 and ~:975),
  `modules/capture-engine/src/waitingVectors.test.ts`, `serverBodies.test.ts`, `test/contractPins.test.ts`

**Interfaces:**

- Produces (core):
  `enum class ScoreSource(override val wire: String) : Wire { SERVER("server"), PHONE("phone") }` in new
  `.../core/ScoreSource.kt`, with `fun of(wire: String?): ScoreSource?` (unknown or missing → `null`).
  `data class ScoreOverlay(val source: ScoreSource, val url: String)` — present only when both fields are.
  `WaitingFields.scoreOverlay: ScoreOverlay?`, `BroadcastDescriptor.scoreOverlay: ScoreOverlay?`,
  `SessionConfig.scoreOverlay: ScoreOverlay?`.
  `ScoreOverlay.toString()` masks the URL (`ScoreOverlay(source=PHONE, url=***)`).
- Produces (TS): the waiting parser keeps ignoring both fields (JS never needs the URL); only a vector row proves it.

- [ ] **Step 1: Vendor the web contracts** — `pnpm contracts:vendor`; `pnpm vitest run test/contractPins.test.ts` PASS.
- [ ] **Step 2: Write failing Kotlin tests** in `BodiesTest`:
      `descriptor with scoreSource phone and overlayUrl reads both`,
      `descriptor with scoreSource server reads server`,
      `unknown scoreSource reads no overlay` (`"scoreSource": "camera"` → `scoreOverlay == null`),
      `scoreSource without overlayUrl reads no overlay`, `overlayUrl without scoreSource reads no overlay`,
      `beat waiting fields carry the overlay`, `ScoreOverlay toString never contains the url`.
      Add the same cases as rows in `waiting-vectors.json` and `session-vectors.json`.
- [ ] **Step 3: Run** `cd modules/capture-engine/android/core && ./gradlew test --tests '*BodiesTest*'` — FAIL.
- [ ] **Step 4: Implement** in `Bodies.kt` (one parser, AGENTS §4) and thread the field through `WaitingFields`,
      `BroadcastDescriptor.config()` and `SessionConfig`.
- [ ] **Step 5: Run** core tests and `pnpm vitest run modules/capture-engine/src/waitingVectors.test.ts
modules/capture-engine/src/serverBodies.test.ts` — PASS.
- [ ] **Step 6: Commit** `feat(engine): read scoreSource and overlayUrl from the descriptor and waiting answers`.

### Task 2: `OverlayPolicy`, the pure rule, and its record lines

**Files:**

- Create: `.../core/OverlayPolicy.kt`
- Modify: `.../core/SessionRecord.kt:276-292` (move `overlayUrl` to `NEVER`; new kinds),
  `modules/capture-engine/src/scrub/allow-list.json` (`kinds` ~:169, `overlayUrl` out of `publicUrl`),
  `src/services/scrub.ts:32-94`
- Test: `.../core/src/test/kotlin/.../core/OverlayPolicyTest.kt`; update counts in `ScrubParityTest.kt`,
  `src/services/scrubParity.test.ts:67`, `modules/capture-engine/src/nativeCaptureEngine.test.ts:227`

**Interfaces:**

- Consumes: `ScoreOverlay`, `ScoreSource` (Task 1); `Hosts.onSeazn(url, env)`; `Environment`.
- Produces:
  ```kotlin
  enum class OverlayWord(override val wire: String) : Wire {
    OFF("off"), LOADING("loading"), READY("ready"), STALE("stale"), FAILED("failed"), REFUSED("refused")
  }
  sealed interface PageSignal { Ready; Alive(n: Int); Stale; Fresh; Failed; DisplayRefused }
  data class OverlayState(...)   // internal fields are the implementer's
  data class OverlayOut(
    val word: OverlayWord,
    val drawPreview: Boolean,
    val drawEncoder: Boolean,
    val load: String?,          // a URL to (re)load now, else null
    val reloadAtMs: Long?,
    val lines: List<RecordEntry>,
  )
  object OverlayPolicy {
    fun initial(): OverlayState
    fun onConfig(s: OverlayState, overlay: ScoreOverlay?, broadcast: Boolean, env: Environment, nowMs: Long): Pair<OverlayState, OverlayOut>
    fun onSignal(s: OverlayState, signal: PageSignal, nowMs: Long): Pair<OverlayState, OverlayOut>
    fun onTick(s: OverlayState, nowMs: Long): Pair<OverlayState, OverlayOut>
  }
  ```
  `broadcast = true` means the overlay came from the held descriptor (it wins over waiting fields).
- Record kinds (plain keys only, never a URL): `overlay-source {source}`, `overlay-ready {ms}`,
  `overlay-failed {attempt}`, `overlay-stale`, `overlay-fresh`, `overlay-removed {reason}` (`stale` | `error`),
  `overlay-refused {reason}` (`host` | `display`).

- [ ] **Step 1: Write failing tests** in `OverlayPolicyTest` (times in ms):
  - `phone source draws preview and encoder only after ready` — `onConfig(PHONE, onSeazn url)` → `LOADING`,
    `drawEncoder == false`, `load == url`; `onSignal(Ready)` → `READY`, `drawPreview && drawEncoder`.
  - `server source never draws into the encoder` — through ready, stale, fresh: `drawEncoder` always false,
    `drawPreview` true when ready.
  - `no overlay draws nothing` — `onConfig(null)` → `OFF`, both false, `load == null`.
  - `url off the Seazn host is refused` (Review Focus 1) — `http://` url, other host, blank: `REFUSED`, `load == null`,
    one `overlay-refused {reason: host}` line.
  - `display refused is refused with reason display`.
  - `descriptor wins over waiting` (Review Focus 2) — waiting `PHONE`, then `onConfig(SERVER, broadcast = true)`:
    `drawEncoder == false` from then on; a later waiting `PHONE` with `broadcast = false` changes nothing while the
    broadcast is held.
  - `same url again does not reload` (Review Focus 3) — repeated `onConfig` with the identical overlay: `load == null`;
    a different url: `load == newUrl` once, state `LOADING`.
  - `stale removes the score only after 60 s continuous` (Review Focus 4) — `Stale` at 0; tick at 59_999: `STALE`,
    still drawn; `Fresh` at 59_999 then `Stale` at 60_000; tick at 119_999: drawn; tick at 120_000: both flags false,
    one `overlay-removed {reason: stale}`; `Fresh` → drawn again, `overlay-fresh`.
  - `no alive for 30 s counts as stale` — `Ready` at 0, no signal, tick at 30_000: `STALE`.
  - `failure reloads with backoff 2 4 8 16 30 30` — successive `Failed`: `reloadAtMs` = now + 2000, 4000, 8000, 16000,
    30000, 30000; `Ready` resets to 2000 for the next failure.
  - `failed page draws nothing` — `FAILED`: both flags false, `overlay-removed {reason: error}` once.
  - `rebuilt after process death starts loading` (Review Focus 5) — `initial()` then `onConfig(PHONE, broadcast =
true)`: `LOADING`, `drawEncoder == false`.
  - `no line ever carries the url` — run every case above, assert no `RecordEntry` value contains the url string.
- [ ] **Step 2: Run** `./gradlew test --tests '*OverlayPolicyTest*'` — FAIL (unresolved).
- [ ] **Step 3: Implement `OverlayPolicy`** as a transition table (exempt from the 25-line rule). Move `overlayUrl` to
      `NEVER` and add the kinds in all three key lists.
- [ ] **Step 4: Run** core tests and `pnpm vitest run src/services/scrubParity.test.ts
modules/capture-engine/src/nativeCaptureEngine.test.ts` — PASS with the new counts.
- [ ] **Step 5: Commit** `feat(engine): OverlayPolicy decides when the score page is drawn`.

### Task 3: The `overlay` word in the snapshot

**Files:**

- Modify: `.../core/Snapshot.kt:84,157`, `.../core/Projection.kt:34`, `.../adapter/SnapshotWire.kt:44-62`
- Modify: `modules/capture-engine/src/CaptureEnginePort.ts:100`, `snapshotWire.ts:29,355`, `FakeCaptureEngine.ts`,
  `src/domain/session/Pairing.ts:49`
- Modify: `modules/capture-engine/src/wire/snapshot-vectors.json`
- Test: `.../adapter/SnapshotWireTest.kt:16`, `modules/capture-engine/src/snapshotWire.test.ts`

**Interfaces:**

- Consumes: `OverlayWord` (Task 2).
- Produces: snapshot `pairing.overlay: "off" | "loading" | "ready" | "stale" | "failed" | "refused"`; TS
  `PairingInfo.overlay: OverlayWord` (`type OverlayWord = 'off' | 'loading' | 'ready' | 'stale' | 'failed' |
'refused'`); an unknown word reads `'off'`. `FakeCaptureEngine` gains `setOverlay(word: OverlayWord)`.

- [ ] **Step 1: Add vector rows** — one per word, plus `"overlay": "sideways"` → `off`, plus a row with no field → `off`.
- [ ] **Step 2: Run** `./gradlew test --tests '*SnapshotWireTest*'` and `pnpm vitest run
modules/capture-engine/src/snapshotWire.test.ts` — FAIL.
- [ ] **Step 3: Implement** both sides; add `overlay` to `WIRE_VOCABULARY`.
- [ ] **Step 4: Run** both — PASS.
- [ ] **Step 5: Commit** `feat(engine): the snapshot carries the score overlay's word`.

### Task 4: The operator's status line

**Files:**

- Modify: `src/hooks/statusKey.ts:18,158,279,374`, `src/i18n/{en,es,fr,nl}.json`
- Test: `src/hooks/statusTier.test.ts:96`, `src/hooks/statusKey.test.ts`, `src/ui/theme/stripTextFit.test.ts`,
  `src/i18n/dictionaries.test.ts`

**Interfaces:**

- Consumes: `PairingInfo.overlay` (Task 3).
- Produces: `StatusKey` members `stream.status.scoreStale` and `stream.status.scoreUnavailable`, both `urgent` in
  `LINE_TIER` and in `CAUTION_LINES` (orange, never red).
  en copy (controller's call): `scoreStale` = "Score not updating · check the match page";
  `scoreUnavailable` = "Score can't be shown · streaming without it". es/fr/nl in house voice.
  Mapping: `stale` → `scoreStale`; `failed` or `refused` → `scoreUnavailable`; `off`, `loading`, `ready` → no line.
  Priority among urgent lines: below trouble, reconnecting, refusals and the engine-not-responding line; above routine.

- [ ] **Step 1: Write failing tests** — `statusKey.test.ts`: `overlay stale on air shows scoreStale`,
      `overlay refused before air shows scoreUnavailable`, `trouble beats scoreStale`,
      `loading shows no score line`; `statusTier.test.ts` lists both keys as urgent by hand; `stripTextFit` covers both in
      four languages at 640 × 360 (cut with an ellipsis allowed, as today).
- [ ] **Step 2: Run** `pnpm vitest run src/hooks/statusKey.test.ts src/hooks/statusTier.test.ts` — FAIL.
- [ ] **Step 3: Implement** the keys, tiers and four dictionaries.
- [ ] **Step 4: Run** those plus `src/ui/theme/stripTextFit.test.ts src/i18n/dictionaries.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat(stream): status lines for a stale or unavailable score`.

### Task 5: The surface processor draws the overlay per target

**Files:**

- Create: `modules/capture-engine/android/src/main/java/com/seazn/capture/engine/overlay/OverlayProcessorFactory.kt`,
  `OverlayProcessor.kt`, `OverlayRenderer.kt`, `OverlayQuad.kt` — rebuilt from the spike's `SpikeProcessorFactory.kt`,
  `SpikeProcessor.kt`, `SpikeRenderer.kt`, `OverlayQuad.kt` (read them with
  `git show spike/phone-overlay:modules/capture-engine/android/src/main/java/com/seazn/capture/engine/spike/<File>`);
  no `Spike*` names, no `BuildConfig` switches, no stats window.
- Modify: `.../capture/StreamerAdapter.kt:272` (pass `surfaceProcessorFactory = overlayFactory` to
  `cameraSingleStreamer`)
- Create: `.../core/OverlayTargets.kt` (pure) and `.../core/src/test/.../core/OverlayTargetsTest.kt`

**Interfaces:**

- Consumes: `OverlayOut.drawPreview`, `OverlayOut.drawEncoder` (Task 2).
- Produces:

  ```kotlin
  // core, pure: which outputs of the processor get the overlay quad
  data class OverlayTargets(val preview: Boolean, val encoder: Boolean) { companion object { val NONE: OverlayTargets } }
  // android
  interface OverlaySurfaceSource {          // implemented by ScoreOverlayHost (Task 6)
    fun attach(texture: android.graphics.SurfaceTexture)   // called on the GL thread when the processor starts
    fun detach()
  }
  class OverlayProcessorFactory(source: OverlaySurfaceSource, targets: () -> OverlayTargets) : ISurfaceProcessor.Factory
  ```

  The renderer reads `targets()` once per frame and per output, and draws the quad (premultiplied alpha, as the spike)
  only into outputs whose flag is true. The preview output and the encoder output are told apart by the surface the
  processor was given for each (StreamPack's output list); the implementer records which field identifies them.

- [ ] **Step 1: Write failing core test** `OverlayTargetsTest`: `server source targets preview only`,
      `phone ready targets both`, `removed targets none` — built from `OverlayOut` via
      `fun OverlayOut.targets(): OverlayTargets`.
- [ ] **Step 2: Run** `./gradlew test --tests '*OverlayTargetsTest*'` — FAIL; implement; PASS.
- [ ] **Step 3: Rebuild the processor files** with Apache 2.0 headers plus "Changed by Seazn: draws one overlay quad
      into the outputs `targets()` names." A throw while drawing the quad drops the quad for that frame, never the camera
      frame (spec §6.2.4): the camera draw runs first and the quad draw is wrapped.
- [ ] **Step 4: Build** `cd android && ./gradlew :seazn-capture-engine:compileDebugKotlin
-PreactNativeArchitectures=arm64-v8a` (after `pnpm expo prebuild -p android --no-install`; revert `package.json`) —
      BUILD SUCCESSFUL.
- [ ] **Step 5: Commit** `feat(engine): our StreamPack surface processor composites the score page per output`.

### Task 6: `ScoreOverlayHost` — the page on a private display, owned by the pairing

**Files:**

- Create: `.../overlay/ScoreOverlayHost.kt`, `.../overlay/OverlayWebClients.kt`, `.../overlay/TitleSignal.kt`
  (rebuilt from the spike's `DisplayHost.kt` and `WebOverlay.kt#createOnDisplay`)
- Create: `.../core/TitleSignal.kt` + `TitleSignalTest.kt` (pure parse of the title channel, in core)
- Modify: `.../AndroidPlatform.kt:64` (create the host when a pairing starts, release it at unpair/court exit, not with
  the streamer); `.../capture/StreamerAdapter.kt` (build the factory with the pairing's host)

**Interfaces:**

- Consumes: `OverlaySurfaceSource`, `OverlayProcessorFactory` (Task 5); `PageSignal` (Task 2).
- Produces:
  ```kotlin
  // core
  object TitleSignal { fun parse(title: String?): PageSignal? }
  // android
  class ScoreOverlayHost(context: Context, onSignal: (PageSignal) -> Unit) : OverlaySurfaceSource {
    fun load(url: String)      // url already passed Hosts.onSeazn in OverlayPolicy
    fun clear()                // blank page, display kept
    fun release()              // display, presentation and web view gone
  }
  ```
- Rules (spec §6.2.9): `VirtualDisplay` created with flags `0` (private: no `PUBLIC`, no `PRESENTATION` mirror) at
  1280 × 720, density as the spike; WebView: JavaScript on, `allowFileAccess`, `allowContentAccess` and
  `allowFileAccessFromFileURLs` off, mixed content `NEVER_ALLOW`, `setSupportMultipleWindows(false)`, no
  `addJavascriptInterface`, `shouldOverrideUrlLoading` returns true for everything after the first load,
  `onJsAlert`/`onJsConfirm`/`onJsPrompt`/`onJsBeforeUnload` cancel and return true, background transparent,
  `onReceivedTitle` → `TitleSignal.parse` → `onSignal`; `onReceivedError` (main frame) and
  `onRenderProcessGone` → `PageSignal.Failed` (and the host recreates its web view). Display creation failure →
  `PageSignal.DisplayRefused`.

- [ ] **Step 1: Write failing `TitleSignalTest`**: `ready`, `alive with count`, `stale`, `fresh` parse;
      `seazn-overlay:alive:x`, `seazn-overlay:READY`, `Seazn`, `null`, `""` and a 200-char title → `null`.
- [ ] **Step 2: Run** — FAIL; implement; PASS.
- [ ] **Step 3: Implement `ScoreOverlayHost`** and move ownership to the pairing in `AndroidPlatform`, so releasing the
      streamer (background before air, camera rebuild, reconnect) detaches the surface and never reloads the page
      (spec §6.2.3, the gap the spike left).
- [ ] **Step 4: Build** as Task 5 Step 4 — BUILD SUCCESSFUL.
- [ ] **Step 5: Commit** `feat(engine): host the score page on a private display for the whole pairing`.

### Task 7: Wire the policy into the session

**Files:**

- Modify: `.../adapter/BridgeCore.kt` (feed `OverlayPolicy.onConfig` from pairing/waiting/descriptor changes,
  `onSignal` from the host, `onTick` from the existing 1 Hz clock; execute `load`, `reloadAtMs`, targets; write `lines`
  through `SessionRecord.append`; put `word` in the snapshot)
- Test: `.../core/src/test/.../adapter/BridgeCoreOverlayTest.kt` (new), `BridgeCoreRecordTest.kt:149`

**Interfaces:**

- Consumes: everything above. Platform port gains
  `fun overlay(load: String?, clear: Boolean)` and an `overlaySignals` input, faked in core tests.

- [ ] **Step 1: Write failing tests**: `phone descriptor loads the page once and draws after ready`,
      `court next match loads the new page once`, `unpair releases the overlay`,
      `background before air keeps the page` (streamer released, `overlay(load)` not called again),
      `snapshot shows stale after a stale signal`, `no record line or snapshot field contains overlayUrl`.
- [ ] **Step 2: Run** `./gradlew test --tests '*BridgeCoreOverlayTest*'` — FAIL; implement; PASS; full core suite PASS.
- [ ] **Step 3: Commit** `feat(engine): the session drives the score overlay`.

### Task 8: First device check — locked phone, remote Go live (spec §9.3)

Owner's hands; listed, not simulated. Staging, a match whose server says `phone`, local arm64 build installed with
`adb` (recheck live state before any install).

- [ ] **Step 1:** Pair, lock the phone, start from the web console. Expected: YouTube shows the score; it updates when
      a point is scored on the web. Record lines `overlay-source`, `overlay-ready` present; no line contains a URL.
- [ ] **Step 2:** Before air, background the app 30 s and return. Expected: no `overlay-ready` second time (no reload).
- [ ] **Step 3:** Stop the web's score updates (or block the page's realtime) for 70 s on air. Expected: "Score not
      updating" line; at 60 s the score leaves the video; it returns when fresh.
- [ ] **Step 4:** A match whose server says `server`: preview shows the score, the YouTube video does not.
- [ ] **Step 5:** Sound: before air, the meter moves with room sound (spec §6.2.8).
- [ ] **Step 6:** Write results in `docs/specs/2026-11-29-stage-a-device-results.md`; any failure goes back to the owner
      before Task 9.

### Task 9: Rules and findings

**Files:**

- Modify: `AGENTS.md` §7 (:678-697) and §6 "Nothing is drawn over the camera box" (:474), per spec §6.2.11, and §1's
  scope where it says the phone draws no score; `_FINDINGS.device.md` (new finding for the device check).

- [ ] **Step 1:** Edit the rules: the phone may host the web's own score page on its preview, and in its video only when
      the server says `phone`; it never draws a score of its own; `overlayUrl` is a credential.
- [ ] **Step 2:** `pnpm prettier --check AGENTS.md _FINDINGS.device.md` — clean.
- [ ] **Step 3: Commit** `docs: AGENTS rules for the phone-hosted score page`.

---

## Not in this plan

Web half (contracts, `scoreSource` always `phone`, the phone key, `host=phone` page mode with the title channel,
Seazn-hosted on the camera input, signed `playbackUrl`, joined replay parts): its own plan in the web repo. Full-match
release targets (spec §9): a later device run after Task 8 passes.
