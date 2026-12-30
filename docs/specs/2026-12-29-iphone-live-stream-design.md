# iPhone: Live Stream — design

Date: 2026-12-29. Status: **approved by the owner, 2026-12-29. Only the throwaway test is built.**

The owner decided (2026-12-29): build it ("Just want to build"); approach A, the rules shared with Android in
Kotlin and the camera side in Swift ("A", then "yes" to Kotlin for the rules). Everything marked **(controller)** is
a recommendation the owner has not ruled on, and can be overturned.

## 1. Intent

An iPhone streams a match exactly as an Android phone does: same stream and court codes, same screens, same
picture and score for viewers. The Live Stream tile stops saying "Coming soon" on iPhone.

No reason beyond wanting it built was given, so this design aims for parity and adds no iPhone-only feature
**(controller)**.

## 2. Goals, non-goals, anti-goals

**Goals**

- Every Live Stream behaviour in AGENTS §1, §6 and §7, on iPhone, except the differences in §6 below.
- One copy of the session rules. A fix to reconnecting, bitrate or pairing reaches both phones.
- The score is in the viewers' video, drawn from the web's own page (AGENTS §7).
- Android behaves as it did before the rules moved.

**Non-goals:** iPad; HDMI cameras; 1080p or 60 fps; lens switching; picture in picture; the overlay redesign; push
alerts; any iPhone-only screen.

**It has failed if:** the phone draws a score of its own; two copies of the rules exist; a score-page fault stops the
broadcast; an Android stream gets worse; or an operator is not told that locking the iPhone stops the picture.

## 3. What exists

| Part                                         | State                                                                                                 |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Screens, holds, words, theme                 | Shared TypeScript; already run on iPhone                                                              |
| `capabilities.liveStream`                    | `false` where no engine is wired. An iOS engine turns the tile, Settings and routes on                |
| Rules: `modules/capture-engine/android/core` | 15,463 lines of Kotlin, 48,850 lines of tests, no Android import. 37 files use Java or JVM-only calls |
| What the rules ask of a phone                | One interface, `Platform`, plus the store, clock and scheduler                                        |
| Camera side on Android                       | 10,849 lines of Kotlin on StreamPack; none of it can move                                             |
| Camera taken away mid-stream                 | Already in the rules: slate on, camera reopened, slate off (`CameraState`, `Command.Slate`)           |

HaishinKit 2.3.3 (BSD-3, released 2026-11-30) needs iOS 15 and Xcode 26; the app's floor is iOS 16.4. Its own report
shows SRT and RTMPS reaching Cloudflare Stream, measured from a Mac in short runs. An iPhone is unproven.

## 4. Approaches

