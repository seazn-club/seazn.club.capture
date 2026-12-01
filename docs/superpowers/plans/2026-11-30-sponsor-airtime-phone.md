# Sponsor airtime, phone half: the score-layer proof — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** when the score page says a sponsor card is on air, the Android app captures the score layer alone (never a
camera pixel) once per card, and posts it with the card's times to the web's proof route under the pairing's `tok`.

**Architecture:** every rule is a pure reducer in the engine core, tested on the JVM: the title's two new words
(`TitleSignal`), the card's timing and capture (`ProofPolicy`), the upload's hold, retry and drop rules (`ProofQueue`),
and the per-frame facts the GL thread keeps (`ScoreFrames`). The Android side is thin: `OverlayProofReader` draws the
latched overlay texture into its own 320 × 180 `ImageReader` and encodes a JPEG off the GL thread, and the processor
asks it on the one frame a capture is wanted. `ProofDriver` (adapter) runs the reducers against the session inside
`BridgeCore`, as `OverlayDriver` does for the page. Nothing crosses the bridge: JavaScript learns nothing.

**Tech Stack:** Kotlin (core JVM module + the Expo module's glue), StreamPack 3.2.1 (strict), EGL14 / GLES 2.0,
`ImageReader`, `Bitmap.compress`; vitest + ajv for the vendored contract; Gradle core tests.

**Spec:** `docs/superpowers/specs/2026-11-30-sponsor-airtime-proof-design.md` (approved 2026-11-30). Read §4, §6.3,
§6.4, §6.7, §7.2, §7.3, §8, §9 and §10 first; they bind this plan. The web half (§6.1, §6.2, §6.5, §7.1, §9.1) is the
overlay session's plan, in the web repo, not this one, delivered in two parts (§6.7).

**Waits for (execution does not start until all three hold):**

1. Stage A, capture PR #81 (`feat/stage-a-phone-overlay`), merged to main. Every file below exists there.
2. **The web's early server PR merged to web main** (spec §6.7, part 1; owner ruling R61, 2026-11-30: the server half ships
   early as its own PR; web plan `docs/superpowers/plans/2026-11-30-sponsor-airtime-web.md`). This plan depends on that PR's two contracts and
   nothing else of the web: `docs/contracts/capture-sponsor-proof.v1.json` and its fixtures under
   `docs/contracts/fixtures/capture-sponsor-proof.v1/` (names as the spec gives them, §7.2: **confirm at vendor time**),
   and `docs/contracts/capture-overlay-title.v1.json`, the web-owned contract for the whole title channel (Stage A's
   ready, alive:<n>, stale and fresh; card-on and card-off; the momentId encoding; the 128 cap; the queue rule; §6.3,
   §7.3). Its fixtures folder is `docs/contracts/fixtures/capture-overlay-title.v1/` (root fixtures `valid-*` / `invalid-*`,
   `momentid-*`, `timing-*`); its key names are the web's: each root `anyOf` branch's `title` is the word and its
   `maxLength` the cap, plus `$defs.momentId` and `$defs.timing`. Tasks 1-6 never wait for the
   page's emitter, which ships later in the overlay team's branch after their T4 (§6.7, part 2).
3. For the device check (Task 7) only: the proof route on staging (part 1) **and the page's emitter on staging**
   (part 2), since only the emitter writes card words.

**Dependency, not a phone task:** the owner approves the privacy notice copy (§9.1, decision 6) at the web half's plan
review; it ships with the web half. This plan changes no user-facing copy.

## Global Constraints

- Build on `main` (after #81) in a new worktree and branch `feat/sponsor-airtime-phone`. `$WT` below is that worktree's
  absolute path; `$SCRATCH` is the session's scratchpad. Every command starts with `cd $WT &&` (AGENTS §13).
- Native owns all of it (spec §6.4, AGENTS §2): JS never asks for a proof, never sees one, and the snapshot carries no
  proof field. It is not a fourth bridge call.
- **Privacy (decisions 2, 4):** a proof is built only from the overlay texture (`OverlayLayer`), never a camera pixel,
  the screen, the status bar, notifications, other apps, the keyboard, system dialogs or this app's UI.
  `ScoreLayerPicture`'s constructor is private; its one factory is called from `OverlayProofReader.kt` alone.
- The proof is never on disk, in a record line, a log line, an exception message or the snapshot. `toString` of every
  type that holds one masks the bytes. The tok never leaves `Authorization: Bearer`.
- Proof: 320 × 180, JPEG quality 80, no EXIF (`Bitmap.compress`), composited over a flat ground `#808080` (the plan's
  pick; §13 leaves it to the builder). Factory bounds from §7.2: at most 65,536 bytes, at most 640 × 360, starts with
  `FF D8`.
- The title channel is one vendored file, `contracts/capture-overlay-title.v1.json`: `TitleSignal`'s every word, its
  momentId parse and `MAX_LENGTH` equal the file, and tests read it. The spec's values (moment id
  `[A-Za-z0-9:._-]{1,80}`, `MAX_LENGTH` 128) are what the file is expected to say; where they differ, the file wins
  and the difference is raised with the overlay team before Task 2 is built.
- **Title order is the page's, and the phone assumes nothing beyond the contract** (spec §6.3, cross-check I3). The
  page writes health words first, keeps at most one pending card word (latest wins), drains on a timer and writes no
  card word while stale, then on fresh a `card-off` for each card that ended while stale and a resync `card-on`. So the phone may see a `card-on` with no `card-off` before
  it, a `card-off` for a card it never opened, a `card-on` repeated for the open card, and card words in any position
  among health words. No phone test asserts an order the contract does not state, and every rule below holds in each
  of those cases.
- **Card words are not health** (spec §6.3, cross-check I4): they change nothing in `OverlayPolicy` (no `SILENT_MS`
  reset, no fresh), and health words never reach `ProofPolicy`; a stale period closes no card.
- Timing: a card with no `card-off` closes at `CARD_MAX_MS` = 60,000; a capture not answered within
  `CAPTURE_WITHIN_MS` = 500 is dropped (image null), never retried on the GL thread.
