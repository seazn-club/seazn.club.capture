# Focus edges: encoder events off main, one sound clock — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop Cloudflare dropping segments at a lock, unlock or Home by moving the encoders' callbacks off the main looper and stamping every audio buffer with its first sample's time, filling mic gaps with silence.

**Architecture:** Two adapters at StreamPack 3.2.1's own seams in `StreamerAdapter.build`: an `IDispatcherProvider` of ours whose encoder dispatchers run on `HandlerThread` loopers, and an `IAudioSourceInternal` of ours over `AudioRecord`. The timing rule is a pure class in `core`, JVM-tested.

**Tech Stack:** Kotlin, Android `MediaCodec`/`AudioRecord`, StreamPack 3.2.1, kotlinx.coroutines, JUnit (core module).

**Spec:** `docs/superpowers/specs/2026-12-02-focus-edge-av-design.md`

## Global Constraints

- StreamPack stays 3.2.1; no fork, no reflection into its private fields.
- Mic: `MediaRecorder.AudioSource.CAMCORDER`, no StreamPack effects (spec 2026-11-24-capture-tuning §3.1); 48 kHz, stereo, PCM 16-bit (`StreamerAdapter.AUDIO`).
- Audio clock: `AudioTimestamp.TIMEBASE_MONOTONIC`; stamps in µs, same base as StreamPack's `TimeUtils.currentTime`.
- First-sample time: `t_first = nanoTime − (framePosition − framesReadBefore) × 1e9 / 48000`.
- Gap fill threshold: `max(1.5 × buffer duration, 30 ms)`; never fill a gap > 2 000 ms.
- Record: `audio-gap` at most once a minute with `filledMs` and `count`; never a credential or URL in a line.
- Thread priorities stay `THREAD_PRIORITY_AUDIO` / `THREAD_PRIORITY_VIDEO` (stall fix A).
- AGENTS §2: native owns the session; no JS, snapshot or contract change.
- Local builds only, arm64 only; revert `package.json` after prebuild.

## Review Focus

1. Match sound on/off and the speech path ([speech] in `StreamerAdapter`), the audio meter (`PcmPeak`) and `MicSilenceWatch` keep working with our source — they may read StreamPack's source today.
2. Stop, rebuild of the screen, reconnect and a second broadcast in the same pairing: our `HandlerThread`s and `AudioRecord` are released once, never leaked or double-released.
3. `AudioRecord.getTimestamp` failing for the first buffers after start (common): stamps still advance from the fallback, not the wall clock.
4. A record kind the capture-record contract does not allow: check the vendored contract before adding `audio-gap`/`encoder-thread`; if it refuses unknown kinds, log instead.
5. A permission-denied or busy mic: same failure path as StreamPack's source today.

---

### Task 1: `AudioClock`, the pure stamp-and-gap rule

**Files:**
- Create: `modules/capture-engine/android/core/src/main/kotlin/com/seazn/capture/engine/adapter/AudioClock.kt`
- Test: `modules/capture-engine/android/core/src/test/kotlin/com/seazn/capture/engine/adapter/AudioClockTest.kt`

**Interfaces:**
- Produces: `class AudioClock(sampleRate: Int, bytesPerFrame: Int)` with
  `fun next(read: Int, stamp: Stamp?): Next` where `data class Stamp(val nanoTime: Long, val framePosition: Long)`,
  `sealed interface Next { data class Real(val ptsUs: Long) ; data class SilenceFirst(val silentPtsUs: List<Long>, val ptsUs: Long) }`,
  and `fun gapReport(nowMs: Long): GapReport?` (`data class GapReport(val filledMs: Long, val count: Int)`, at most once per 60 000 ms, null when nothing filled since the last).

- [ ] **Step 1: Write failing tests** (`AudioClockTest`):
  `stampsTheFirstSampleNotTheNewest` (framePosition 9 600 ahead of 4 800 read → pts 100 ms before nanoTime);
  `backlogDoesNotShiftLaterStamps` (consecutive buffers stamp exactly one buffer duration apart while framePosition runs ahead);
  `fallsBackToPreviousEndWhenNoTimestamp` (stamp null → previous pts + duration);
  `neverGoesBackwards`;
  `fillsAGapWithSilenceStampedFromThePreviousEnd` (400 ms gap, 20 ms buffers → 20 silent stamps from previous end);
  `doesNotFillAGapOverTwoSeconds`;
  `smallJitterIsNotAGap` (< threshold);
  `reportsAtMostOnceAMinute`.