- **A. Share the rules through Kotlin Multiplatform; write the camera side in Swift (the owner's pick).** One copy of
  what real matches taught us, with its tests. Cost: the JVM calls need shared versions, Android is retested, builds
  grow, and crashes inside the shared part are harder to read.
- **B. Rewrite the rules in Swift.** Simpler tools; every later fix is made and tested twice. **This is the fallback
  if the spike shows sharing does not work.**
- **C. HaishinKit's own reconnect and bitrate control.** Least code; loses the protection built for bad networks.

## 5. Design

### 5.1 The parts

```
TypeScript   screens, hooks, engine port              unchanged
Swift        CaptureEngineModule                      same names, events and three answering calls as Android
Kotlin       the rules (SeaznCore.xcframework)        shared with Android
Swift        IosPlatform: Capture, Transport, ScoreLayer, Watch, Store, Http, Nudges
Package      HaishinKit, SRTHaishinKit, RTMPHaishinKit, pinned to exactly 2.3.3
```

- JavaScript sees no difference: same intents, ~1 Hz snapshot, `takePhoto`, `scoringLink` and `readRecord` (AGENTS §2).
- `IosPlatform` implements the existing `Platform` interface. A change to that interface is a change for both phones.
- Swift holds no rule. If Swift has to decide something about the session, the decision belongs in the core.
- No HaishinKit type crosses out of `Capture`, `Transport` and `ScoreLayer`, so the package can be replaced.

### 5.2 Sharing the rules

- The core becomes a Kotlin Multiplatform module with `commonMain`, `jvmMain` and `iosMain`. Kotlin stays at or below
  the version the app compiles with.
- Logic files move verbatim. Only JVM calls change, each behind a small shared replacement: locks and volatile fields,
  atomics, clocks, base64, URL parsing and encoding, byte buffers, SHA digest, the record file.
- `synchronized` is the risky one: 59 uses, and iOS needs a lock that can be re-entered in the same way.
- The existing tests run unchanged on the JVM; those free of JVM test tools also run on iOS in CI.
- **Android ships on the moved core first, as its own release, before iPhone uses it (controller).** Then a fault from
  the move is not confused with a fault in the iPhone work.

### 5.3 Camera, sound, encoding

- Main back camera, 720p30, H.264, 3000k ceiling, AAC; the same values as Android, read from the core.
- No B-frames, the same keyframe interval as Android, and HaishinKit's own bitrate strategy off: `BitrateRegulator`
  decides and Swift sets the encoder.
- Zoom, drag, tap to focus, match sound, the level meter and the landscape side follow AGENTS §6 and §9. Constant
  bitrate is offered only if the spike shows iOS honours it; otherwise the row is hidden **(controller)**.
- Heat: iOS gives four states, not Android's levels. Serious maps to ladder step 1 and critical to step 2; step 3 is
  not reported. Heat is recorded and never removes the score **(controller)**.

### 5.4 Sending

- SRT first, RTMPS as the backup, chosen by the core. SRT options must match Android's, including the drain on Stop.
- Stats for `LinkCounters` come from libsrt through HaishinKit. A counter iOS cannot supply is `null`, never zero.

### 5.5 The score in the video

iOS has no virtual display. The page is photographed into a picture that is drawn over each video frame.

- HaishinKit's `WebViewScreenObject` does this at 1 to 30 pictures a second. **We write our own version of it
  (controller)**, because theirs does not expose the page's title, which is how the page reports `ready`, `alive`,
  `stale` and `fresh`, and it allows any web address.
- Ours loads only the Seazn host over https, blocks navigation and dialogs, and never logs the address.
- `OverlayPolicy` in the core keeps every timing and every decision.
- The picture is retaken at up to 30 a second. Animations are never cut to save heat (owner, 2026-11-28).
- The sponsor proof is a small copy of that same picture, so no camera pixel can be in it.
- If the page fails, the camera keeps streaming without a score and the operator is told.

**If the spike shows this is choppy or hot, that comes back to the owner before anything else is built.** Stage A
decision 20 (an iPhone sends no score) stands until this works, and is replaced by it.

## 6. What is different on iPhone

| Situation                                        | Android                                      | iPhone                                                                                                              |
| ------------------------------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Phone locks or the app leaves the screen, on air | Keeps streaming                              | iOS stops the camera. Holding picture if iOS lets us keep sending, else a gap; the camera returns when the app does |
| Paired and waiting, phone locked                 | Remote Go live works                         | It does not. The app must be open and unlocked                                                                      |
| Reaching the operator                            | Persistent notification with Forget or Leave | A local notification: "Open Seazn to keep streaming". No Forget or Leave on it                                      |
| Incoming call                                    | Slate if the camera is taken                 | Same rules; sound stops too                                                                                         |
| Settings, battery row                            | Shown                                        | Hidden, as today                                                                                                    |

- The screen never sleeps while Live Stream is open. Waiting still dims after 30 s (AGENTS §9).
- Before the first Go live on iPhone, one line says: "Keep this screen open. Locking the phone stops the picture."
  It then stays available as a routine status line **(controller)**.
- The web's console shows Go live for a phone it hears from. A locked iPhone stops reporting, so it reads as offline,
  which is true.
- New permission requests: camera, microphone, and notifications, asked for at pairing. The audio background mode is
  added only if the spike shows it keeps the broadcast alive, since App Review will question it.

## 7. Order

1. **Spike (throwaway, needs a real iPhone).** Exit questions, each answered with evidence:
   - camera to Cloudflare staging over SRT, then RTMPS, playable by a viewer
   - the live score page in the video: smoothness, sharpness and heat over 30 minutes
   - a small piece of the core, with its locks, called from Swift in the built app
   - what happens to sending when the phone locks, with and without the audio background mode
2. **Rules shared.** Android on the moved core: full tests, a device round on the OnePlus, its own release.
3. **iPhone engine.** Pair, Go live, Stop, reconnect, backup link, record.
4. **Score, sponsor proof, court codes, remote Go live.**
5. **Lifecycle and polish.** Lock, calls, heat, Settings, permissions, VoiceOver labels.
6. **Proof, then on.** A full-length match on a real iPhone, then the tile opens.

Each step from 2 gets its own plan and pull request. The tile says "Coming soon" until step 6.

## 8. Testing

- Rules: the shared tests, on the JVM and on iOS.
- Swift: unit tests for mapping (heat, counters, camera events); the fake engine still drives every screen.
- A simulator has no camera, so pictures, sound, heat, lock and calls are proven only on a real iPhone.
- **Release bar (controller), over a full-length match:** 29 fps or more; the stream-loss bar already set for Android
  (10% or less overall at Cloudflare); the score as smooth as Android's side by side; no crash; lock and return
  resumes the same broadcast.
- YouTube tests are one run of 10 minutes or more, asked for first.

## 9. Needed from the owner

- A real iPhone for steps 1 and 3 to 6; an iPhone 12 or 13 shows heat sooner than a new one.
- The Apple agreement and payment completed: no build reaches a real iPhone without them.
- Xcode on this Mac, or cloud builds. Cloud builds work, but each fix waits for a build. **Xcode is recommended
  (controller)**: AGENTS §11 already keeps test builds local.

## 10. Risks

- **The score page's cost.** Web page snapshots run on the main thread and are the likeliest thing to fail.
- **Sharing the locks.** A mistake there appears as a rare freeze, not a failing test.
- **HaishinKit moves fast:** four 2.3 releases in November 2026. Pinned, and upgraded on purpose. Open reports to
  check in the spike: start-up order of sound and picture over SRT (#2065), a frozen picture after a restart (#1949)
  and recovery after an encoder error (#2067).
- **Joining a Swift package to the app.** Works, but not by itself: see §13. The real build needs a config plugin
  that links libsrt and OpenSSL into the app, or a prebuild silently loses them.
- **App Review** needs a stream code that works for the reviewer.

## 11. Left to the builder

File layout inside `ios/`, the lock's implementation, how the framework is built and cached, record line names for
iOS events, and the exact wording and translations of the new lines.

## 12. Documents to change when built

AGENTS §1, §3, §7, §9 and §11, and decision 20 in the Stage A design.

## 13. Spike results so far (2026-12-30)

From the throwaway branch, which is never merged. No real iPhone has been used yet, so §7 step 1's exit questions on
streaming, score, heat and lock are all still open.

- **Sharing the rules works.** 13,305 of the core's 15,463 lines compile for iPhone on Kotlin 2.1.20 and Xcode 26.5,
  with 14 locks moved to a shared kind. 2,382 existing tests pass on the converted copy, on the JVM; the tests of
  Android-only files were left out.
- **The locks hold so far.** Four threads made 2.2 million calls in 45 s on the simulator with no failure and no
  freeze. The 10-minute run on a real iPhone is owed.
- **The whole app builds for a real iPhone**, unsigned, with the shared rules, HaishinKit, libsrt and OpenSSL inside.
- **A pod's `spm_dependency` does not link what is under the package.** The app compiled in full and failed only at
  the last step, on libsrt's symbols. The app target itself must link libsrt, OpenSSL and libc++, and embed OpenSSL.
- **libsrt has no Intel simulator version.** On an Intel Mac the simulator needs stand-ins, so SRT never connects
  there. Real iPhones are not affected.
- **A simulator build needs ad-hoc signing** (`CODE_SIGN_IDENTITY=-`). With signing off, the secure store refused to
  save codes.