- Upload: in memory only, at most `MAX_HELD` = 16 proofs, oldest dropped first, one in flight; retries on
  `OverlayPolicy.BACKOFF_MS` (2, 4, 8, 16, then 30 s); a 429 waits the larger of its `Retry-After` and the backoff;
  4xx other than 429 refused and dropped; all dropped at unpair; each dropped `LATE_MS` = 1,800,000 (30 min) after its
  broadcast ended (the server's `PROOF_LATE_MS`).
- GL thread: no `glReadPixels`, no wait on the GL thread; at most one capture in flight, so the reader's two images
  always leave the swap a free buffer. Never cut animation and never skip a frame for heat (decision 3; AGENTS §8).
- Proofs are made only while the held broadcast's descriptor says `scoreSource: phone` (the plan's call; see Review
  Focus 2).
- Record kind `sponsor-proof`, fields `result` (`captured`, `no-picture`, `sent`, `resent`, `refused`, `dropped`),
  `status` on `refused`, `reason` on `dropped` (`full`, `unpaired`, `late`) and `ms` on `captured` (GL-thread time,
  whole ms rounded up, for device check 8). All four keys are already on the allow-list's plain list. Nothing else:
  no moment id, URL, tok, sid or image.
- Contracts change only through `pnpm contracts:vendor <web checkout>` and the pin test (AGENTS §4).
- Local checks (AGENTS §13): core `cd $WT/modules/capture-engine/android/core && ./gradlew test :host:test`; vitest
  with `--reporter=json --outputFile=$SCRATCH/r.json` and read `numTotalTests` / `numFailedTests`; exit codes by
  redirect (`> $SCRATCH/out.txt 2>&1; echo "EXIT=$?"`), never a pipe. Android compile, arm64 only, with
  `package.json` restored from a `cp` backup after prebuild:
  `cp package.json $SCRATCH/package.json.bak && pnpm expo prebuild -p android --no-install && (cd android && ./gradlew :seazn-capture-engine:compileDebugKotlin -PreactNativeArchitectures=arm64-v8a > $SCRATCH/kc.txt 2>&1; echo "EXIT=$?"); cp $SCRATCH/package.json.bak package.json`.
  Lint, Prettier and the full suite run on CI.

Paths: `CORE` = `modules/capture-engine/android/core/src/main/kotlin/com/seazn/capture/engine`, `CORE_TEST` =
`modules/capture-engine/android/core/src/test/kotlin/com/seazn/capture/engine`, `GLUE` =
`modules/capture-engine/android/src/main/java/com/seazn/capture/engine`.

## Review Focus

1. **A whole broadcast on the backup link, publishing cleanly** (snapshot `Degraded` with `fell-back-to-rtmps` alone,
   which AGENTS §6 reads as LIVE): proofs are sent during the match, not held to its end. "Not degraded" (§6.4.4) is
   read as "no trouble reason". Pinned in Task 4 (`fell back alone is clear`).
2. **A broadcast whose descriptor says `server`**: the phone makes no proof. A phone proof landing first would stand
   over the compositor's frame for the same `(session, moment)` (§6.2.3: phone rows are first-stands, the compositor's
   upsert never replaces them), and a not-in-video verdict would be wrong for a composed stream. Pinned in Task 3.