- [ ] **Step 2: Run** `cd modules/capture-engine/android/core && ./gradlew test --tests '*AudioClockTest*'` — FAIL (unresolved).
- [ ] **Step 3: Implement `AudioClock`** per the Global Constraints formula; pure Kotlin, no android imports.
- [ ] **Step 4: Run** the same command — PASS; then `cd modules/capture-engine/android/core && ./gradlew test` — all pass, counts recorded.
- [ ] **Step 5: Commit** `feat(engine): AudioClock, first-sample audio stamps and silence for mic gaps`.

### Task 2: our mic source, wired

**Files:**
- Create: `modules/capture-engine/android/src/main/java/com/seazn/capture/engine/capture/ClockedMicSource.kt`
- Modify: `modules/capture-engine/android/src/main/java/com/seazn/capture/engine/capture/StreamerAdapter.kt:297` (and wherever the meter/speech read the mic)
- Test: JVM test for any extracted pure piece; device proof otherwise.

**Interfaces:**
- Consumes: `AudioClock` (Task 1).
- Produces: `ClockedMicSource.Factory : IAudioSource.Factory`, CAMCORDER, no effects; `fillAudioFrame` returns `AudioClock`'s stamps, serving queued silent buffers before the real one; `audio-gap` record line via the adapter's record path (Review Focus 4).

- [ ] **Step 1:** Read StreamPack's `AudioRecordSource`/`MicrophoneSourceFactory` (javap from the gradle cache, `streampack-core-3.2.1-runtime.jar`) and list every member `IAudioSourceInternal` requires and what our code reads from the current source (meter, speech, silence watch). Write the list in the report.
- [ ] **Step 2:** Implement `ClockedMicSource` matching StreamPack's behaviour except the stamp and the silence.
- [ ] **Step 3:** Wire it at `StreamerAdapter.kt:297`; keep meter, speech and match sound working (Review Focus 1, 2, 5).
- [ ] **Step 4:** core tests (`cd modules/capture-engine/android/core && ./gradlew test`) and the app module's Kotlin compile (from `android/`, which a prebuild makes: the engine module's `compileReleaseKotlin` with `-PreactNativeArchitectures=arm64-v8a`; module name from `android/settings.gradle`) pass.
- [ ] **Step 5: Commit** `feat(engine): a mic source of ours that stamps each buffer's first sample`.

### Task 3: encoder callbacks on their own loopers

**Files:**
- Create: `modules/capture-engine/android/src/main/java/com/seazn/capture/engine/capture/LooperDispatchers.kt`
- Modify: `StreamerAdapter.kt:642-643` (`MEDIA_DISPATCHERS`)

**Interfaces:**
- Produces: `class LooperDispatchers(audioPriority: Int, videoPriority: Int) : IDispatcherProvider` delegating to StreamPack's `DispatcherProvider` for everything but the encoder dispatchers, which run on `HandlerThread`s (`Handler(looper).asCoroutineDispatcher()`); `close()` quits them, called where the streamer is released.

- [ ] **Step 1:** javap: find where `MediaCodec.createByCodecName`/`createEncoderByType` is called and on which dispatcher (`createAudioDispatcher`/`createVideoDispatcher`/`default`). The codec's event looper is the creating thread's looper; only a dispatcher with a looper moves the callbacks. Record the call chain in the report. If codecs are not made on a dispatcher we provide, stop and report BLOCKED with the chain.
- [ ] **Step 2:** Implement `LooperDispatchers`; keep stall fix A's priorities and thread names.
- [ ] **Step 3:** Log once per broadcast the callback threads (`encoder-thread {video, audio}` record line if the contract allows, else logcat) from the first output callback seen by our sink.
- [ ] **Step 4:** The same two commands as Task 2 Step 4 pass.
- [ ] **Step 5: Commit** `fix(engine): encoder callbacks on their own loopers, never main (N66)`.

### Task 4: record it

**Files:** `_FINDINGS.device.md` (`### N66 —` heading, like N65; the trace's evidence and this fix, device round pending), `AGENTS.md` §8 one line under the regulator bullet.

- [ ] **Step 1:** Write N66 from the spec's "What the trace proved"; the round's result is added after the device round.
- [ ] **Step 2:** `pnpm prettier --check` on both files passes.
- [ ] **Step 3: Commit** `docs: N66, focus edges (encoder looper, audio clock)`.