3. **A card on air when the sid changes** (a court's next match, or the broadcast ending): the card closes under its
   own sid and a card in the next match is a new proof under the new sid. Pinned in Task 3.
4. **A proof's answer arriving after an unpair or re-pair**: dropped, no `sent` line, nothing re-queued on the new
   pairing. Pinned in Task 6.
5. **A camera rebuild mid-card** (two processors, one with a stale texture): only a processor whose layer has a
   picture takes the capture; another never answers null for it. Pinned in Task 5 (`ScoreFrames`).
6. **A phone clock more than 10 min ahead:** the web refuses `capturedAt` ahead by more than 10 min with a final 422,
   so every proof is lost. Accepted (Android's clock is network-synced); the record line `refused` with `status: 422`
   makes it visible.

---

### Task 1: Vendor the proof and title contracts, and read the proof's answer

**Files:**

- Modify: `contracts/*` via `pnpm contracts:vendor <web checkout>` (pin in `contracts/VENDORED.json`);
  `test/contractPins.test.ts` (`WEB_COMMIT`, `WEB_PINS`, the history comment, copied from the web as that file says)
- No change to `scripts/vendor-contracts.mjs`: both new files are `capture-*`, so the phone's. (If the web ever puts
  `overlay-airing.v1` under `docs/contracts`, the run refuses it, and that is a separate decision, not this task's.)
- Create: `modules/capture-engine/src/wire/sponsor-proof-vectors.json`,
  `modules/capture-engine/src/sponsorProofBodies.test.ts`
- Modify: `CORE/adapter/Bodies.kt` (new `sponsorProof`), `CORE/adapter/Http.kt` (new `HttpAnswers.sponsorProof`)
- Create: `CORE/core/ProofAnswer.kt`
- Test: `CORE_TEST/adapter/BodiesTest.kt`

**Interfaces:**

- Produces (core):
  ```kotlin
  sealed interface ProofAnswer {
    data object Stored : ProofAnswer          // 201 {"result":"stored"}
    data object Resent : ProofAnswer          // 200 {"result":"resent"}
    data class Refused(val status: Int) : ProofAnswer          // 4xx but 429: drop
    data class Retry(val status: Int?, val retryAfterS: Int?) : ProofAnswer  // 429, 5xx, no answer, a 2xx not ours
  }
  // Bodies
  fun sponsorProof(status: Int, body: String, retryAfterS: Int?): ProofAnswer
  // HttpAnswers
  fun sponsorProof(outcome: HttpOutcome): ProofAnswer
  ```
- Produces (vectors): `sponsor-proof-vectors.json` `{about, requests: [{why, body, contractValid?, schemaValid?, serverAnswer?}], answers: [{why,
status, body?, retryAfter?, expected}]}`; `expected` is `stored`, `resent`, `refused` or `retry`. Task 4 reads
  `requests`.

- [ ] **Step 1: Vendor.** `pnpm contracts:vendor <web checkout at web main>`; the run copies
      `capture-sponsor-proof.v1.json` and `capture-overlay-title.v1.json` (and their fixtures). Copy the web's schema
      pins for both and its commit into `test/contractPins.test.ts` (`WEB_PINS`, `WEB_COMMIT`, the history comment), as
      that file's rule says.
- [ ] **Step 2: Run** `pnpm vitest run test/contractPins.test.ts --reporter=json --outputFile=$SCRATCH/r.json` —
      `numFailedTests` 0.
- [ ] **Step 3: Write the vectors and the failing TS test.** Request rows: a full proof with an image (valid); `image:
null` with times (valid); `onAirMs` 60,001, a 81-character `momentId`, an extra key (each `contractValid: false`); and
      `inVideoMs` greater than `onAirMs` as `schemaValid: true` with `serverAnswer: 400 invalid_item` (JSON Schema
      cannot compare two fields: the rule is the contract's prose and the server's check, so the schema admits
      it; the phone sends it as built and treats the 400 as final, never retried). Answer rows: 201 stored, 200 resent, 400 `invalid_moment`, 400 `invalid_item` (the web refuses a
      proof that breaks a rule the schema cannot state, e.g. `inVideoMs` > `onAirMs`; one proof per request; final,
      never retried), 401, 404 `no_session`, 404 `not_a_stream_code`, 410 `too_late`, 413, 415, 422, 429 with `Retry-After: 30`, 503, a 200 with an HTML body, a 200
      `{"result":"other"}`. `sponsorProofBodies.test.ts` holds each request row to the contract's request schema and
      each JSON answer body to its answer or refusal `$defs`, as `scoringLinkBodies.test.ts` does, and pins the row
      counts by hand. It also reads every word of `$defs.statuses.properties.<word>.const` from the vendored
      `capture-sponsor-proof.v1.json` (11 words, count pinned) and requires one answer row per word with the expected
      kind: 429 `retry`, every other 4xx `refused`, a 5xx `retry` (`$defs.retryable.prefixItems[*].const` is
      `rate_limited` and `unavailable`).
- [ ] **Step 4: Write failing Kotlin tests** in `BodiesTest`: `sponsor proof answers read as the vectors say` (every
      answer row, `expected` against the parsed kind), `a 2xx that is no JSON object is a retry, never stored`,
      `429 carries its Retry-After`, `401 is refused with its status`, `no answer is a retry with no status`, `every word in the contract's statuses maps: 429 Retry, other 4xx
  Refused, 5xx Retry` (statuses read from the vendored file through `capture.contracts`, 11 words counted).
- [ ] **Step 5: Run** `cd modules/capture-engine/android/core && ./gradlew test --tests '*BodiesTest*'` — FAIL.
- [ ] **Step 6: Implement** `Bodies.sponsorProof` (by status, then `result`, never throws) and
      `HttpAnswers.sponsorProof`.
- [ ] **Step 7: Run** the core test and
      `pnpm vitest run modules/capture-engine/src/sponsorProofBodies.test.ts --reporter=json --outputFile=$SCRATCH/r.json`
      — PASS, counts as pinned.
- [ ] **Step 8: Commit** `chore(contracts): vendor capture-sponsor-proof.v1 and capture-overlay-title.v1; read the
proof's answer`.

### Task 2: The title's two card words, pinned to the vendored title contract

**Files:**

- Modify: `CORE/core/TitleSignal.kt` (`MAX_LENGTH` 128; `card-on:`, `card-off:`), `CORE/core/OverlayPolicy.kt`
  (`PageSignal` gains two members; `onSignal` returns the state unchanged for them)
- Create: `CORE_TEST/core/TitleContractTest.kt` (reads `contracts/capture-overlay-title.v1.json` through the existing
  `capture.contracts` system property, as `StageFixturesTest` reads vendored files)
- Test: `CORE_TEST/core/TitleSignalTest.kt`, `CORE_TEST/core/OverlayPolicyTest.kt`

**Interfaces:**

- Consumes: `contracts/capture-overlay-title.v1.json` (Task 1).
- Produces:

  ```kotlin
  // in sealed interface PageSignal
  data class CardOn(val momentId: String) : PageSignal
  data class CardOff(val momentId: String) : PageSignal
  // TitleSignal
  const val MAX_LENGTH = 128                 // the contract's cap
  // alive:<n> accepts any digit run matching [1-9][0-9]*; the count's numeric value is never used (no toInt/toLong)
  val MOMENT_ID: Regex                      // the contract's momentId encoding; [A-Za-z0-9:._-]{1,80} per the spec
  val WORDS: Set<String>                    // ready, alive, stale, fresh, card-on, card-off: the parser's vocabulary
  ```

- [ ] **Step 1: Write failing `TitleContractTest`**, every expectation read from the vendored file, none from
      `TitleSignal` (AGENTS §10):
      `every word in the contract parses to its signal` (ready, alive:<n>, stale, fresh, card-on:<id>, card-off:<id>:
      the whole vocabulary, Stage A's four included, each built from the file's own examples or patterns);
      `TitleSignal knows no word the contract lacks` (the parser's word list, exposed as `TitleSignal.WORDS`, equals
      the file's word set exactly);
      `MAX_LENGTH equals the contract's cap`, with a title one past the cap parsing to null;
      `the moment id rule equals the contract's` (each valid and invalid id the file gives, or, if it gives a pattern
      only, the spec's cases checked against both the file's pattern and `MOMENT_ID`: an 80- and 81-character id,
      empty, `a b`, `a/b`, `é`, `CARD-ON:x`);
      `drift: the title contract is the reviewed one` (the file's sha256 equals a constant in this test, set when it
      is written: a re-vendor that changes the channel fails here until `TitleSignal` and this constant are reviewed
      together).
      Key names (the web's): the word set is the root `anyOf` branches' `title`s, the cap is each branch's `maxLength`
      (there is no root cap key), the moment-id rule is `$defs.momentId.pattern`, and the fixtures are
      `fixtures/capture-overlay-title.v1/`. The test also reads `valid-alive-large` (9007199254740991),
      `valid-alive-at-cap` (108 digits, 128 characters) and `invalid-alive-zero` from that folder: the first two parse
      to `Alive`, the third to null.
- [ ] **Step 1b: Trim `TitleSignalTest`** to what the contract cannot say (null and non-prefixed titles, `alive:x`,
      `READY`, a page's own title); remove its hand-listed words now covered by `TitleContractTest`.
- [ ] **Step 2: Write failing `OverlayPolicyTest` cases** (spec §6.3, cross-check I4: only a health word proves the
      page alive): `a card word is not hearing the page` (READY heard at 0, then a `CardOn` at 29 s, then a tick at
      31 s: STALE by silence, one `overlay-stale`, exactly as with no card word); `a card word on a silent-stale page
does not make it fresh` (still STALE, and still removed at 60 s of stale); `a card word while loading changes
nothing`; `a card word on a refused page changes nothing`; `a card word between two alives changes no health`
      (alive, card-on, card-off, alive: the same state and lines as alive, alive).
- [ ] **Step 3: Run** `./gradlew test --tests '*TitleContractTest*' --tests '*TitleSignalTest*' --tests '*OverlayPolicyTest*'`
      — FAIL.
- [ ] **Step 4: Implement.** The shipped Stage A `TitleSignal.alive` (PR #81) parses the count with `toIntOrNull`, so a
      long count is no signal and `alive:0` is `Alive(0)`; this task changes both: `alive:` followed by a digit run
      matching `[1-9][0-9]*` is an alive signal whatever its length, its value never read (keep `PageSignal.Alive`'s
      field only if something reads it), and `alive:0` or a leading zero is no signal. `TitleSignal.parse` reads the
      two prefixes before `alive`; `OverlayPolicy.onSignal`
      returns `s to out(s)` for `CardOn` and `CardOff`, whatever the word. `OverlayDriver` is unchanged in this task.
- [ ] **Step 5: Run** the three tests, then `./gradlew test` — PASS. Mutate once each and watch `TitleContractTest`
      fail: the character class (allow `/`), `MAX_LENGTH` (127), a word dropped from `TitleSignal.WORDS`, one byte of the
      vendored file (from a `cp` backup, restored after), and the old `toIntOrNull` parse put back (killed by
      `valid-alive-large` and `valid-alive-at-cap`). And once more, watching `OverlayPolicyTest` fail: treat
      `CardOn` as `Alive` in `onSignal`. Restore every mutation from a `cp` backup.
- [ ] **Step 6: Commit** `feat(engine): the score page's card-on and card-off title words`.

### Task 3: `ProofPolicy` — a card's times and its one capture

**Files:**

- Create: `CORE/core/ScoreLayerPicture.kt`, `CORE/core/ProofPolicy.kt`
- Modify: `CORE/core/SessionRecord.kt` (kind `sponsor-proof`), `modules/capture-engine/src/scrub/allow-list.json`
  (`kinds`), `modules/capture-engine/src/scrub/vectors.json` if it lists kinds, `src/services/scrub.ts`
- Test: `CORE_TEST/core/ProofPolicyTest.kt`, `CORE_TEST/core/ScoreLayerPictureTest.kt`; kind counts in
  `CORE_TEST/core/ScrubParityTest.kt` (122 → 123), `src/services/scrubParity.test.ts`,
  `src/services/recordContract.test.ts`, `src/services/recordUploadPort.test.ts` (as Stage A's `2f4664f0` touched
  them; re-read each count)

**Interfaces:**

- Consumes: `ScoreSource` (Stage A); `RecordEntry`.
- Produces:

  ```kotlin
  class ScoreLayerPicture private constructor(val jpeg: ByteArray, val width: Int, val height: Int) {
    override fun toString(): String          // "ScoreLayerPicture(<n> bytes, 320x180)", never the bytes
    companion object {
      const val MAX_BYTES = 65_536; const val MAX_WIDTH = 640; const val MAX_HEIGHT = 360
      /** Called from OverlayProofReader.kt alone (Task 5's source test). Null when out of bounds or not FF D8. */
      internal fun ofScoreLayer(jpeg: ByteArray, width: Int, height: Int): ScoreLayerPicture?
    }
  }
  data class SponsorProof(
    val sid: String, val momentId: String, val capturedAtEpochMs: Long, val inVideoAtCapture: Boolean,
    val onAirMs: Long, val inVideoMs: Long, val image: ScoreLayerPicture?,
  )                                           // toString masks the image as ScoreLayerPicture does
  sealed interface ProofEvent {
    data class Held(val sid: String?, val source: ScoreSource?) : ProofEvent
    data class CardOn(val momentId: String) : ProofEvent
    data class CardOff(val momentId: String) : ProofEvent
    data class Picture(val ticket: Long, val picture: ScoreLayerPicture?, val inVideoAtCapture: Boolean, val glMs: Long?) : ProofEvent
    data object Tick : ProofEvent
  }
  /** monoMs: the core's monotonic clock; wallMs: its wall clock; inVideoTotalMs: ScoreFrames' running total (Task 5). */
  data class ProofClock(val monoMs: Long, val wallMs: Long, val inVideoTotalMs: Long)
  data class ProofOut(val capture: Long?, val ready: List<SponsorProof>, val lines: List<RecordEntry>)
  object ProofPolicy {
    const val CARD_MAX_MS = 60_000L
    const val CAPTURE_WITHIN_MS = 500L
    fun initial(): ProofState
    fun on(s: ProofState, event: ProofEvent, clock: ProofClock): Pair<ProofState, ProofOut>
  }
  ```

  `ProofState`'s fields are the implementer's: at most one open card; closed cards wait for their picture or its
  500 ms; tickets count up from 1 for the process's life.

- Rules (the spec's §6.4.1, §6.3, §6.6, §8, with the plan's calls marked):
  - A `CardOn` is ignored unless `Held` named a sid and `source == PHONE` (plan's call, Review Focus 2).
  - `CardOn(x)` with nothing open: open x at `monoMs`, keep `inVideoTotalMs` as its base and `wallMs` as
    `capturedAtEpochMs`, output `capture = next ticket`.
  - `CardOn(x)` with x open: nothing (one card, §6.6; the title contract's repeat rule): no second capture, no new
    ticket, and its on-time, `capturedAtEpochMs` and in-video base unchanged. `CardOn(y)` with x open: close x now, then open y.
  - `CardOff(x)` with x open: close x. `CardOff` of an id not open: nothing.
  - Closing: `onAirMs = min(now − on, CARD_MAX_MS)`, `inVideoMs = clamp(total − base, 0, onAirMs)`.
  - `Tick`: an open card at `CARD_MAX_MS` closes with `onAirMs` 60,000; a ticket unanswered for `CAPTURE_WITHIN_MS`
    resolves with no image and line `no-picture`.
  - `Picture(t, p, inVideo, glMs)` for a waiting ticket: line `captured` with `ms = glMs` (or `no-picture` when `p` is
    null); a late or unknown ticket is ignored.
  - `Held` with a different sid, or null: the open card closes under its own sid.
  - A stale page closes nothing (spec §6.3, §6.4.1; cross-check I4). `ProofPolicy` takes no health input at all; an
    open card stays open while the page is stale and closes only by the rules above (its `card-off`, which the page
    sends on fresh for a card that ended while stale, the next `card-on`, which is how the page's resync arrives, the 60 s cap, or a sid change). `in_video_ms` follows
    `ScoreFrames`, so it stops when `OverlayPolicy` removes the score after 60 s of stale.
  - A card is `ready` once closed and its picture resolved; `image` and `inVideoAtCapture` come from the picture
    (`false` with none).

- [ ] **Step 1: Write failing `ScoreLayerPictureTest`**: `accepts FF D8 at 320x180`; `refuses 65,537 bytes`;
      `refuses 641 wide`, `refuses 361 high`; `refuses a PNG header`; `refuses empty`; `toString holds no byte`
      (a picture whose bytes spell `SECRET` prints no `SECRET`); `the constructor is private` (reflection:
      `ScoreLayerPicture::class.constructors.all { it.visibility == KVisibility.PRIVATE }`).
- [ ] **Step 2: Write failing `ProofPolicyTest`**, one test per rule above, named by it, plus:
      `on, off: one proof with its times` (on at 1,000 with total 0, off at 9,000 with total 8,000: `onAirMs` 8,000,
      `inVideoMs` 8,000); `score removed mid-card: in-video stops` (total 3,000 at off: `inVideoMs` 3,000);
      `wholly removed: in-video 0`; `in-video never exceeds on-air` (total 70,000 over an 8 s card → 8,000);
      `off before the picture: ready only once the picture comes`; `the 500 ms bound gives a proof with no image and its
times`; `server source: a card makes nothing`; `no sid: a card makes nothing`; `court next match: the old card
closes under the old sid, the new card opens under the new`; `broadcast end closes the card`;
      `a correction keeps the id: a repeated card-on is one card`; `a repeat card-on makes no second capture and
restarts no times` (on at 1,000, repeat at 5,000, off at 9,000: one `capture`, `onAirMs` 8,000, `capturedAtEpochMs`
      the first card-on's); `a card that ended while stale closes at the card-off sent on fresh` (card-on, stale,
      `card-off` at fresh: closed at that word, not at 60 s); `tickets count up and are never reused`;
      stale (cross-check I4): `a stale period closes nothing` (card-on, 40 s with no word, the card still open, no
      proof ready); `card-off lost while stale: the card closes at 60 s` (`onAirMs` 60,000, `inVideoMs` the total's
      growth, which stopped at the removal); `the resync card-on for the open id is one card`; `the resync card-on for
a new id closes the old under its own times and opens the new with its own capture`; order (cross-check I3):
      `a card-off for a card never opened changes nothing`, `a card-on with no card-off before it closes the open card
first`.
- [ ] **Step 3: Run** `./gradlew test --tests '*ProofPolicyTest*' --tests '*ScoreLayerPictureTest*'` — FAIL.
- [ ] **Step 4: Implement** both files and register the kind `sponsor-proof` (core `SessionRecord`, the allow-list's
      `kinds` with a description naming its four results' sources and "never the moment, sid, URL, tok or picture", and
      `scrub.ts`).
- [ ] **Step 5: Run** core `./gradlew test` and
      `pnpm vitest run src/services/scrubParity.test.ts src/services/recordContract.test.ts src/services/recordUploadPort.test.ts --reporter=json --outputFile=$SCRATCH/r.json`
      — PASS. Mutate once each: the `source == PHONE` guard, the `onAirMs` clamp, the in-video clamp, and the repeat rule
      (make `CardOn(x)` with x open close x and reopen it); each kills a test.
- [ ] **Step 6: Commit** `feat(engine): ProofPolicy times a sponsor card and asks for its one capture`.

### Task 4: `ProofQueue` — when a proof is posted, retried or dropped

**Files:**

- Create: `CORE/core/ProofQueue.kt`
- Modify: `CORE/adapter/Bodies.kt` (`sponsorProofBody`), `CORE/adapter/Http.kt` (`HttpRequests.sponsorProof`)
- Test: `CORE_TEST/core/ProofQueueTest.kt`, `CORE_TEST/adapter/BodiesTest.kt`

**Interfaces:**

- Consumes: `SponsorProof`, `ScoreLayerPicture` (Task 3); `ProofAnswer` (Task 1); `SnapshotState`, `DegradeReason`;
  `OverlayPolicy.BACKOFF_MS`.
- Produces:
  ```kotlin
  enum class Uplink { CLEAR, BUSY, GONE }
  object Uplinks {
    /** GONE with no pairing; BUSY while a broadcast is held and its state is anything but Publishing, or Degraded
     *  with FELL_BACK_TO_RTMPS alone (plan's call, Review Focus 1); CLEAR otherwise. */
    fun of(paired: Boolean, holdsBroadcast: Boolean, state: SnapshotState?): Uplink
  }
  data class QueueOut(val post: SponsorProof?, val lines: List<RecordEntry>)
  object ProofQueue {
    const val MAX_HELD = 16
    const val LATE_MS = 1_800_000L
    fun initial(): QueueState
    fun add(q: QueueState, proof: SponsorProof, nowMs: Long): Pair<QueueState, QueueOut>
    fun tick(q: QueueState, uplink: Uplink, heldSid: String?, nowMs: Long): Pair<QueueState, QueueOut>
    fun answered(q: QueueState, answer: ProofAnswer, nowMs: Long): Pair<QueueState, QueueOut>
  }
  // Bodies / HttpRequests
  fun sponsorProofBody(proof: SponsorProof): String     // the contract's keys exactly; image standard base64 with NO_WRAP (a line break is refused) or null; capturedAt ISO-8601 UTC
  fun sponsorProof(url: String, bearer: String, body: String): HttpRequest   // POST, as scoringLink
  ```
- Rules: one in flight; a post only on `CLEAR`; `GONE` drops all (`dropped`, `reason: unpaired`); a 17th proof drops
  the oldest not in flight (`full`); a proof whose sid is no longer held is dropped `LATE_MS` after the first tick
  that found it not held (`late`); `Stored` → `sent`, `Resent` → `resent`, `Refused(s)` → `refused`, `status: s`;
  `Retry` waits `BACKOFF_MS` by attempt (the last for every later one), a 429 the larger of `retryAfterS` and that;
  an answer with nothing in flight is ignored.

- [ ] **Step 1: Write failing `ProofQueueTest`**, one test per rule, plus: `fell back alone is clear` (Degraded with
      `[FELL_BACK_TO_RTMPS]` → CLEAR); `fell back and poor uplink is busy`; `reconnecting is busy`; `arming is busy`;
      `paired after the broadcast is clear`; `held while busy, posted at the first clear tick`; `airplane mode: two
proofs wait through ten retries and both go when the network returns` (Retry ×10 then Stored ×2: two `sent`);
      `a retry never posts before its wait`; `a 429 with Retry-After 45 waits 45 s, not 2 s`; `one in flight: a second
clear tick posts nothing until answered`.
- [ ] **Step 2: Write failing `BodiesTest` cases**: `sponsor proof body is each request vector the contract accepts`
      (build from each valid `requests` row and compare as JSON), `a null image writes null`, `a 40 KiB image encodes with no line break`, `the body never holds the
tok`, `capturedAt is UTC with milliseconds`.
- [ ] **Step 3: Run** `./gradlew test --tests '*ProofQueueTest*' --tests '*BodiesTest*'` — FAIL.
- [ ] **Step 4: Implement** the queue, `Uplinks.of`, the body writer (`java.util.Base64`, no wrapping) and the request.
- [ ] **Step 5: Run** core `./gradlew test` — PASS. Mutate once each: the fell-back exception, the 429 max, the late
      bound, the one-in-flight guard.
- [ ] **Step 6: Commit** `feat(engine): ProofQueue holds, retries and drops sponsor proofs`.

### Task 5: The score-layer reader on the GL thread, and the privacy guard

**Files:**

- Create: `CORE/core/ScoreFrames.kt`, `GLUE/overlay/OverlayProofReader.kt`
- Modify: `GLUE/overlay/OverlayProcessor.kt` (`onFrameAvailable` ~:336, `startOverlay` / `stopOverlay`; constructor),
  `GLUE/overlay/OverlayProcessorFactory.kt` (passes the frames and the answer), `GLUE/overlay/PairingOverlay.kt` (owns
  one `ScoreFrames`), `GLUE/capture/StreamerAdapter.kt:133`
- Test: `CORE_TEST/core/ScoreFramesTest.kt`, `CORE_TEST/adapter/ProofSourceGuardTest.kt`

**Interfaces:**

- Consumes: `ScoreLayerPicture.ofScoreLayer` (Task 3); `OverlayLayer`, `OverlayTargets` (Stage A).
- Produces:
  ```kotlin
  // core, pure; GL thread writes, any thread reads
  class ScoreFrames {
    fun ask(ticket: Long)                                  // scheduler: capture on the next frame with a picture
    /** GL thread, once a camera frame. Adds the interval since the last frame with a picture to the in-video total
     *  when [inVideo] (capped at MAX_GAP_MS = 100: a stalled camera put nothing in the video). Returns the ticket to
     *  capture on this frame, taken once, only when [hasPicture]; a processor with no picture never takes it. */
    fun frame(nowMs: Long, hasPicture: Boolean, inVideo: Boolean): Long?
    fun inVideoTotalMs(): Long                             // volatile read
  }
  // glue
  internal class OverlayProofReader(answer: (ticket: Long, picture: ScoreLayerPicture?, inVideo: Boolean, glMs: Long?) -> Unit) {
    fun start()                                            // GL thread, context current
    fun capture(ticket: Long, layer: OverlayLayer, inVideo: Boolean)   // GL thread
    fun release()                                          // GL thread
  }
  ```
- Reader (spec §4 approach 1, §6.4.3, §9.3): `ImageReader` 320 × 180, `PixelFormat.RGBA_8888`, `maxImages` 2, its
  own `HandlerThread`; an EGL window surface over its `Surface` on the current display and context (config by the
  current context's `EGL_CONFIG_ID`). `capture`: if a capture is in flight, answer `(ticket, null, inVideo, null)` at
  once; else save the current draw and read surfaces and the viewport, make the proof surface current, viewport
  320 × 180, clear to (0, 0, 0, 0), `layer.draw()`, `eglSwapBuffers`, restore all three, time it. On the reader
  thread: `acquireLatestImage`, copy the plane honouring `rowStride`, close the image, composite premultiplied RGBA
  over `#808080`, `Bitmap.compress(JPEG, 80)`, `ScoreLayerPicture.ofScoreLayer(bytes, 320, 180)`, answer. Any throw
  answers null and clears the in-flight flag. No EXIF, no file.
- Processor: after the encoder loop, `frames.frame(uptimeMs, hasPicture = quad != null, inVideo = quad != null &&
frameTargets.drawsOn(ENCODER) && any output isStreaming())`; a returned ticket → `proofReader.capture(ticket, layer,
inVideo)`. The reader is made in `startOverlay` after the layer, released in `stopOverlay`; a reader that fails to
  start leaves no reader, and every ticket then times out in the policy (unproven). Each `Changed by Seazn` note
  names the change.
- `ProofSourceGuardTest` (§9.4; reads `System.getProperty("capture.glue")`, and core's own `src/main` by path):
  - in `OverlayProofReader.kt` and `ScoreLayerPicture.kt` alone, none of `takeSnapshot`, `snapshot(`,
    `glReadPixels`, `PixelCopy`, `MediaProjection`, `SurfaceOutput`, `SurfaceTexture`, `OverlayRenderer`,
    `surfaceOutputs`, `viewfinder`, `GalleryPhoto`;
  - `ScoreLayerPicture.ofScoreLayer` is called in no main source file but `OverlayProofReader.kt` (all of `GLUE`
    and `CORE`);
  - `ScoreLayerPicture`'s constructor is declared `private constructor`;
  - `modules/capture-engine/android/src/main/AndroidManifest.xml` and `app.json` name no
    `FOREGROUND_SERVICE_MEDIA_PROJECTION`.
    It does not read Take photo's files. `ofScoreLayer` is `internal` in core and still callable from the glue: the
    glue module compiles core's sources into itself (`build.gradle:44`), so the call-site scan, not visibility, is what
    keeps it to the reader. The spec's "only factory inside `OverlayProofReader`" cannot be literal across the two
    source sets; this is its equivalent.

- [ ] **Step 1: Write failing `ScoreFramesTest`**: `a ticket is taken once`; `no picture: the ticket stays for a
frame that has one` (Review Focus 5: `frame(t, false, false)` → null, then `frame(t, true, true)` → the ticket);
      `in-video adds frame intervals`; `a 2 s camera stall adds 100`; `out of video adds nothing`; `frames with no
picture neither add nor move the clock's last frame`; `a new ask replaces an untaken one`.
- [ ] **Step 2: Write failing `ProofSourceGuardTest`** as above.
- [ ] **Step 3: Run** `./gradlew test --tests '*ScoreFramesTest*' --tests '*ProofSourceGuardTest*'` — FAIL (the guard
      fails on the missing reader file).
- [ ] **Step 4: Implement** `ScoreFrames`, the reader and the processor, factory, `PairingOverlay` and
      `StreamerAdapter` wiring. `PairingOverlay` exposes `scoreFrames` and an `answer` it forwards later (Task 6); until
      then it drops answers.
- [ ] **Step 5: Run** the core suite — PASS. Mutate once per forbidden name (add it to the reader's code) and once for
      the constructor's `private`; each fails the test. Restore from a `cp` backup.
- [ ] **Step 6: Build** the Android compile from Global Constraints — `EXIT=0`; `package.json` restored.
- [ ] **Step 7: Commit** `feat(engine): read back the score layer alone for a sponsor proof, off the GL thread`.

### Task 6: `ProofDriver` — the session runs the proof

**Files:**

- Create: `CORE/adapter/ProofDriver.kt`, `CORE/core/ScoreLayerReader.kt`
- Modify: `CORE/adapter/Platform.kt` (port), `CORE/adapter/BridgeCore.kt` (`overlaySignal` ~:241, `published` ~:542,
  the pairing's release, a new `scoreLayerPicture`), `CORE/adapter/OverlayDriver.kt` (`fun serves(epoch: Long):
Boolean`), `GLUE/AndroidPlatform.kt`, `GLUE/EngineHost.kt:107`, `GLUE/overlay/PairingOverlay.kt`;
  `modules/capture-engine/android/core/host/src/main/kotlin/**/ScriptedPlatform.kt` (no-op reader)
- Modify (docs): `AGENTS.md` §2 (native owns the sponsor proof upload, as it owns the beat; not a bridge call) and §7
  (the phone may read back only the score layer, in native, for a sponsor proof); Stage A spec
  `docs/superpowers/specs/2026-11-29-stage-a-phone-overlay-design.md` decision 5 and §6.1 items 3–4 marked superseded
  by the sponsor airtime design (spec §14)
- Test: `CORE_TEST/adapter/BridgeCoreProofTest.kt` (new), `CORE_TEST/adapter/RecordingPlatform.kt`,
  `CORE_TEST/adapter/BridgeCoreTestKit.kt`

**Interfaces:**

- Consumes: everything above.
- Produces:
  ```kotlin
  // core port
  interface ScoreLayerReader {
    fun read(ticket: Long)          // scheduler thread; must return at once
    fun inVideoTotalMs(): Long      // any thread
  }
  // Platform gains
  val scoreLayer: ScoreLayerReader
  // BridgeCore gains, from any thread
  fun scoreLayerPicture(ticket: Long, picture: ScoreLayerPicture?, inVideo: Boolean, glMs: Long?)
  // adapter
  internal class ProofDriver(
    private val reader: ScoreLayerReader,
    private val log: (RecordEntry) -> Unit,
    private val post: (SponsorProof, (ProofAnswer) -> Unit) -> Unit,
  ) {
    fun card(signal: PageSignal, nowMs: Long, wallMs: Long)          // CardOn / CardOff only
    fun picture(ticket: Long, picture: ScoreLayerPicture?, inVideo: Boolean, glMs: Long?, nowMs: Long, wallMs: Long)
    fun publish(phase: Phase, state: SnapshotState?, nowMs: Long, wallMs: Long)  // Held + Tick + queue tick
    fun release()                                                     // the pairing's end: drop all
  }
  ```
- Wiring: `overlaySignal` hands a card word to `ProofDriver.card` only when `overlay.serves(epoch)` (a released or
  replaced page's word is no card), after `OverlayDriver.signal`. `publish` feeds `Held(phase.heldSid,
phase.session?.config?.scoreOverlay?.source)` and `Tick`, then `ProofQueue.tick(Uplinks.of(...))`. `post` is
  `ask({ HttpRequests.sponsorProof("${request.codeUrl}/sponsor-proofs", pairing.token, Bodies.sponsorProofBody(p)) })`,
  the answer read by `HttpAnswers.sponsorProof` and dropped when `engine.phase.pairing?.request !== request` (as
  `scoringAnswered` does). Every driver call runs inside a wrapper like `overlaid`, so a throw is a record line and
  never reaches `failed`. `PairingOverlay` implements `ScoreLayerReader` over its `ScoreFrames`, and its reader answer
  calls `core.scoreLayerPicture`.

- [ ] **Step 1: Write failing `BridgeCoreProofTest`** with a fake `ScoreLayerReader` in `RecordingPlatform` that
      answers a picture, answers null, or never answers:
      `a card on a phone broadcast posts one proof to the code's sponsor-proofs URL under the tok`;
      `the request body is the contract's and holds no tok`; `a null picture still posts its times`;
      `a reader that never answers posts with no image after 500 ms`; `a card word from a replaced page makes nothing`;
      `a degraded broadcast holds the proof and the first clear publish sends it`;
      `an answer after unpair is dropped and writes no sent line` (Review Focus 4);
      `a re-pair starts with an empty queue`; `the snapshot has no proof field` (recursively, no key containing `proof`,
      `sponsor` or `moment`); `no record line holds the tok, the URL, the moment id or the image bytes`
      (scan every line written in the test run); `nothing of a proof is written to the private store` (process death
      loses it: unproven, §8); `a throw inside the driver writes a line and the pairing stays`.
- [ ] **Step 2: Run** `./gradlew test --tests '*BridgeCoreProofTest*'` — FAIL.
- [ ] **Step 3: Implement** the driver, the port, `BridgeCore` and the glue wiring; amend AGENTS.md §2 and §7 and the
      Stage A spec as listed, each with "(sponsor airtime design, 2026-11-30)".
- [ ] **Step 4: Run** `./gradlew test :host:test` — PASS, counts read; the JS suites that pin the snapshot:
      `pnpm vitest run modules/capture-engine/src/snapshotWire.test.ts modules/capture-engine/src/snapshotVocabulary.test.ts modules/capture-engine/src/FakeCaptureEngine.test.ts --reporter=json --outputFile=$SCRATCH/r.json`
      — `numFailedTests` 0 with no edit to them (the fake engine is unchanged, §10).
- [ ] **Step 5: Build** the Android compile — `EXIT=0`. `pnpm prettier --check AGENTS.md
docs/superpowers/specs/2026-11-29-stage-a-phone-overlay-design.md` — clean.
- [ ] **Step 6: Commit** `feat(engine): the session captures and uploads a sponsor proof per card`.

### Task 7: Device check (owner's hands where marked)

**Files:**

- Modify: `_FINDINGS.device.md` (the next free N id: **confirm at write time**), with each item's result and the
  screenshots' paths; crop the status bar; delete anything personal (a notification's content, another app, a face)
  rather than archive it (AGENTS §13).

Prerequisites: the web half on staging with a sponsor card on a test fixture, its proof route live; a local build
(`pnpm expo prebuild -p android --no-install`, then `./gradlew assembleDebug -PreactNativeArchitectures=arm64-v8a`,
installed with `adb`; `package.json` restored); two Android models; the staging report open on a laptop. YouTube
runs are batched into one run of at least 10 minutes (owner's rule).

- [ ] **Step 1 (owner's hands): proof matches air, both cameras.** Pair to the staging stream code, Go live, show a
      card with the back camera, then switch to the front camera and show another. Report shows both proven; each
      picture equals the card as YouTube showed it, the same way round, no camera pixel.
- [ ] **Step 2 (owner's hands): a notification.** During a card, the owner sends a message to the phone so its
      notification shows. The proof holds no part of it.
- [ ] **Step 3 (owner's hands): the keyboard.** Over the stream, open another app and raise its keyboard during a
      card. The proof holds no keyboard and no other app.
- [ ] **Step 4 (owner's hands): this app's own UI.** During a card: Take photo (its confirmation shows), and the Remote
      scoring panel open. The proof holds neither, nor the viewfinder or the controls.
- [ ] **Step 5: stale removal.** Make the page stale (staging's stale switch, or block the page's host) for over 60 s
      while a card is on air. While stale the record shows no `captured` line for a new card (no card words). After
      the 60 s removal, `inVideoMs` stops; a card wholly inside the removal reads **not in video**, credited 0, and a
      card that started before the stale period is credited no more than the page's reported span.
- [ ] **Step 6 (owner's hands): airplane mode.** Airplane mode on for two cards, then off. Both proofs arrive (record
      shows two `sent`) and read proven. Note whether reconnect time counted against `inVideoMs` (§13's open item).
- [ ] **Step 7: title coalescing.** A carousel of back-to-back cards for 10 minutes. Every showing in the report has
      its proof; count `captured` lines against showings.
- [ ] **Step 8: GL cost and heat.** A full match on the busiest sponsor setting, on both models: the record's
      `videoFps` stays at 29 or more; each `captured` line's `ms` recorded (target under 1); the thermal lines noted;
      no animation was changed.
- [ ] **Step 9:** Record every result, with what the screen showed, in `_FINDINGS.device.md`; open a finding for any
      miss. Commit `docs(findings): sponsor airtime device check`.

---

## Not in this plan

The web half (the page's report, the airing route, the credited view, the proof route, the report UI, the privacy
notice and its owner approval); iOS; moving the phone key out of the URL query (decision 7); a proof for the
scoreboard itself; backfill.
