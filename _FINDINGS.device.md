# Findings — Seazn Capture, device and staging runs

This is the findings file's second half: N27 onward, what the staging and device runs of the built app found. The first
half, [`_FINDINGS.md`](_FINDINGS.md), holds N1–N26 (scoping, design and Plan D), the P5 spike index and the inherited
register items, and filed all of these under Product. A new N-ID is added at the end of this file. Each is a
recommendation, not a ruling.

---

## Product (continued from `_FINDINGS.md`)

### N27 — A locked phone stops beating unless its battery is Unrestricted

**Status:** mitigation landed — feat/s1-d3-fixes, Batch 5 (c5a2401; Stream Settings from Home: 73dc5ae, fdc8b41, a
gear since Batch 10, f034948; fix round 1: f0e4659): the battery row in Stream Settings, R5 of the D3 findings design (owner, 2026-10-11;
`docs/specs/2026-10-11-s1-d3-findings-design.md`), reading Unrestricted, Optimized or Restricted and opening App
info (R12, R13 of the same design, the controller's, 2026-10-12), and a `power {mode}` record line at every
pairing's hold and at a change read on a return; AGENTS §9 amended. The cause stays open (OxygenOS battery management); the device proof is Batch 9's
(`docs/superpowers/plans/2026-10-11-s1-d3-fixes.md`)
**Where:** capture app · `PairingKeeper` (foreground service, partial wake lock) · OxygenOS battery management

On the NE2211 (Android 16, OxygenOS), with the foreground service (camera + microphone) and the partial wake lock
both held, beats stopped within one to a few minutes of locking (D3 Task 2b, and 2026-10-11 22:06–22:09Z); not a clean
threshold. It happened on charge too, so it is not plain Doze. With the app's battery set to **Unrestricted**, beats ran
unbroken through a 9-minute lock (22:19:51–22:28:32Z), and a console Go live was heard while locked. Evidence:
`~/seazn-d3-evidence/2026-10-10/d3-beats-2026-10-11.ndjson`, `b8-record.ndjson`.

---

### N28 — A start while the Live Stream view is not showing has no video

**Status:** open · investigation first: section 3 of the D3 findings design
(`docs/specs/2026-10-11-s1-d3-findings-design.md`); feat/s1-d3-fixes, Batch 8
(`docs/superpowers/plans/2026-10-11-s1-d3-fixes.md`); Step A, the hypothesis and Step B's pass mark below: 2cd26dc
**Where:** capture app · `CaptureRun.reopen` (`CaptureRun.kt:281-289`), `rebuild` (`:202-209`) · `StreamerAdapter.reopenCamera`
(`:338-346`) · StreamPack 3.2.1 `VideoInput` (`addOutputSurface$streampack_core`)

At the locked Go live of 2026-10-11 22:26:04Z, StreamPack logged `VideoInput: Video source configuration is not set`
and `…can't add output surface`. No `delivered` line followed, through the unlock at about 22:28:32Z (N27), until the
lag rule reconnected the stream at 22:30:15Z (N32). It was one broadcast throughout: `resumed` at 22:30:17Z and
`delivered` at 22:30:23Z. The console showed Trouble and YouTube stayed on "Preparing stream". The same vendor lines
precede D3's "no video after a camera taken → reopen" (sid a20dcecf). The first line also appears at a normal pairing
(22:19:11Z) where video then worked, so it is not the cause alone; what differs is whether a preview surface is attached
when the stream starts. A YouTube event that starts with no video may stay on "Preparing" after the picture arrives
(observed, not proven; `docs/specs/2026-10-11-s1-d3-web-brief.md` section 4). Evidence: `b8-record.ndjson`,
`b8-media-camera.txt` (one 1280 × 720 stream to the encoder's SurfaceTexture, no preview, while locked).

**Hypothesis (code reading, 2026-10-12; unproven):** The two vendor lines are the signature of every streamer build, not
the cause. `cameraSingleStreamer` sets the camera source before our `setVideoConfig` (`StreamerAdapter.kt:229`, `:251`),
so StreamPack's `VideoInput.setSource` finds no source config, logs `Video source configuration is not set`, and its own
`addOutputSurfacesUnsafe` logs `…can't add output surface` 1–7 ms later. `setVideoConfig` then builds a new surface
processor and adds the outputs. b8 has the pair at all eleven builds, the attached ones (22:01:06Z, 22:19:11Z) included.
For paths 1 and 2 the encoder's surface does attach. At the locked Go live, `capture-clock` (the first encoded video
frame) came 382 ms after `connected`, and `live` (gated on encoded frames) 628 ms later; no `video-stalled` for 4 min;
the camera had produced 4,419 frames by about 22:28:35Z; and the server's beats read `delivery ok`, lag 0.1 s and
0.5 s, at 22:27 and 22:28 with the phone still locked. The off-view start at 22:02:30Z (bb409e95) matches. What read as
"no video" was three other things: YouTube holding "Preparing" (web brief §4); the trouble that began at the unlock,
about 22:28:32Z, when the view attached on air, StreamPack reconfigured the camera session for the preview target, the
bitrate fell 2.6 → 1.07 Mbps and lag grew 1.0 → 7.7 → 17.7 s (thermal 3 a confound) until the lag rule reconnected
(N27, N32); and a `delivered` line that a healthy start never writes, since it is written only when a `not-delivered`
clears (`SessionMachine.kt:626-628`).
Path 3 (a20dcecf, A3) is a different defect. After the camera was taken and reopened, the capture was released and
built again with the view attached (13:23:33Z), so the 13:23:40Z start was an ordinary attached one, and it delivered
(`capture-clock` 195 ms, `live`). Video then stopped twice with no vendor line (`video-stalled no-video` at 13:23:52Z
and 13:24:12Z), the video encoder entered ERROR at 13:24:15.9Z (`codec is not running: ERROR`, `onStreamError: index 0
is not owned by client`), and every later attempt was `no-first-frame`: 28 stalls until the hold window expired at
13:27:15Z. Recovery (`Rebuild` / `StartNewSession` → `CaptureRun.reconnect`, `:246-247` → `:444-447`) only stops and
starts the same streamer (`parts.stop` `:437`, `parts.start` `:321`); nothing builds a new one after its encoder fails.
Ranked:

1. Path 3, a failed encoder never rebuilt. High confidence for the 3-minute outage; the first silent stall is
   unexplained. Step B confirms it with a codec ERROR followed by repeating `no-first-frame` and no `capture-rebuilt`.
   A stop and start alone that restores frames after an ERROR refutes it.
2. Paths 1 and 2 deliver; the failure is downstream or after the unlock. High confidence that H0 (the surface never
   attaches) is refuted for path 2, medium on what the owner saw. Step B confirms it with a master playlist carrying
   `avc1` and `RESOLUTION=1280x720`, a segment from the locked minutes that ffprobe and blackdetect show as real video,
   and beats' lag under 2 s until the unlock. Any of these refutes it: a locked-minute segment with no video or only
   black, `no-first-frame` 5 s after `connected` on an off-view start, a third `…can't add output surface` line apart
   from a build's pair, or `addOutputSurface: Can't add output surface: SurfaceProcessor is released`. The last two are
   H0's only two mechanisms in the vendor code, and no record so far has either.

**Pass mark for Step B (the controller's ruling, 2026-10-12):** a `delivered` line cannot pass on a healthy start (it is
written only when a `not-delivered` clears, `SessionMachine.kt:626-628`). Step B passes a path when `capture-clock` and
`live` follow `connected` within 30 s, the beats read `delivery ok` with lag under 2 s, the master playlist carries
`avc1` and `RESOLUTION=1280x720`, and a segment from the locked minutes is real, non-black video (ffprobe and
blackdetect).

---

### N29 — A rejoin after the hold runs out retries forever, with no reason shown

**Status:** superseded by N37 (the owner's ruling, 2026-10-13: the phone ends the session at hold expiry and never rejoins it; the Lapsed/Rejoin path below was removed in Batch 16). Was fixed — feat/s1-d3-fixes, Batch 2 (588ca11, 3eb3c1a, 4e27a9b; fix round 1: 279413f, 641103a, a4756e1)
**Where:** capture app · `Verdicts.over` (`Pairings.kt:274-281`) · `Transports.outageFor` (`SessionMachine.kt:327-331`) ·
`Transports.failed` (`:262-276`) · `Projection.state` (`Projection.kt:72`)

`Verdicts.over` returns the phone to Paired without marking the sid. The next beat saying `live` re-arms it as a new
Session with `liveSinceEpochMs` null, so `outageFor` returns no outage, there is no hold, `Transports.failed` retries
every 2 s with no limit, and the snapshot shows CONNECTING with no reason.

**Ruling and fix:** R10 of the D3 findings design (the controller's, 2026-10-11;
`docs/specs/2026-10-11-s1-d3-findings-design.md`). The cause word `hold-expired` is the D3 fixes plan's ruling P2 and
Stop's path its ruling P3, both the controller's, and the fix round's rulings are the controller's of 2026-10-12. The
hold's end is as it was, and the pairing now remembers the lapsed sid and its first live time (`PairingState.lapsed`).
Any arm of that sid rejoins it: a `live` or `go-live` beat, or the operator's start answered `already_live`. The rejoin
projects as Reconnecting with cause `hold-expired`, no hold (0 of 0) and the first live time, so the HUD's clock carries
on, and the app says "Uplink lost — live on the server, retrying" (`stream.status.rejoinRetrying`, urgent). Its failed
connects, drops and no-first-frame rebuilds back off 2, 4, 8, 16, then 30 s (record line `rejoin-retry`), and no retry
ends it. The server's end, Stop or a 401 before its first frame ends it: Stop ends the pairing as Stop from live does,
with A8's final beat and its time on air, and a 401 unpairs at once. Its first frame ends the rejoin, and a later drop
holds as usual.

**Remaining gap (not fixed in Batch 2):** the lapse is kept in memory only, so after a process death the server's
`live` connects as a bare CONNECTING again, with 2 s retries and a clock that starts at its first frame.

**Known mismatch (the controller's ruling, 2026-10-12):** in Arming and Armed of a lapsed sid, the screen reader still
says "Hold to stop", while Stop there unpairs. The snapshot cannot tell that arm from a fresh one, and a wire field
for one label is not worth it.

---

### N30 — A square preview on the CPH2569

**Status:** fixed — feat/s1-d3-fixes, Batch 3 (7dfced7, 8d3a7b5, 0e8bb97; fix round 1: b383525); the device proof is
Batch 9's (`docs/superpowers/plans/2026-10-11-s1-d3-fixes.md`)
**Where:** capture app · `CapturePreviewView` · `PreviewSizes` (`preview/PreviewSizes.kt`) · `SixteenNineCamera`
(`SixteenNinePreview.kt`) · StreamPack 3.2.1 `CameraSizes.getPreviewOutputSize`

The camera served the preview 960 × 960 and the encoder 1280 × 720 (`dumpsys media.camera`, 2026-10-11 21:10Z,
`r4-b-media-camera.txt`), so the 16:9 box showed the picture pillarboxed (`r4-b-live.png`). StreamPack 3.2.1 picks the
preview size by **area only** (sort by area, reverse, `closestTo`), and 960 × 960 has exactly the area of 1280 × 720
(921,600). `PreviewSizeReport.sameArea` (`PreviewSizes.report`) counts such ties.

**Fix:** the spike (`docs/specs/2026-10-12-s1-a1-preview-spike.md`, verdict `DECORATOR`) found the size comes from one
call, the camera source's `getPreviewSize`, with no fork needed. The `PreviewView` now sees the camera through
`SixteenNineCamera`, which answers that call with the listed 16:9 size nearest 1280 × 720 in area
(`PreviewSizes.answer`) and StreamPack's own answer when none is listed; every other member is the real camera's. The
`preview-size` line says which rule picked (`pickSource`) and whether the pick is 16:9 (`pickAspect16x9`). Still to
show on the CPH2569 (Batch 9): a 1280 × 720 preview stream in `dumpsys media.camera` and no pillarbox.

---

### N31 — French Home tile titles run past their tile

**Status:** fixed — feat/s1-d3-fixes, Batch 7 (50ac1d4; fix round 1: 37ef42e); the device proof is Batch 9's
(`docs/superpowers/plans/2026-10-11-s1-d3-fixes.md`)
**Where:** capture app · `Tile.tsx` (the title) · `tileTitleRole` (`src/ui/theme/tileTitle.ts`) ·
`layout.tileTitleLines`, `layout.tileTitleRoom` · `homeFit.test.ts`

On the owner's phone sideways with 3-button navigation, "SCORE À DISTANCE" and "TABLEAU DE BORD" ran past their tiles
(D3, `r12-home-fr-landscape.png`): TABLEAU DE BORD's ink by about 2 dp, SCORE À DISTANCE's by 8 dp or more, cut off
under the next tile. The title had no `numberOfLines` and no `flexShrink`, so it kept its full width. The cause is the
window, not the measure. The display is 804 dp sideways, but ShellFrame's insets (a 32 dp cutout and a 44 dp bar) lay
Home out 728 dp wide: tiles of 226.7 dp, measured in the shot, so a title's room of 162.7, not the 188 the fit assumed
at 804. The two titles measure 186.7 and 179.7 dp, 24 and 17 dp over that room, more than the tile's 12 dp padding.
The font measure matched the phone to within 1 dp (TABLEAU DE BORD's ink: 176.0 measured, 177.3 by the font; the
Batch 7 review). The fit tests' widths are Home's own, as laid out behind the insets (the controller's ruling,
2026-10-12).

The title now gives way beside the icon (`flexShrink: 1`) and wraps to at most two lines, then an ellipsis
(`layout.tileTitleLines`). It never breaks inside a word: where its room is narrower than the widest word of any title
(nl LIVESTREAM, 123.3 dp; `layout.tileTitleRoom`), it steps down one size, from `title` to `action` (`tileTitleRole`,
read from the title row's laid-out width). `homeFit.test.ts` measures every title in four languages at Home widths of
592 (a 640 dp phone behind its bar, where the title steps down), 640, 728, 804 and 915 sideways and 360 and 412
upright: no word is wider than the title's room, and none takes three lines. The step holds Home down to 581 dp. With
every title at two lines, the tiles still fit every window they fitted, except 915 × 412 with both cards, which then
scrolls. Still to show on the phone (Batch 9): on the owner's phone sideways with 3-button navigation (Home ≈ 728 dp),
both French titles on two lines inside their tiles, with `font_scale` recorded with the shot.

---

### N32 — The 20 s lag rule fired close to its limit on a real stall

**Status:** recorded; no change: R8 of the D3 findings design (the controller's, 2026-10-11;
`docs/specs/2026-10-11-s1-d3-findings-design.md`)
**Where:** capture app · `DeliveryWatch` (`LAG_GROWTH_LIMIT_MS`, `DeliveryWatch.kt:270`; the stall rule
`NOT_DELIVERED_MS` did not fire)

The rule fired at `lagGrowthMs` 20,456 with `stalledMs` 18,151 (2026-10-11 22:30:15Z): a real stall, close to the
limit. D3 row 1 saw growth of 16–20 s near the limit too. The lag rule (`LAG_GROWTH_LIMIT_MS`) is not changed.

---

### N33 — A replaced phone cannot hand over its record

**Status:** fixed — feat/s1-d3-fixes, Batches 5 and 6 (Stream Settings from Home: 73dc5ae, fdc8b41; the record row:
9802354); Send record to Seazn is built (8b99943, 4920ea3, 9802354; fix round 1: d89f5da, 8ddb33f; fix round 2:
023ab03), and posts to the web's record contract, vendored at web f0feab16c (Batch 11, at 53f28ebfc: 7ccfbd8,
866f3f8; Batch 12, at 55ac34d5d: ea636f2; Batch 15, at a6cc1f038: 64a1ac2; PR #24, at f0feab16c;
`docs/specs/2026-10-11-s1-d3-web-brief.md` §1), behind
`FEATURES.recordSend`, which Batch 11 switched on (the owner chose "On now (Recommended)" in the session,
2026-10-12); the device proof is Batch 9's
(`docs/superpowers/plans/2026-10-11-s1-d3-fixes.md`)
**Where:** capture app · `DiagnosticsCard` (Share record) · `RecordRow` · Home

Share record lived only in Live Stream's Settings, and a phone sent to Home by `Replaced` has no pairing to open it
from. The record row (Share record, and Send record to Seazn when its switch is on) is now in Stream Settings in both
variants, after the battery row (Batch 6), and Stream Settings opens from Home's Live Stream tile (Batch 5): a replaced
phone closes the panel, taps the tile's Stream settings gear (Batch 10, f034948) and shares
(`HomeScreen.unpaired.test.tsx`). The Diagnostics card's
header kept its 48 dp without the button, so the card stayed 272 dp: it fits its half at 640 × 360 but not on the
owner's phone (N35). The header has since dropped the 48 (4421fb2), and the card is 244 dp.

---

### N34 — The round line is the server's text

**Status:** resolved by the web, in the web's register (its W-number unverified here); no app change
**Where:** web · the waiting fields' stage label

In French the phone showed "ROUND 2". The web already localises the round line by the organisation's
`default_locale`, and recommends keeping it that way: the answer from `mobile-s1-web` on 2026-10-11, in the web's
register (its W-number unverified here). The phone keeps drawing the server's text as sent.

---

### N35 — The owner's phone lays out at 728 × 328, not 804 × 332

**Status:** fixed in docs/tests — feat/s1-d3-fixes, Batch 7 (d081acc; N35 and AGENTS §6: a92a6bf); the Diagnostics
card, from the final review: 4421fb2
**Where:** capture app · `ShellFrame.tsx` (all four edges, around every route in `app/_layout.tsx`) · the viewfinder
fits (`viewfinderFit`, `cameraBox`, `stripTextFit`, `matchLabelFit`, `viewerCoverFit`, `StreamScreen.layout`) ·
`homeFit` · `settingsFit` · `DiagnosticsCard` · AGENTS §6

The viewfinder's rulings of 2026-10-08 and their fits name the owner's phone as 804 × 332: its display sideways, less
the status bar. The phone does not give the app that window. With 3-button navigation ShellFrame's insets are a
32.0 dp cutout, a 44.0 dp navigation bar and a 32 dp status bar, and nothing is immersive, so every route, Home and
Live Stream alike, is laid out 728 × 328. Every D3 stream shot shows the same split (`r1-live.png`, `r2a-live.png`,
`m2-stopped.png`, `r12-c2-804-fr.png`): a 418 dp camera half, the 310 dp controls half, and the controls' plate and the
bottom button 8 dp from the top and bottom of a 328 dp window; `r12-home-fr-landscape.png` shows Home at the same 728 (N31).
Gesture navigation was not in the evidence.

What changes at 728 × 328, by each fit's own model:

- The controls column's worst before-air stack, 324, leaves 4 dp to spare, not 8. Every control is still on screen.
- The camera box is 387.6 × 218 for a two-line label, limited by the window's height (D3 read 387.3 × 218), not
  394.7 × 222; 418 × 235.1 (the whole half) for a one-line label; and 309.3 × 174 before the label is measured.
- The strip's text is 386 dp wide, not 462: no realistic line in any language is cut there.
- A label side's row is 364 dp, not 440: the fixtures' sides stay one line, so the long doubles label is still 44.
- Home with one card scrolls (141 or 149 dp for tiles that need 166).
- Settings' halves have 248 dp, and the Diagnostics card was 272: 24 over, so its half scrolled and its ninth row
  (Heartbeat, _Last sent_) was under the fold (`r12-dim-settings.png`). The final review found it (Important 2), since
  `settingsFit` proved the card only at 360, 390 and 412. Its header dropped the 48 dp it had kept from Share record's
  button, which nothing in it needs: nothing in it takes a tap (the controller's ruling, 2026-10-12). The card is now
  244 and fits with 4 dp to spare; `settingsFit` carries 328 and 332 (4421fb2). On the phone it is Batch 9's.

Nothing clips. The fits now carry 728 × 328 as the owner's phone, with hand-derived rows; 804 × 332 stays as a
geometry, as the one the rulings were made on (the controller's ruling, 2026-10-12, from D3's evidence).

---

### N36 — A phone paired and waiting on Home has no keep-awake

**Status:** open — not fixed in feat/s1-d3-fixes; the owner decides at the D3 results (`docs/specs/2026-10-13-s1-plan-d-results.md`)
**Where:** capture app · `useKeepAwake` is mounted only in `app/stream/_layout.tsx` · AGENTS §9

AGENTS §9 says the screen is kept on while paired and waiting. That holds inside Live Stream only. On Home, with a
pairing, the screen times out 15 s after the operator leaves Live Stream. On a phone whose battery setting is
Optimized, the OS then froze the app (PID frozen 10:26:57 to 10:29:30 BST on 2026-10-12, tick late by 152 s, no beats,
no `armed`), and a remote Go live from the console failed (Batch 8, path 1). The earlier call that Batch 3 had
regressed the camera was wrong; the app was frozen, and Home opens no camera by design
(`.superpowers/sdd/2026-10-11-s1-d3-fixes/regression-camera-config.md`).

Device evidence on e144a38: a locked phone on Unrestricted battery kept beating and armed, and a start reached air
(sid 2e0255cd, camera ready 0.5 s after the start reached the phone; sid e6aeaee3 after about 7 minutes locked and
Dozing, 24 s to air). So the cure that matters is the battery setting (Settings has the battery row, Batch 6). A
keep-awake on Home would also close the gap AGENTS §9 describes.

---

### N37 — A rejoin after the hold ran out resurrected a session the strip had called over

**Status:** fixed — feat/s1-d3-fixes, Batch 16 (de2a5ce, 8335583, 3bff4aa; fix round 1: a5be0b0); device-verified on
e144a38, 2026-10-13 (sid 12c5da78)
**Where:** capture app · `SessionMachine.kt` (`holdRanOut`, `expired`) · `Pairings.kt` (server `Open`) · `Heartbeats.atOnce`

Found on the cut of 2026-10-12 (sid d060573f): the 183 s hold ran out, the strip said "Connection lost too long —
stream stopped", the server kept the session `live` (its own lost-phone end is 15 minutes), and on restore the phone
rejoined the same sid and Cloudflare started a second recording (N29's rejoin). The strip had said it was over.

**Owner ruling (2026-10-13, option a):** when the hold runs out the phone ends the session itself, and when the
network returns it stays Paired and waits for a new Go live. It reuses the never-live path: the sid goes into
`refused`, a `stopped: <sid>` beat is carried until a 2xx and is due at once (`Heartbeats.atOnce`, so the first
network moment sends it), and a late server `Open(sid)` is ignored. A hold that returns inside 183 s still reconnects
on the same sid. The Kotlin Lapsed/Rejoin path is removed (N29 is superseded).

**Device proof (e144a38, fixture #4, sid 12c5da78; the phone's record R-1WRJ and the web's rows; evidence:
`$HOME/seazn-d3-evidence/2026-10-13/n37-cut-web-report.md`):** the phone cut off at 20:29:38; `hold-expired` at
20:32:46, 183.4 s after `dropped`; the server kept the session `live` throughout; the network came back at 20:33:34.6;
the first beat at 20:33:35.4 carried the phone already off the sid; the server ended the session 0.5 s later and the
phone logged `stopped-delivered 200`. One `broadcast-start`, no rejoin, one Cloudflare recording, no credit consumed.

**Remaining edges (parked):**

- The server records the end as `operator_stopped`, as for a hand Stop. The only trace is in its events: a hand Stop
  writes `phone_stop` first and the `stopped:` path does not (web's `capture-phone.ts:584`). Web brief item.
- A hold running out while a 401 is pending sends no `stopped` beat.
- A cold start after process death mid-outage rejoins through A10.
- Forget or Unpair before the beat lands leaves the server session to its 15-minute end.
- The strip shows "waiting" after process death.
- Dead TypeScript: the `rejoinRetrying` copy, the `hold-expired` cause, the FakeCaptureEngine `rejoining` scenario and
  the writerless allow-list keys.
- Offline, the connect retry loop wrote 73 `capture-start-failed` lines in 183 s, and the first beat after restore
  said `notReady: "camera"` (see N39).

---

### N38 — Send record could keep none of a long session's lines

**Status:** fixed — feat/s1-d3-fixes, Batch 18 (0d3fefd, e144a38); device-checked on R-N4F3, R-DJSE and R-1WRJ. The
reload and process-death gap below: fixed on feat/court-stream (court stream P1, 2026-11-16, 40ecdaa4); a process death
restores closed since its fix round 1 (cff0754d); device check open
**Where:** capture app · `src/services/recordPins.ts` · `ring.linesToSend` · `recordUploadPort.ts` · `RecordPins.kt` ·
`BridgeCore.tail` · `RecordPinStore.kt` · `nativeCaptureEngine.ts` (`seedRecord`)

R-MA1P (2026-10-12, 10 s after a session ended) arrived with 1000 lines received, 0 kept, 1000 dropped. The JS ring
holds 1000 lines and drops the oldest; ten minutes of a live session fill it, and the `pair` line (which carries the
tokenTag) and the sid-bearing lines roll out, so the remaining lines sat in no pairing window and the web kept none.

**Fix:** the latest `pair` line and the latest sid-bearing `broadcast-start` are pinned outside the ring's capacity
and sent first, then the newest lines, 1000 in total. The pins release only when the window's closing line
(`unpaired`, `ended`, `pair-refused`, `reset`) has itself left the ring, or when a newer `pair` replaces them. The
controller's first rule, release when the closing line arrives, was wrong (review: Critical, since Send is off-air
only and every send follows a close); the amendment is cited in code as "the controller's amendment to the N38 ruling
(2026-10-13)".

**Device proof:** R-N4F3 received 178, kept 76, dropped 102 (the lines before the #4 pair), invalid 0, pair line
leading; R-DJSE received 328, kept 197, dropped 131, invalid 0, covering two sessions; R-1WRJ received 623, kept 621,
dropped 2, invalid 0 (evidence: `$HOME/seazn-d3-evidence/2026-10-13/n37-cut-web-report.md`). The 1000-line overflow case
is covered by unit and end-to-end tests but not yet seen on a device.

**Reload and process death (court stream device check, 2026-11-16; the controller's ruling):** a court code paired for
hours sent 34 lines and the web kept none ("sessions: none named"). After a JS reload or a process death the ring is
seeded from native's tail alone (`BridgeCore.tail`, at most `SessionRecord.LAST_LINES`, 20 lines, and empty in a new
process), and the pins lived only in the old ring. Now native pins the same two lines by the same rule (`RecordPins.kt`,
`recordPins.ts`'s rule for rule), and its tail carries those it has let go of beside its lines (`{pins, lines}`). An open
window's start is kept in the private store (`record-pins`, `RecordPinStore.kt`): written when it changes, deleted when
the window closes or a re-pair replaces it. The seed hands the pins to the ring before the tail's first line, once
(`RingRecord.adoptPins`, `pinsAdopted`), and the ring sends them first. In one process they stand, as the ring's do,
until the closing line has left native's tail; a closed window is never restored.

**Process death, closed restore (fix round 1 of P1, I1 of its review; the controller's ruling):** a restored window
first came back open, so a cold start that did not re-pair (an expired code, a tap to pair never made, a Forget whose
marker was written before its `unpaired` line) filed every new line under the dead code. Restored pins now come back
CLOSED: the new process carries the kept `broadcast-start` alone, first, so the old session is still named (A1 judges
it by its sid), and no `pair` line. The web opens an A2 window at any `pair` line in the body and runs it to a closing
line or the next `pair`, neither of which such a cold start writes, so a restored pair would file the new process's
lines under the old code; that is why the pair is neither kept nor restored. The restored start opens no window, no
line moves it, and a new `pair` replaces it, opening a fresh window as before. The store then holds the start alone,
so every later start restores it closed again, for at most 24 h after it was written: an older start is not restored
(`RecordPins.RESTORE_WITHIN_MS`; fix rounds 2 and 3). That is a hygiene bound counted from the line's write, so a stale
start does not lead every Send until a re-pair; it is R4's length but not its upload credential's life, which runs from
the code's drop (a saved code keeps a live credential for days). A start dated ahead of the clock is restored (the
controller's ruling: no clamp; it only names a dead session). A pairing that never started a broadcast restores nothing: its own lines died with the process. No new
line kind: the Send upload contract and the web's allow-list are unchanged.

**Parked:** Send still never reads the native 5 MB disk record (the owner decides whether it should), so after a reload
a Send carries the pinned pair and start and the lines since the seed, and after a process death the restored start
and the new process's lines, never the match's lines in between. The new process's `previous-session-lost` line carries
no sid (`PreviousExit.kt`), so the web files it under no code (parked by the controller; not a regression: before this
fix it was never filed either).

---

### N39 — The beat's `not_ready` hides which check failed

**Status:** two parts. The stuck camera state after a session ended is fixed — feat/s1-d3-fixes, Batch 19 (dcc5bb0; the
owner's ruling, 2026-10-13, "fix it now"). The beat naming the failed check is open for the web brief, a contract change
**Where:** capture app · `Readiness.notReady()` · web `capture-beat.v1.json`

On sid e6aeaee3 (locked, Dozing) the web showed `not_ready` for 100 s of live video and the first reading was that
the camera had failed. The phone's record (R-DJSE) shows `camera:true` and `sound:true` throughout, with no
camera-lost, camera-taken or mic-silenced lines; the false check was `held` (the phone lay at an angle on the desk,
A11's held-sideways gate, by design for every start). `notReady()` sends one word, and the beat carries only
`not_ready`, so the operator, the console and the controller could not tell which check it was. The 14 s start delay
was the Armed gate waiting for the held pose. The camera fix planned in Batch 8 Step C is dropped.

Path 2 of 2026-10-12 (a locked phone held until unlock, strip "Phone not ready: camera") did not reproduce on
e144a38 and its cause is unexplained. On 2026-10-13 the first beat after a hold-expiry restore carried
`notReady: "camera"` as well, after 73 failed capture starts in the offline retry loop; whether those two are linked
was read in code, not run (scout, 2026-10-13). The 73
`capture-start-failed` lines are CaptureRun's label for any throw from the streamer's start, so an offline endpoint-open
failure gets that name (`CaptureRun.kt:326`); each retry reuses the held streamer and camera, and a transport failure
never touches `CameraAvailability`, so they cannot by themselves make the camera look lost. One path does: when the
hold expires the machine goes to Paired and copies `phase.camera` into `pairing.camera` (`Verdicts.over`, `Pairings.kt:302` before Batch 19), and a
RESUMING or SWITCHING value carried there is reset to OWN only by `SessionMachine.kt:369` (OnAir frames) and `:523`.
A Kotlin probe confirmed it (the reviewer's scratch copy, not committed; 2026-10-13): Live → SwitchCamera → Dropped →
hold expiry leaves Paired with `pairing.camera` SWITCHING, so the camera check is false, the operator's Start answers
`intent-ignored`, and a console Go live sits in Armed for more than 30 s with no connect; the same run without the
switch connects. No start is possible on that pairing until a rescan, or until another app takes the camera and gives
it back. The same holds for RESUMING, and for any `Verdicts.over` (an organiser's end, say) while the camera is
SWITCHING or RESUMING. It was already there at the branch's base, 0a2c565.
R-1WRJ's kept lines show no camera-lost line (the web's summary), so whether this path made the first beat after
N37's restore say `camera` is not shown. The owner's first answer on 2026-10-13, given while the carry-over was
unproven, was "leave all three out and ship"; once the probe confirmed it the controller asked again and the owner
said to fix it now.

**Fix (Batch 19, dcc5bb0):** `CameraState.afterSession` (`Phase.kt`) is an exhaustive `when`: TAKEN and REOPENING carry
into the pairing as before, SWITCHING and RESUMING become OWN. `Verdicts.over` applies it, and it is the only place a
session's camera is copied into the pairing, so hold expiry, an organiser's end on a beat or on the code, Go live for a
new sid while a broadcast is held, and a Stop before going live all hand back OWN. A cold start reads OWN, since
`PairingStore` never saves a camera state. Kotlin core 1406/0. Device-only and not checked: whether "Phone not ready:
camera" clears on a phone after a switch and a hold expiry.

**Parked from Batch 19's review:** the `?: CameraState.OWN` fallback in `Pairings.kt:303` is unreachable (every caller of
`over` holds a sid); no test pins the heartbeat's `notReady` after these ends; the cold-start test's name overclaims
(`CameraAfterEndTest.kt:261-277`). Probe G1, which existed before this batch: re-pairing with another code while the
camera is TAKEN resets it to OWN, and the later release sends no `ReopenCamera`.

**Brief for the web:** let the beat carry the failed check's word. A contract change, so not in this branch.

---

### N40 — Pressed buttons showed no change

**Status:** fixed — feat/s1-d3-fixes, Batch 17 (702b08d, acd92f0, 71931d8; the review's test minors: 7a63b2c); device-checked on e144a38, phone A
**Where:** capture app · `colour.pressFill` and `pressedOpacity` (`tokens.ts`) · IconButton · GhostButton · Tile · Button · TextLink

The owner's finger test (2026-10-13): holding the Home tile's gear changed nothing on screen, and it opened on lift.

**Fix:** the token `colour.pressFill`, `#f5f0e833` (the cream at 20%), is the pressed fill on IconButton, on both
GhostButton forms and on the Home tile's gear (a rounded square, `radius.card`); the edge of the outlined buttons
still goes cream (`ink`) while held. Button and Tile dim to 0.7 and TextLink to 0.6 (`pressedOpacity`). The code cites
it as "the controller's press-fill ruling (2026-10-13)".

**Device proof (e144a38, phone A):** the controller's adb hold of 4 s on the Home tile's gear showed the fill, and the
owner then saw it with a finger ("see it"). A device-only claim: jsdom sees no colour and no press feedback.

**Parked:** Pressables with no pressed state: Settings' side segments (`SettingsScreen.tsx:162`), ChoiceRow, the Hide
of ScoringLinkPanel and of ViewerCover, HoldAction, and CodePanel's close. Show preview's ghost (PreviewBoundary), held
on the stage black, is 1.59:1, and under outdoor flare the fill is 1.20–1.24:1: both are device checks.

---

### N41 — A quiet picture held the floor for 18 minutes, and the record could not say why

**Status:** changed — fix/r990p-bitrate-climb (6d103e1, c60cf32); the owner asked for a faster tested climb and a
record that explains the regulator ("yes", 2026-10-26), and the numbers (a 20% step, one held line a minute) are the
controller's calls. Not yet run on a device. The web's record contract lists the new keys since web f0feab16c
(below); open: constant bitrate is a later device experiment, not built
**Where:** engine core · `BitrateRegulator` · `SessionMachine.link` · `allow-list.json` · web `capture-record.v1.json`

R-990P (stg, 2026-10-26, Android on Wi-Fi, SRT) was a rejoin of sid 4516d82a after the operator force-quit the app
(N42). It went live at 16:26:12.9; at 16:26:24.9 the regulator cut 1500k to 998603 and at 16:26:26.9 to the 500k
floor. It held the floor for 18 minutes. From 16:44:30 it climbed 100k a raise to 1800k at 16:47:15: 13 raises in
165 s. The owner confirmed the cause of the hold: the camera faced a still laptop scene, so VBR's egress stayed under
F-P5-7's raise gate, which at the floor is 70% of (500k + 128k) × 1.15, 505_540 b/s. At about 16:44 the owner
turned the camera to a busy garden scene, and tested raises resumed. F-P5-7 is a device-proven rule
(`docs/specs/2026-09-11-p5-android-results.md`, F-P5-7): a quiet picture must keep holding, and nothing here weakens
the gate.

The record could not say why the first cut happened. The `bitrate` line was `from` and `to` only, and 998603 is not
a half or a quarter of 1500k, so it was sized by SRT's bandwidth estimate (1_408_254 b/s would give it) or by the
mean egress of the last clean readings (1_619_492 or 1_619_493 b/s would): the line names neither, nor whether
sender drops or the send buffer triggered it. r2's answers (2026-10-26): the relay's "camera frames replaced" means
the phone was at or above 30 fps on the wire, and nothing on the relay side survives for 16:26:20–16:27.

**What changed (this branch):**

- A tested raise is 20% of the target, never under 100k (`RAISE_STEP_PERCENT`, `raiseStepBps`); the 20% is the
  controller's call. A busy clean link climbs from the floor to the ceiling in 10 raises, 100 s (500k, 600k, 720k,
  864k, 1_036_800, 1_244_160, 1_492_992, 1_791_590, 2_149_908, 2_579_889, 3000k), where 100k a raise took 25
  raises, 250 s; 1800k is passed in 8 raises, 80 s. The 10 s clean interval, 10 s between raises, 30 s after a cut,
  the 70% gate, the 80% cap on a rate that failed in the last 5 min, the cut rules and the floor, start and ceiling
  are unchanged. The cost: a step now reaches further past the rate the interval tested (2_579_889 to 3000k is
  +420k on one test). The cut rules and the 80% cap catch an overrun; a busy picture on a thin link with 20% steps
  has not been run.
- Each `bitrate` line says why (`reason`: `drops`, `backlog`, `raise` or `clamp`, from the regulator's own verdict,
  `BitrateMove`) and on what reading: `egressBps`, `dropped`, `lost`, `sendBufferMs` (as reported, a negative
  reading included) and `bandwidthBps`, each a number or null.
- `bitrate-held` (new kind): when F-P5-7's gate held at least one due raise, at most one line a minute while on air,
  with the `target`, the held interval's mean egress (`egressBps`, null when no reading measured any), the gate
  (`gateBps`), how many due raises it held since the last line (`count`) and the encoded frame rate (`videoFps`, the
  stall watchdog's 3 s rate). The first goes at once; one a minute is the controller's call. R-990P's hold, about
  1040 s from the first due raise (30 s after the cut) to the last before 16:44:30, would read as about 18 lines, not
  one for each of some 100 held raises. None when the target is at the ceiling or the 80% cap (nothing to raise to),
  and none off air. A drop and a new attempt keep the minute and the count, so a reconnect neither writes early nor
  loses what was held; a new session starts afresh.
- r2's fps ask, in part. StreamPack 3.2.1 has no encoder output rate (`IEncoder` has the bitrate only; read with
  javap), and its configured rate is our own `VideoCodecConfig(fps = 30)` (`StreamerAdapter.kt:404`), which the core
  does not hold. The rate measured from the frames the sink writes was already in the core (`FrameTally` →
  `Input.Frames` → `StallWatchdog.videoFps`), so the held line carries it under the existing `videoFps` key. No
  configured `fps` was added: it would need the glue to hand a constant to the core.

**Brief for the web (done):** the record contract (`capture-record.v1.json`, then vendored at a6cc1f038,
`additionalProperties: false`) listed none of the seven new scalars: `bandwidthBps`, `dropped`, `egressBps`, `gateBps`,
`lost`, `sendBufferMs` and `target`. Until it did, Send record dropped them from their lines (Q4, `fitLine`), and the
contract admitted the rest (`from`, `to`, `reason`; `count`, `videoFps`); Share record kept them. The new kind passes
the contract's pattern. Done 2026-10-26: web #1037 (f0feab16c) lists the seven, vendored in capture PR #24, so Send
record carries the whole line.

**Review of #23, closed 2026-10-27:** a raise's `bitrate` line now carries the interval's mean egress that passed the
gate (it carried the one reading the raise fell due on) and `count`, the due raises held since the last
`bitrate-held` line, which only a later held line said, folded into its count, and none if no hold came; `gateBps` rounds up, so it is the least egress that raises (it
named one 1 b/s under the gate that held). No new key: `count` was already the contract's.

**Constant bitrate (CBR), not built:** a later device experiment. VBR on a quiet picture is what leaves the gate
untested, and CBR would test every interval. Its costs: about 4 GB of mobile data per 3 h at 3 Mb/s
(3_000_000 × 10_800 s / 8), possible heat, encoders that ignore the CBR mode, and `SrtBandwidth`'s overshoot
factor (`OVERSHOOT_FACTOR`, F-P5-11), which is sized for VBR.

**Cloudflare's input recommendations** (r2, 2026-10-27; each point labelled as r2 labelled it). Source:
[Stream Live, Requirements and Recommendations](https://developers.cloudflare.com/stream/stream-live/start-stream-live/),
fetched 2026-10-27.

- DOC: input bitrate "should be between 2 Mbps and 14 Mbps" ("should", not "must"; "typically under 10 Mbps"), and
  CBR is preferred over VBR "When possible". The phone sends 500k–3000k, so it is under that whenever the target is
  under 2000k; the 500k floor is 4× under it.
- DOC: the keyframe interval "must be between 2 and 10 seconds", with closed GOPs; 4–8 s is the recommendation for
  standard HLS/DASH (a shorter GOP lowers latency and costs encoding efficiency). The phone's 2 s GOP
  (`gopDurationInS = 2f`, `StreamerAdapter.kt`) is valid, at the bottom of the range.
- UNKNOWN: what Cloudflare does with an input under 2 Mbps. The doc and its
  [troubleshooting page](https://developers.cloudflare.com/stream/stream-live/troubleshooting/) name no effect on
  renditions or packaging. The owner saw R-990P's recording look fine on YouTube (observed, not measured). No link to
  F-P5-13's falling behind is measured: none is recorded.
- INFERRED from the compositor's code: in composed mode the relay re-encodes at a fixed rate (720p 4000 kb/s, 1080p
  6000 kb/s, 2 s GOP), so its output to Cloudflare stays inside the recommended range whatever the phone sends, and the
  relay has no input-rate check. But the camera's detail is capped by the phone's rate: a 500k picture re-encoded at
  4 Mb/s is still a 500k picture (the overlay stays sharp). The phone's GOP matters to the relay only at a start or a
  reconnect, where 2 s is the shortest wait for a keyframe. No run at 500k measured the relay.

So the floor is a choice outside Cloudflare's "should", with its effect unmeasured, and it is one more reason the climb
off it matters (this finding's fix). A higher floor is not proposed (the capture session's call, not the owner's): on a
thin link 500k is what gets through.

---

### N42 — After a fall the preview went black while capture and publish carried on

**Status:** reproduced and explained 2026-10-26; mended (PR #26), and the mend seen to fire on a device 2026-10-27 against
the stuck state forced by a debug-only trigger; the race itself not reproduced on demand
**Where:** capture app · the viewfinder's native preview (`CapturePreviewView`, StreamPack `PreviewView`) · the record

In the first run of the session N41 rejoined (2026-10-26, stg, sid 4516d82a), the phone fell, and after the fall
the preview on the phone went black. The owner: the preview was black only in that run, after the fall, and good
after the relaunch. Capture and publish carried on: r2 read stg's programme_phase events, and the relay went waiting
→ live at 16:24:41.8 and kept camera frames on air at 30 fps, output 2.6–5.5 Mb/s, with no loss until frozen →
reconnecting at 16:26:16.8, 9.6 s after the app process exited (16:26:07.17, the force-quit). The owner watched the
YouTube recording of that run: "I don't see any blank or black screen, a few seconds of logo then streaming". So
viewers had a real picture throughout; the black was the on-phone preview only, and the camera → encoder path kept
working. Cloudflare has no recording of it (stg: `recording_seconds` 0), so the evidence is the owner's look at
YouTube. How the preview went black is unknown; one candidate is the preview surface lost and not re-attached.

The harm was indirect. The black preview led the operator to force-quit, a reasonable reaction, and the force-quit
caused the real outage: the replay shows the compositor's "Camera reconnecting, back shortly" scene (score bug and
match card still showing) from 16:26:16.8 to 16:26:51.8 UTC, about 35 s with no camera. The phone was publishing
again from 16:26:12.9 (its `live` line); the rest of the gap is the relay's, under compositor Owed 108 (r2's
hypothesis is the input rebuild backoff; not ours to fix). So the app's `live` is not when viewers get the camera
back: here they got it 39 s later.

Candidate record lines, not built: frames encoded while the preview is not running (r2's suggestion), and its
mirror, the preview's state (attached, surface valid, frames shown), which would have caught this one.

**Repro (2026-10-26, 23:25, stg, NE2211 on USB, release build of main `03c6af5`).** The box went black at once on
going live, with no fall and no touch. Logcat: at 23:25:44.73, after the turn to landscape (surface changes at 43.57
and 44.24), the androidx CameraViewfinder (1.4.0-alpha13, inside StreamPack 3.2.1's PreviewView) closed its surface
request, destroyed its SurfaceView, attached a new one and logged "Wait for new Surface creation." No surface came.
The hierarchy dump: PreviewView and CameraViewfinder at 1280 x 720, **the new SurfaceView at 0 x 0**. A SurfaceView
with no size gets no surface. One forced layout from outside (`wm size 1080x2300`, then `reset`) made it 1280 x 720
and the picture came back at once (screenshot at 23:30, LIVE 0:04:35), with nothing restarted: the camera and the
encode had run all along. So the black is a lost layout. React Native lays out its native views itself, with no
ViewRootImpl pass to catch a layout asked for during a layout, and ExpoView's posted `measureAndLayout` re-measures
only what still reads as asked (inferred; the stack of the swap was not captured). R-990P's fall fits: the phone
turned, and the viewfinder swapped its surface.

**Mend.** `CapturePreviewView` checks its preview's tree once a second while attached; `PreviewRelayout` (pure,
tested in core, every guard mutated once) asks for a layout when a shown view waits for one or has no size at two
checks in a row, and the view lays the preview out at the encode's size with every view under it marked. One
`preview-relaid {reason: requested | empty}` line an episode.

**Device evidence (2026-10-27, run R-C5WC, NE2211 on USB, debug build of `fa65034` with Metro, stg).** The race could not be forced:
in a release-build run that morning the viewfinder swapped its surface four times and each new one came within about
15 ms, so the mend had nothing to do. So a debug-only trigger (`PreviewSeam`, filled by `LoseSurfaceInstaller` as
`HttpSeam` is; `adb shell am broadcast -a com.seazn.capture.debug.LOSE_SURFACE -p com.seazn.capture`) lays the
SurfaceView out at 0 x 0 and asks nothing of its parents, the stuck state of 2026-10-26. It tests the mend, not the
race.

- Paired, waiting: forced at 12:50:08.491 (box black in the shot straight after); `preview-relaid {reason: empty}` at
  12:50:09.989; the surface 1280 x 720 again at 12:50:09.999 and the picture back in the shot at 1 s, nothing restarted.
- Live, on SRT: forced at 12:52:25.020; `preview-relaid {reason: empty}` at 12:52:26.135; picture back in the shot at
  1 s, the broadcast live throughout. (The strip's TROUBLE in those shots was the uplink, from 12:52:06, before the
  trigger: backlog, then drops and loss, and the regulator's cut and climb.)

---

### N43 — The web's record allow-list does not carry three keys the scoring runner writes

**Status:** open — deferred to the next record contract change (web); owner ruling 43, 2026-11-02, is what added two of them
**Where:** capture app · `src/hooks/scoringRunner.ts` (`stallFields`, `sayAsk`) · `src/services/recordContract.ts` (`fitLine`) · web record contract (vendored at `f0feab16c`)

`fitLine` keeps only the keys in `RECORD_LINE_KEYS` (104, the web's own list) when Send record goes to Seazn, and drops
the rest of that line's fields; Share record writes the record as it is. Three keys the scoring runner puts on a line are
not in the list, so a record sent to Seazn has the line without them and a record shared by hand has them:

- `said` on `scoring.stalled`: the rules version the server last named (the stall's reason is `rules`, `held` is the
  one the phone sends under). Without it a sent record shows the stall and the version held but not what the server
  wanted.
- `foreign` and `queued` on `scoring.ask` (ruling 43): how many events another scorer made while the phone held `queued`
  taps. `scoring.asked {answer}` is whole, since `answer` is on the list.

Nothing is lost on the phone, and the line is still there in a sent record with its event name, its level and its other
fields, so a reader sees that a question was asked and how it was answered. The counts are what a web-side reader of the
sent record cannot see.

A fourth line, `scoring.dropped {reason, count}` (review of the whole branch, 2026-11-03), needs nothing from the web's
list: both keys are on it, so a sent record carries the line whole. It says that `count` taps left the queue without
counting (the pad's "Not recorded" line, once however many), and why: `reason` is the server's own upper-snake word, or
`NO_LONGER_LEGAL` when the phone's check dropped them against the ledger, or `OTHER`. The key is `reason` and not `code`
because the scrub masks any field named `code` (`NEVER_KEYS`). Web follow-up, with the keys above: the record reader
should know the event exists, since a record without it hid every such drop.

**Deferred, not mended:** a key goes in the web's list only through a web change and `pnpm contracts:vendor`, and the
test that holds the two lists equal (`recordContract.test.ts`) then moves with it. Asked for with the next change to the
record contract, `said`, `foreign` and `queued` together. Until then the counts are read from a shared record.

---

### N44 — After a lost beat the phone was deaf to a Go live for a minute, and a held Go live looked like nothing happened

**Status:** fixed on `feat/court-stream` (court stream Task 13: P1, P2 and review fix rounds 1 and 2); the device re-check
on the NE2211 against staging is open
**Where:** native core · `Heartbeat.kt`, `BeatCadence.kt` (`retryMs`) · `Projection.kt`, `SnapshotWire.kt`
(`pairing.starting`) · capture app · `src/hooks/useUnpair.ts` (`START_ANSWER_WAIT_MS`) · `StreamColumn.tsx` ·
`ContinueCard.tsx`, `CodePanel.tsx` (Home while starting)

Two things seen in Task 13's device check of the court stream, both native-owned.

**The deaf minute.** A beat timed out at the server's 60 s cadence. `HeartbeatState.failed()` kept the last send's time,
so the next beat waited the whole 60 s, and a Go live the desk gave in that minute reached the phone up to a minute late.
The rule now (the controller's ruling, fix round 1):

- A _passing_ failure brings the next beat forward: no answer (a transport failure), a beat given up at 10 s, a 408 or a
  5xx. The next goes 5 s after the failure, then 10 s and 20 s for the second and third in a row; from the fourth the
  cadence decides. Never later than the cadence (a retry only brings a beat forward), never sooner than 5 s (the poll
  floor, `BeatCadence.MIN_POLL_S`). A 2xx resets the count.
- Any other 4xx (400, 404, 422, …) keeps the cadence: the server answered, and a retry would get the same answer.
- A 429 with no Retry-After keeps the cadence; with one, the beat goes when it ends, even past the cadence.
- Every failure in a row takes a step, a 4xx included, though a 4xx brings no beat forward itself; only a 2xx resets the
  count. Kept so on review (fix round 2, the controller's ruling): the steps stay bounded at the cadence whatever the mix,
  one counter is simpler than one per class of failure, and a test pins it (a 404 then a 503: the retry comes 10 s after
  the 503, `HeartbeatTest`).

Rejected: retrying at the cadence (the old behaviour): it is the deaf minute. Rejected: a flat 5 s retry (P1 as first
built): when the server is in trouble every phone at the venue would beat every 5 s, twelve times the 60 s load at the
moment it can least take it, and it retried answers that cannot change. The held cadence (10 s) is untouched: its first
retry is the 5 s, and the 10 s and 20 s steps are never sooner than the cadence, which then decides. Two pins moved with
it: a heartbeat that fails forever while live beats at 10, 15, 25, 35, 45 … 595 s (60 failures in 600 s), and N37's
offline stopped beat at 8, 13, 23 and 33 s (4).

**The silent hold.** After the 3 s hold, native posts start and waits for the answer for up to its HTTP bound (8 s,
`Http.TIMEOUT_MS`). All that time the screen still read Ready and "Waiting for Go live" over an enabled Go live, so the
operator could not tell the hold took. Native's snapshot now says so: `pairing.starting`, true in Paired from the post
until its answer, and only in Paired (`Phase.ended()` keeps the pairing, so an end with the start unanswered would
otherwise carry it into Ended). It is a non-telemetry field, so it is published at once. JS words it: Go live becomes a
disabled "Starting…" plate with no hold on it, the tally reads Connecting, and the line is the operator's own "Opening
the link.", the line its Arming says, so nothing moves when the server answers Started. A failed answer clears it with
the start-failed line, and Go live comes back.

Native ignores an unpair while a start is in flight (`Pairings.unpair`), so a Forget, a court Leave or A7's Confirm sent
then was dropped at the 5 s give-up, with the code kept. `useUnpair` now waits for native's answer to the start, bounded
at 17 s (`START_ANSWER_WAIT_MS`), then unpairs after a failed start or answers `held` for one that armed; the unpair then
has its own 5 s. The bound was 10 s (the 8 s HTTP bound with room); fix round 2 (the controller's ruling) raised it to
outlast the bridge's backstop (`BridgeCore.ANSWER_BACKSTOP_MS`, 16 s), the latest native answers a start, so a slow
answer is never given up as no answer. An unpair sent just before the start showed reaches native while it is in flight
and is ignored, so the wait asks again once the start is answered (fix round 2). Chosen over hiding Leave and Forget while
starting (the other way the fix round 1 ruling allowed): one place covers all three callers and the reopen gate's own
clearing, no control appears or disappears under the operator's finger, and the tap is honoured rather than dropped. Fix
round 2 (the controller's ruling) adds, on Home only: while the start is in flight, Forget on the Live Stream card and
A7's Unpair & open are disabled, not hidden, and the card and the sheet say "Opening the link." in place of "Waiting for
Go live"; the wait still covers a tap that lands just before, a court Leave and the reopen gate.

**Open:** "Opening the link." is a routine line, so on an uncharged or warm phone an advisory caption wins the strip
(AGENTS §6's two tiers); the Starting… plate and the Connecting tally still say it. An urgent line for it would be the
owner's call.

### N45 — Another app that took our camera on air made the phone reconnect, not put the slate up

**Status:** found in the court stream's device check (NE2211, dev build, SRT, staging, 2026-11-17); fixed on
`fix/camera-taken-on-air` (core and glue, Kotlin tests through the real machine), fix round 1 after review; the device
re-check is open
**Where:** native glue · `CaptureRun` (`lostByDevice`, `busyByDevice`, the probe) · `CameraAvailability` (`taken`,
`probed`, `busyOpen`) · `VendorLines` · `EngineHost` · `CameraWatch` · `CameraProbe` · `StreamerAdapter` (`busyOpens`,
`probeCamera`, `slate`) · relates to N21, F-P5-10, F-S4-1, the S1 design's decision 7

**Evidence** (the session record, secrets stripped):

- 15:19:34.0Z `adb shell am start -a android.media.action.STILL_IMAGE_CAMERA`, while live: the system camera app opened
  the back camera, ours.
- 15:19:35.525 StreamPack's `CameraUtils`: "Camera 0 has been disconnected"; 35.533
  `camera-lost {from: device, attempt: 5}`; 35.868 `readiness {camera: false}`. No `camera-taken` line followed, and
  no slate.
- 39.775 `video-stalled {cause: no-video, msSinceAdvance: 3061}`, then `connecting {srt, attempt: 6}`. Its start met
  "Camera 0 is in error 2" (40.127) and `CameraController` "Error to add target stream", and carried on: connected
  at 41.123 with no picture.
- 46.128 `video-stalled {no-first-frame}`, attempt 7 (error 2 again at 46.221); 51.676, attempt 8.
- 15:19:50 the app was brought to the front, and the camera app let the camera go; 53.406
  `resumed {cause: video-stalled, outageMs: 13631}`.

The server composited its own "Camera reconnecting" slate, so viewers were covered. The phone never said
`stream.status.cameraTaken` ("Camera taken by another app — slate on air"), and it reconnected the uplink three
times in 13 s, which no reconnect could cure.

**Cause.** The slate path exists and was never told. `Input.CameraContended` makes the camera `taken`: the slate on
air with silent audio (decision 7), the stall watchdog held, the snapshot degraded `camera-taken`, and
`CameraReleased` reopens the camera (F-P5-10). That input came only from Camera2's availability callback, which was
built for another app opening _another_ camera (P5's WhatsApp call, F-P5-9), and which skips every event for our own
camera's id, since our own opens make it unavailable. An app that opens _our_ camera evicts us, and Camera2 says so
only as our device's disconnect, which only StreamPack's log carries. F-S4-1 heard that log as a loss and, with an
attempt held, only marked it ("the attempt's own paths decide"). So the machine kept the camera `own`, the watchdog
read the missing video as a stall and rebuilt the transport, and each rebuild's start opened the camera into the
other app's hold, which StreamPack logged as error 2 (`ERROR_MAX_CAMERAS_IN_USE`) and swallowed.

**The fix** (PR #62; items 4 to 7 are fix round 1, after review I1, I2 and M1 to M3, on the controller's rulings):

1. With an attempt held, a loss of our camera is another app's take. The capture tells `CameraContended` once
   (`CameraAvailability.taken`, the busy open's rule), so the machine's own path runs: the slate up, the watchdog
   held, `camera-taken` in the record and the snapshot, and the strip's `stream.status.cameraTaken` (JS unchanged).
   The endpoint stays open on the same attempt. With nothing on air a loss is still built afresh (F-S4-1).
2. StreamPack's busy errors (1 and 2) are a word of their own (`VendorLines` to `busyOpens`), read only with an
   attempt held: a take, `camera-lost {from: busy}` then `camera-taken`. A reopen that lands on a camera another app
   still holds, whose open StreamPack fails and swallows, is so taken again, where the watchdog would otherwise
   reconnect 3 s later and churn. With nothing on air the open's own paths read it, as before (I4, I-2).
3. The slate's end gives the mic back. `slate(false)` returned before unmuting when the source was already a camera,
   which on air it always is (the reopen swaps the camera in before the machine takes the slate down). StreamPack keeps
   the mute on the audio input's processor (`AudioFrameProcessor.isMuted`, javap), so after any reopen on air the
   broadcast stayed silent, and so did the next one on the same streamer, until a rebuild. Found by reading the path;
   never seen on a device. Review M2: the mic now comes back after the swap to our camera, never over the slate.
4. **A take always ends without an "available" (review I1).** The first cut's only release was Camera2's available
   for the camera the other app held, and it may never come: the device check's error 2 (`ERROR_MAX_CAMERAS_IN_USE`)
   means the holder sat on another id, hidden from our watch, and our own id went available once, at our eviction.
   The slate would have stayed up until Stop. Now, while the slate is up, the capture asks Camera2 itself whether our
   camera opens (`CameraProbe`: open, close at once, answered once closed, bounded at 2 s, never beside a camera
   source of StreamPack's): every 5 s, and at once on a word that it may be free (Camera2's available for any camera,
   `onCameraAccessPrioritiesChanged`, the app's return to the foreground). An open tells the take over and the
   machine reopens the camera under the slate: `camera-probe {ok: true}`, `camera-released`, `camera-reopened`, and
   `camera-resumed` at its first frame, within 5 s of the holder letting go. A refused probe keeps the slate and
   writes `camera-probe {ok: false, error, failures}` at the first and then once each 30 s; its error word is Camera2's
   reason (`in-use` for a holder on our id, `max-in-use` for one elsewhere, review M3). The probe never touches the
   transport: no rebuild, reconnect or stop comes from it. Re-review R1-C1: it probes only a take of OUR camera, and
   frees only ours. Another app's take of another camera (F-P5-9, a call on camera 1) is never probed: a probe would
   open ours beside the call, and the reopen it brought mid-call was never measured, where F-P5-10 measured that only
   a reopen after the release healed the noise. So the call's release reopens ours, as before. With both taken (the
   call's open also cost us our device), the probe frees ours and the call's release, the last, tells the take over.
   Re-review R1-M2: Camera2 cannot cancel an open asked, so a probe that times out waits up to 1 s more for that
   open's close before the capture's queue moves on, where a reopen would open our camera a second time beside it.
   Re-review 2, R2-I1: a take found at the start (C7: a Go live into another app's hold, such as a remote start while
   the camera app is open, which N28 lets go ahead) is our camera's too, and is probed. It read as ours in name only,
   so with the holder on a hidden id the slate stayed up until Stop. R2-M2 (the controller's ruling): Stop and unpair
   never wait behind a probe. They abandon it, so the endpoint closes and the camera is released at once, and the
   probe's own callbacks close what the open asked brings. Anything else waits for its answer, a reconnect's Connect
   included: that is a known cost of up to 3 s when Camera2 answers no open within 2 s, past `START_BOUND_MS`'s
   one-second margin, so the machine's connect timeout speaks first and C6's late-open path closes the attempt.
5. Our own camera's available is no release of the capture's own take of it: our eviction says it too, before or after
   the take, while the other app still holds the camera. Its probe decides. Off air (a new open of ours asked) it is
   the release again, as I3 has it.
6. **A busy word makes our open reports no open (review I2).** StreamPack 3.2.1 can report a source open after its
   open failed busy. Javap: `CameraSource.startPreview` and `startStream` both report it once
   `CameraController.addTarget` returns, and `addTarget` opens the device outside its catch, which covers only the
   session's start. So a failure of the session is swallowed and reported as an open, for the preview and the stream
   alike, and a failure of the device's own open throws for both; which stage a busy failure comes at is device-only.
   Read after the busy word's take, such a report told the take over, and the machine reopened a held camera and
   reconnected twice in 10 s (the review's probe A, now a machine test that failed before the fix). The word is marked
   as it is heard, before its take is queued, and only a new open asked clears it: the preview's busy failure tells a
   take from outside the queue (C7 I-2), and a report read before a queued mark told that take over. Re-review R1-I2:
   the mark is set only while a broadcast is held, and ends with it. Marked off air, it blocked the preview's own
   reopen (`PreviewView` restarts the preview each time its window shows, with no open of ours asked) from telling an
   error-2 take over once the holder let go, and Go live stayed disabled until a camera switch or an unpair (the
   re-review's probe G, now a test). Re-review 2, R2-M3: round 2 justified the scope by a failed preview open that
   throws and reports nothing, which javap contradicts. The reason is that off air nothing reconnects: a false open
   costs at most a start that meets busy, which is probed (item 4).
7. **Review M1.** A camera lost at every open (a device error, no other app's) was reopened at every release with no
   cap. A take that comes back within 10 s of a probe telling the last one over is a retake; after three in a row
   the probe waits 30 s, not 5. Re-review R1-I1: that wait is a floor no word shortens. Camera2 announces our camera
   available at every close of it, each loss's and each probe's, and CameraWatch hands each on as a word that it may
   be free, so with words honoured a camera that fails at every open came back about once a second (about 17,000
   record lines an hour, the slate flipping each time). A new slate's probing also drains any word from before it.
   With words at every reopen and every second besides, the machine test reads reopens at 1.1, 2 and 3 s, then 33,
   63 and 93 s: 6 in 120 s, against a bound of 7, and one `camera-probe` line for each. Re-review 2, R2-M1 (the
   controller's ruling): the app's return to the foreground goes through the floor, since the operator is there. One
   probe per return, at once, never a loop: with the camera still failing, the next waits the floor out again. One
   probe answers every word heard before it, so a return and Camera2's available that come together are one probe.

**Keyframes and frames while the camera is gone** (the brief's question 4): nothing new. The slate keeps both tracks
flowing. StreamPack 3.2.1's `BitmapSource.startStream` draws the bitmap with `scheduleWithFixedDelay`, every
1/`VideoSourceConfig.fps` (javap), so the encoder gets the slate at the encode's 30 fps and its own 2 s GOP
(`gopDurationInS = 2f`) makes the keyframes; `MuteEffect` writes zeroed buffers, so silent audio frames flow too. The
SRT or RTMPS session never sees a gap. The JVM tests prove the machine asks for the slate and never reconnects; that
Cloudflare packages the slate is a device claim.

**Rejected:** reading Camera2's availability events for our own id as another app's. Our own opens, rebuilds and
reopens make it unavailable too, and StreamPack opens lazily, so the self window cannot tell them apart. And:
honouring a release only after the holder's own "unavailable" has been seen since the take. If that event lands
before the take is processed, the release never counts and the slate stays up until Stop. And (round 1): probing with
the machine's own reopen, which takes the slate down to try, so viewers would see the slate drop every 5 s while the
holder keeps the camera, and a reopen over a held camera has no first frame for the watchdog.

**Residual (re-review R1-M1, by read):** a take of another camera told while our reopen is in flight (between the
1.5 s self window and `camera-reopened`) leaves the machine taken with StreamPack holding the reopen's camera source.
The probe stands aside beside that source, our own available is no release of the capture's take, and the reopen's
busy word, if any, makes its later opens no open. The one exit is the other camera's release, which reopens over the
camera source; a reopen that fails there rebuilds. Or Stop.

**Open, for the device:** whether Camera2 refuses our probe while the camera app is on top and lets it open within
5 s of the app closing, both from Recents and with Seazn brought to the front (the pass criterion: `camera-released`
within 5 s, Seazn not in front); which order the NE2211 delivers the disconnect and the availability events in (the
tests cover both); the slate on the programme; the mic audible after the reopen; how often
`onCameraAccessPrioritiesChanged` fires on the NE2211. A disconnect that is no other app's (a camera service restart,
a device policy) now reads "Camera taken by another app — slate on air" until a probe opens the camera (the copy is
the owner's call, review M1); a camera disabled by policy keeps the slate up and is probed every 5 s, with a line
each 30 s, until Stop. Re-review 2: which stage the NE2211's busy failures come at, so whether they report an open
(R2-M3); a Go live with the camera app open, then closed, ending the slate within 5 s (R2-I1); and an abandoned
probe's open landing beside Stop's swap back to our camera (R2-M2), which Camera2 settles by its own eviction rules.

### N46 — An outdated build's court claim read as a missing destination, and a stopped match could not be restarted or explained

**Status:** found in the court device check (NE2211, dev build, staging, 2026-11-19); the server's half fixed on web #1265
(merged at web main `1cec787a09`), the phone's on `fix/court-device-findings`; the device re-check is open
**Where:** contracts at web `1cec787a09` (`capture-beat.v1.json`'s `$defs.refusal`, `autoRefusal`) · native core ·
`ServerWord.kt` (`AppOutdated`) · `Pairings.kt` (`Verdicts.paired`, `held`) · `Pairing.kt` (`UnpairReason.APP_OUTDATED`,
`AutoRefusal.MATCH_STOPPED`) · `Bodies.kt` (`ENDING`) · capture app · `statusKey.ts` (`pairedKey`, `AUTO_REFUSED`,
`LINE_TIER`) · `engineSelectors.ts` (`selectHeard`) · `CodePanel.tsx`

Three things seen with a court code on staging.

**An outdated build looked like a lost destination.** A build older than the court stream claimed a court code and every
beat was answered 404. Native counts a beat's 404 while paired and stays paired, so the phone held the pairing, its
foreground service and its wake lock, and never heard a 2xx. With no answer, the waiting fields kept their defaults (no
destination), and the strip said "Waiting for the organiser to pick a destination": an urgent line, about a destination
nobody had read, asking the organiser for something that would not help. Web #1265 answers a court claim from a build
below `COURT_MIN_APP_VERSION` with 426 `app_outdated` (503 `unavailable` while no minimum is set). The phone now reads it
as its own word: a beat's 426 naming `app_outdated` (the X1 rule, `Bodies.ENDING`) is `ServerWord.AppOutdated`, and
while paired or Arming it unpairs with `unpaired.reason: app-outdated`. JS forgets the code, goes Home and names it in
the panel a scan of a code that needs a newer app already shows: "Update the app" / "This code needs a newer version of
the app." A 426 is the answer to a claim. From Armed on a broadcast is held, and a claim whose 2xx was lost still rides
every beat there (only a 2xx clears it, `SessionMachine.answered`), so a 426 there is counted and the broadcast runs on
(review M1; `AnswerTableTest` carries such a claim on air through three 426s). On the code check a 426 is no evidence (`NoEvidence`), and on the start it is the start's unknown refusal, as any
unnamed 4xx there is.

Chosen over staying paired with a strip line: a build below the minimum can never be answered otherwise, so a pairing
kept for it would hold the service, the wake lock and a beat every minute for nothing, and a line on a screen the
operator has walked away from says less than Home's panel, which stays until it is closed. The unpair forgets the code,
so the next scan claims again and, if the build is still outdated, is told again.

Separately, the strip no longer says the destination line before the server has answered at all. Native holds the
waiting label "" until the first 2xx beat or code answer, and the contract's label is 1 to 200 characters, so an empty
label is a pairing nobody has answered, whatever its beats fail on. Until one lands the line is "Pairing this phone…"
(routine), on a court code and a fixture's alike; a refusal or a start in flight still says its own line first. There
was no "not found" line to show instead: a 404 that names `not_a_stream_code` is the server's refusal of the code, and
any other 404 is a page, not the server, so neither is something the operator can act on from the strip.

**A stopped match could not be restarted.** The court's only match in play was stopped by hand (the desk, this court
phone's Stop hold or a handover), and the server latched it: no automatic start, and the court phone's Go live hold did
not start it either. Fixed on web #1265: the desk's Go live or the court phone's hold starts a latched match. Nothing on
the phone changed for it.

**A latched match gave no reason.** Nothing on the court phone said why the match did not start. Web #1265 adds `autoRefusal: "match_stopped"` to the court's waiting answer. Native reads it into `pairing.autoRefusal` (an
unknown word is still no refusal), and the strip says "Stream stopped — hold Go live to restart", urgent, as the other
refusals of a court's automatic start that need a person are. It is one line at 640 × 360 in all four languages (en
283.9, es 284.7, fr 290.4, nl 294.1 dp of 298; `stripTextFit.test.ts`). It names the phone's own hold and not the desk,
since the operator reading it holds the phone.

**Open, for the device:** the 426 panel. To see it on this build, staging's `COURT_MIN_APP_VERSION` must be above this
build's commit count (its build number, `appVersion` `1.0.0-<count>`; AGENTS §11), and a court code claimed again; the
stopped line after the court phone's own Stop and after the desk's, and the hold starting the latched match.

---

### N47 — A 2 s GOP sat on Cloudflare's floor, and its jitter set off `ERR_GOP_OUT_OF_RANGE`

**Seen:** staging, 2026-11-23, a Seazn-hosted stream of about 9 min over SRT (camera input
`36083d622acb214b4e13556847c61161`, session `9fc5acc1-8d6a-4910-84c7-99d1b252b246`, 22:25:24Z to 22:34:39Z).
Cloudflare's live-input alerts reported `live_input.errored` with `ERR_GOP_OUT_OF_RANGE` twice, at 22:27:26Z and
22:30:18Z (the Seazn-hosted session's webhook rows). The stream played on; nothing a viewer saw.

**Measured, three ways:**

- Cloudflare's ingest analytics (`liveInputEventsAdaptiveGroups`, sampled, the phone's own GOPs before any re-encode):
  243 stored segments, `gopDuration` min 1986 ms, avg 1999.7 ms, max 2012 ms. `liveInputEventsAdaptive` (sampled) holds
  `INPUT_GOP_OUT_OF_RANGE` at 22:27:26Z.
- The recording's 240p rendition (Cloudflare's transcode), every keyframe: 276 gaps, 225 of them under 2.000 s, from
  1.986 to 2.012 s, one 2.098 s outlier near 284 s.
- The same rendition, every frame (16 620 decoded): every GOP is exactly 60 frames; three frame gaps over 50 ms, the
  longest 100 ms.

**Cause:** the encoder (`gopDurationInS = 2f` at 30 fps, `StreamerAdapter.kt`) makes a GOP of 60 frames, and the
frames' timestamps jitter by a few milliseconds, so a GOP lands either side of 2000 ms. Cloudflare's requirement
(Start Stream Live, re-read 2026-11-23) is a keyframe interval "between 2 and 10 seconds"; 2 s is the floor, and about
half the GOPs were under it. INFERRED: the alert fires on some of those, not all (two alerts for ~225 short GOPs; the
rule is not documented), so the trigger is the floor, not a long or variable GOP. Cloudflare's troubleshooting page
suggests starting at 4 s.

**Fix:** `gopDurationInS = 3f` (owner, 2026-11-23: "Ok 3s"). 3 s is a second from the floor whatever the jitter, inside
2–10 s, and costs the relay about 1 s more wait for a keyframe at a start or a reconnect (the reconnect note under
Cloudflare's input recommendations above, which named 2 s). 4 s, Cloudflare's suggested start, was not chosen: it
doubles that wait for no gain the floor needs.

**Rejected:** a peer session's first recommendation, a fixed 2 s GOP "with 1–2 s recommended", was from memory and was
withdrawn; the phone was already at a fixed 2 s.

**Verified on the device** (NE2211, build 1322, staging, 2026-11-23, session `622904ac-7e5d-4beb-8cd6-9154b1f79b02`,
camera input `97a92a152f07602a891edccb4709527f`, about 6 min, 23:10:35Z to 23:16:23Z): Cloudflare's ingest analytics
held 71 sampled GOPs at min 2995 ms, avg 2998.5 ms, max 3001 ms, with no `INPUT_GOP_OUT_OF_RANGE`; the Seazn-hosted
session's webhook rows for the stream (four `ingest_status` rows) held no `live_input.errored`. The sampled events also
held two `INPUT_DISCONNECTED` at 23:11:08Z and 23:11:15Z with no webhook alert and no gap in the relay's view (live at
23:11:12.8Z, 30 fps throughout). Not the phone's publish: its record of the run (R-310M) holds one `connecting`/`connected` pair (SRT, attempt
1, 23:10:33.5Z), `live` at 23:10:34.5Z and no reconnect until `broadcast-ended` at 23:16:22.3Z. INFERRED, the peer
session's read: the relay's first SRT pulls of the camera input while it booted (23:10:50Z to 23:11:12Z).

---

### N48 — A start that took over 8 s read Failed, and the record could not say why

**Seen:** N47's verification run (NE2211, build 1322, staging, session `622904ac…`, record R-310M). The operator's Go
live hold was asked at 23:10:20.649Z and read `start-answered answer=Failed` at 23:10:28.660Z, 8.01 s later: the start
POST's own timeout (`Http.TIMEOUT_MS`, 8 s). The server started the broadcast anyway: the next beat (23:10:32.5Z) said
`Open`, and the phone armed and went live from it (`cause=operator`), as designed. The record said only `Failed`, so a
timeout and a 503 read the same.

**Fixed (phone):** `start-answered` now carries a failed answer's detail under `error`, a plain word the scrub keeps:
the status (`503`, `not-json`, `401-not-refusal`) or `no-answer:` and the client's exception class name, which was
`no answer: <class>` with a space and would have been masked (`StartTest`, `HttpTest`; the allow-list's `error` reason
says so).

**Not the phone's alone:** the Seazn-hosted start answering after 8 s. Measured by the Seazn-hosted session from its
server rows (2026-11-23): the POST arrived 23:10:22.78Z (about 2.1 s after the phone sent it: network and TLS), and the
server answered only after provisioning, at 23:10:31.25Z: two Cloudflare `create_live_input` calls in series (1.83 s,
then 0.96 s for the programme input) and the Fly machine create (5.0 s), about 8.5 s on the server and 10.6 s from the
phone's send. Not the relay booting, which follows the answer (an earlier inference here, wrong). Over 30 days on
staging, YouTube operator starts averaged 5.0 s on the server (max 6.5 s) and organiser starts reached 12.4 s, so 8 s
with the network was already marginal; the second input pushes it over. The web's side is queued (its Phase 4: create
the inputs and the machine at once, or answer 202 before provisioning). The phone's timeout (`Http.TIMEOUT_MS`, 8 s, one
client for every request, under the core's 10 s give-ups) is unchanged.

**Fixed (phone), the owner's ruling (2026-11-23, "Pending until beat"):** a start that gets no answer (a timeout, a
reset, a host not resolved: `no-answer:`) is not a failure. It stays pending in the pairing's `StartAsks`, the snapshot
keeps `pairing.starting`, a second hold is ignored as one in flight is, and `waiting` beats do not end it; a beat that
arms the phone does, with the beat's cause. Only when no beat has armed it 20 s after `start-asked`
(`StartAsks.START_CONFIRM_MS`) is it the start failure it was (`START_FAILED`, `START_ERROR`). The record keeps
`start-answered answer=Failed error=no-answer:…` and adds `start-pending`, then `start-unconfirmed` at the deadline. An
answer that is a failure (a 503, a 404, a 429, a body no rule reads) still fails at once: the server answered, so it
did not start. Leaving the pairing drops the pending with it (`StartPendingTest`). While it is pending the beats confirm it: one goes
at once with the no-answer, then every 5 s (`BeatCadence.RETRY_MS`, the poll floor) until it clears, so a 60 s poll
cannot leave the 20 s without a beat.

**No fix, two more lines in the same record:**

- One beat answered 503 at 23:11:14Z, while the relay booted; the next, at 23:11:22Z, was 200. A beat's 5xx is no
  evidence (`NoEvidence`) and one is counted and passed over, as designed.
- The bitrate regulator cut 3000k to 1210k for backlog between 23:13:51Z and 23:14:44Z (lost 224, 164 and 69 packets,
  send buffer 1.2–1.7 s) and climbed again from 23:15:41Z. Not the 3 s GOP: Cloudflare's per-minute upload time, as a
  share of the GOP's duration, peaked at 1.25 in this run and at 1.37 in N47's 2 s run, so both runs' uplinks fell
  behind at times; the largest GOP was 1401 KB (3 s at about 3.7 Mb/s). INFERRED: the phone was on Wi-Fi (adb reached it on
  the LAN); the record names no network.

---

### N49 — A switch from 4G to Wi-Fi on air waited 22 s for a stall, and the regulator then held the floor unseen

**Seen:** staging, 2026-11-24, record R-RTRF, session `5e5403ce…`. The operator moved the phone from 4G to Wi-Fi at
about 09:55, on air over SRT. The record, verbatim:

```
09:55:08.980 bitrate from 3000000 to 1354464 reason backlog egressBps 3362272 dropped 0 lost 0 sendBufferMs 1131
09:55:10.982 bitrate from 1354464 to 677232 reason drops dropped 378 sendBufferMs 2049
09:55:12.983 bitrate from 677232 to 500000 reason drops dropped 240 sendBufferMs 1902
09:55:30.373 not-delivered cause stalled stalledMs 21615 lagGrowthMs 21883
09:55:30.373 connecting srt attempt 17
09:55:31.131 connected srt attempt 17
09:55:32.134 resumed srt cause not-delivered outageMs 1761
09:55:39.412 delivered
```

No `bitrate` line follows, to the auto-stop at 10:04:24. The phone showed "Weak signal. Still live." around 09:57 to
09:59 on clean 5 GHz Wi-Fi with 0% ping loss. There is no `network` line. Cloudflare showed the input at 0.55–1.35 Mb/s
from 09:55 to the end, against 2–3.3 Mb/s before. Cloudflare's input events: `INPUT_GOP_OUT_OF_RANGE` and
`INPUT_DISCONNECTED` at 09:55:37–38, then `TIMEOUT_READING_FROM_INPUT` and `INPUT_DISCONNECTED` at 09:56:07 and
09:56:15. INFERRED: all of them were the old 4G connection's, dying with a group of frames cut off; the new connection
(attempt 17, 09:55:31) was never dropped, since the camera input's `statusEnteredAt` stayed at 09:55:31.659 until
10:04:25.

**The viewers' gap:** about 22 s on the phone (the switch to the stall verdict), then about 45 s more. INFERRED (fix
round 1, 2026-11-24): Cloudflare held the old 4G publisher as the input's source until its read timeout
(`TIMEOUT_READING_FROM_INPUT` at 09:56:07), so the playlist did not move although the new connection was up. Meanwhile
the relay retried every few seconds and read 0 B (the seaznstream session's evidence). The relay's part is the web's.

**Two causes on the phone:**

- **The switch was never told.** `NetworkWatch` reported only a change of `NET_CAPABILITY_VALIDATED`, and the default
  network was validated before and after, so the machine heard nothing. The SRT socket stayed on 4G until the delivery
  watch's stall verdict (`stalledMs 21615`) started a new ingest session; that reconnect took 0.76 s.
- **The floor poisoned the raise cap, silently.** From 09:55:12 the target sat at the 500k floor. Each later backlog or
  drops cut recorded 500k as the rate that failed, so the raise cap was 80% of it, 400k, under the floor, for 5 min
  after the last such cut, and no raise could happen. A cut that does not move the target wrote no line, while it still
  moved the last-cut time that shows Weak signal. INFERRED, from the regulator's rule (only a cut in the last 30 s shows
  Weak signal): the cuts went on at the floor to about 09:59, and the cap held the target at 500k after them. Why the
  link backlogged on clean Wi-Fi is not known: the record names no network, and no floor cut wrote a line.

**Fixed (phone), the owner's go-ahead (2026-11-24, "do both A and B"):**

- **A.** A cut that cannot lower the target (it is at the floor already) keeps the rate that failed before it, and so
  does a failing drop's halving at the floor (`BitrateRegulator.failedAt`). It still moves the last-cut time: a backlog
  at 500k is a real poor uplink on the path the phone sends on, so Weak signal stays true and a raise waits 30 s after
  it. A cut that lowers the target, a clamp onto the floor included, names the rate it left, as before, and that rate
  still caps raises for 5 min. Cuts at the floor are now said as `bitrate-floor`, at most once a minute
  (`FLOOR_LINE_MS`), with the rule of the cut, the count since the last line, and the reading's `egressBps`, `dropped`,
  `lost` and `sendBufferMs` (`BitrateRegulatorFloorTest`, `SessionMachineBitrateRecordTest`).
- **B.** The core's `DefaultNetwork` tells a validated report from another network than the last validated default as
  `Input.NetworkSwitched`, stamped with the attempt in hand; `NetworkWatch` only feeds it the network's handle. The
  first network is not a switch, nor one validated after the last was lost (its socket dies with it). The validated
  fact is told exactly as before. On air, on the attempt in hand, with no outage, the machine replaces the attempt at
  once as a new ingest session does (`StartNewSession`, on the transport in hand, RTMPS after a fallback included),
  with a hold from the switch. Every switch writes `network-switched` with its `result`: `replaced`, `in-outage` (an
  outage or its hold is in progress, so no second replace starts), `stale` (an attempt replaced since) or `not-on-air`
  (`DefaultNetworkTest`, `NetworkSwitchTest`). The snapshot's cause while it reconnects is `uplink-lost`: a new word
  would have to be taught to JS's snapshot reader and status line, which this fix leaves alone. The delivery watch's
  thresholds are unchanged.

**Fix round 1 (review of B, 2026-11-24):**

- **Judged against the attempt's network.** B judged a switch against the last validated default, which a loss
  forgot, so a fast hand-off (`onLost(4G)`, then Wi-Fi validated under SRT's peer-idle timeout of about 5 s, while the
  4G socket lives on through the new route) was told as no switch. `Input.Network` now carries the validated network's
  handle (`DefaultNetwork` tells it whenever validated is new or the network is another), the machine keeps the default
  between phases as it keeps the validated fact, and each attempt keeps the default it was asked on
  (`Session.attemptNetwork`), which a loss never forgets. `Input.NetworkSwitched` and the glue's attempt stamp are gone.
- **A switch while an attempt connects.** B only recorded a switch during a replace in flight (`in-outage`), so 4G to
  Wi-Fi to 4G inside a ~1 s connect left the new socket on Wi-Fi. A connecting attempt asked on another network is now
  replaced once it connects, never torn down mid-connect; one that ends up back on its own network is not. Connected
  and before its first frames, it is replaced at once, keeping its outage.
- **A replaced switch is a new link.** The regulator forgets the rate the old link failed (`BitrateRegulator.newLink`),
  which clears Weak signal; the target and the last cut stand, so the tested raise still gates the climb.
- **The delivery watch.** A replaced switch starts the watch's ingest session again, as a not-delivered verdict does,
  and no verdict comes for `SWITCH_GRACE_MS`, 45 s, after it (INFERRED, from the gap above: a verdict at ~20 s would
  replace the good new socket too). A look inside the grace keeps no lag history but its own, so the lag the held
  publisher built up is not read as growth after it.
- **Unsaid floor cuts.** Cuts at the floor after the last `bitrate-floor` line are said when the session ends, under
  the last cut's rule, with no reading (`FloorCuts.closed`).
- The `network-switched` words are now `replaced`, `pending`, `same`, `between-attempts` and `not-on-air`; a switch
  away from no network (the first, or after a loss) writes a line only when it replaces.

**Not built: binding the SRT socket to a network.** No SRT socket is bound to an Android `Network`, so after a switch
the old socket's packets, its shutdown included, are INFERRED to leave over the new network from a new address, which
Cloudflare ignores. srtdroid 1.10.1 exposes no file descriptor and no `srt_bind_acquire` wrapper (its libsrt 1.5.7
exports the C symbol only), and its libsrt carries the "SRTO_BINDTODEVICE is not supported on that platform" branch.
`bindProcessToNetwork` would pin every socket of the process, the beats' and JS's HTTP included. Recorded for later;
built since, under **Binding** below.

**Device-only, not yet seen:** that Android tells a default switch as the new network's `onCapabilitiesChanged` with
no `onLost` of the old one (INFERRED from the missing `network` line), and that the new socket opens on the new
default.

**Not the phone's:** two Go live holds at 09:42:43 and 09:42:49 failed `AlreadyLive refusedSid` for the session the
phone had already ended; the web's to fix.

**Batch 2 (the engine scan S1–S12 and the reviews of 98c12ffa, 2026-11-24).** Owner rulings of the day: one PR for
all; S2 "Back off, never stop", doubling; the cause split below. Numbers marked DEVICE-UNVERIFIED are worked from the
records and the code, not seen on a phone.

- **The cause split, the own link (built).** `StuckWatch` (`LinkStuck.kt`) reads the regulator's link samples: on SRT,
  at the 500k floor, with the send buffer at 75% of the latency or more (1500 ms at Cloudflare's 2000, the
  descriptor's `cred.srt.latencyMs`), for 5 readings over at least 5 s, the attempt is replaced at once as a new ingest
  session, keeping or opening the outage's hold, with a `link-stuck` line (new kind). R-RTRF's 4G death (1131, 2049,
  then 1902 at the floor) reads stuck 13 s before its playlist verdict, if the buffer stayed high after the record's
  last reading (INFERRED); the 2.4 GHz Wi-Fi run (1020, then 627) never does. DEVICE-UNVERIFIED. RTMPS reports no
  buffer, so only the playlist verdict covers it.
- **S2, the cause split, past the phone (built).** A not-delivered verdict with the own link healthy waits 0, 4, 8,
  16, 32, then 64 s before its restart, staying at 64, and publishes meanwhile; `delivered` resets it and cancels a
  waiting restart. A link cut in the last 30 s (Weak signal) restarts at once. The line carries `count` and `retryMs`.
  The 20 s verdict stays as the safety net.
  **Amended by R-S1** (owner, 2026-11-30, "Wait, don't restart"; stall fix C, N56): a `lagging` verdict with the own
  link healthy no longer restarts at all. It is waited out, and the broadcast reads "Viewers' picture is delayed"
  (`broadcast.viewersDelayed`, `viewers-delayed {state}` lines). Only `stalled` restarts, on this ladder, and never
  within 10 s of a lock, a wake or a focus change (`Transitions.TRANSITION_QUIET_MS`; a `restart-held` line). A lagging
  verdict on a link cut in the last 30 s restarts as before.
  **Amended again by the owner** (2026-12-01, "Restart after 3 min (Rec)", after reading F-P5-13; review I1): F-P5-13's
  clean phone gained about one segment a minute while Cloudflare fell about 500 s behind real time, "the backlog was
  never packaged", and "the fix was a new session", so waiting alone has no end. The delayed word that holds for 3
  minutes (`LaggingCeiling.LAGGING_CEILING_MS`, 180,000 ms, monotonic) outside every transition window goes to this
  ladder once, as a `lagging` verdict through the normal path (the window and the 30 s release still apply), with one
  `lagging-ceiling {ms}` line. The word holding starts the 3 minutes; a measured look once the word is off (growth
  under 10 s), or a transition's window, starts them again, and a look under 20 s while the word holds does not (round
  3, the controller's); a failed fetch leaves them; any judgement starts them from zero for the new connection. Before
  merge the ceiling went only on a raw `lagging` verdict (20 s of growth) once due, so a drip of 10–20 s a minute held
  the word with no restart; a due ceiling now goes at the next measured look while the word holds, and the word alone
  starts the count, after a window too (pre-merge item 1, closing re-review round 3's Minor 3; the controller's rulings,
  2026-12-01: the count starts whenever the delayed word holds, "whenever the delayed line has been on for 3 minutes",
  and a due ceiling on a poor link restarts through the stuck ladder).
- **S1 (built).** Below-floor rebuilds: three in a row go at once, then each waits 30, 60, 120, then 240 s from the
  last, publishing the slow picture meanwhile; one window at both floors starts the count again. Session 8's 54 in
  19 min would have been about 8. The shed and silenced-mic waivers stand. `video-stalled` carries `count` and
  `retryMs` on a below-floor rebuild.
- **S3 (built).** A drop that halves or restores the target writes `bitrate {from, to, reason}`, with `drop-halved`
  or `drop-restored`.
- **S4 (built).** An attempt that published 25 s clears the fallback count however it ends: a rebuild, a new ingest
  session or a switch, not a drop alone.
- **S5 (built).** The delivery watch's configured segment is the GOP, 3 s (`Encode.GOP_MS`, which the glue's
  `gopDurationInS` reads), so stalled shows after 9 s; the not-delivered verdict stays at 20 s, its own constant.
- **S6 (built).** Before the first frame no hold bounds the retries. The first minute of failures is as before; then
  the retry waits 4, 8, 16, then 30 s, and `connect-failed` is said at most once a minute with `count`, its retry's
  `connecting` line held back with it. After live nothing changes. `warmingDeadline` was parsed and never read:
  deleted, since the server ends a warming session itself and says so on a beat.
- **S8 (built).** Snapshots go up to JS at once when what they show changes, and otherwise about once a second, not
  every tick (`BridgeCore.EMIT_MS`). JS reads a silent engine only after 3 s (`ENGINE_SILENT_MS`).
- **S12 (built).** A failed snapshot writes `snapshot-failed {error, count}` (new kind): the first at once, then at
  most one a minute, the class name only.
- **Review minors (built).** (a) The switch grace ends once the playlist advances in the new session. (b) A reconnect
  after a drop or a stuck link on another network than the publisher's gets the grace too. (c) `DefaultNetwork` carries
  the handle in reports that are not validated. (d) A look inside the grace shows no lag (null, not 0).
- **S7 (built, the small part).** A `LinkageError` from the facts read (an OEM API missing) is counted and said as a
  facts failure, never held against the process, so it no longer ends a pairing. Stickiness for the capture stack's
  own tasks is unchanged; no live trigger was seen.
- **S10 (rejected).** `DescriptorAsks.GIVE_UP_MS` is not unreachable by the tests: `DescriptorAsksTest` ("an ask in
  flight blocks the next until it is given up at 30 s") kills the mutation `sinceMs >= GIVE_UP_MS` → `false`.
- **Backlog.** S9: a hung RTMPS connect holding the capture queue needs a read of komuxer's connect (cancellable or
  blocking) before any change. S11: the two test files near 1500 lines (BridgeCoreTest is 1406 now; S7's test went to
  a file of its own).

**Batch 2, review fixes (2026-11-24).**

- **Stuck replaces back off, and only an undelivered picture is replaced.** A stuck verdict acts only once the playlist
  has not moved for 6 s, two 3 s segments (`StuckReplaces.STUCK_UNDELIVERED_MS`): a choppy picture still delivered is
  never replaced; R-RTRF's 4G death had not moved for about 7 s, so it still fires. Stuck replaces in a row
  (`StuckReplaces`, across attempts): two at once, then 15, 30, 60, then 120 s from the last; 30 s of readings not
  stuck while the playlist moves starts the count again. `link-stuck` carries `retryMs`. DEVICE-UNVERIFIED.
- **A stuck replace starts the delivery watch's ingest session again**, as a not-delivered restart does, so the old
  attempt's stall no longer brings a second replace about 13 s into the new one.
- **The meter keeps every peak.** Each facts read takes the meter's peak and resets it, and S8 sends every other
  tick's snapshot, so the bridge carries the loudest peak read since the last send into the next one. The facts are
  still read at every publish, and tick-late still observes every publish.
- **Held lines are said.** A session that ends writes `connect-failed {transport, count}` for the failures its minute
  held back; `snapshot-failed` says its held failures when a snapshot goes up again or the session ends.
- **The cause split is judged again while a restart waits**: a link that turns poor goes at once, and a restart at once
  for a poor link is no step of the ladder (`count` stays).
- **What proves a path is publishing from the attempt's first frame**, not the connect (`FallbackPolicy.proved`).
- `Transports.link` gives the regulator's commands to `regulatedCommands`.

**Binding (2026-11-24).** Each SRT socket is bound to the network its attempt was asked on, before its connect, so
after a switch the old socket's packets, its shutdown included, are meant to leave over 4G while 4G lingers, and the new
socket is pinned to Wi-Fi. DEVICE-UNVERIFIED.

- **The network.** `Command.Connect.network` (no default: every Connect states it) carries `Session.attemptNetwork`, the handle `NetworkWatch` reports
  (`Network.getNetworkHandle()`). The NDK's `android_setsocknetwork` takes that handle as it is, so no `android.net.Network`
  object is needed and core holds no platform type.
- **The call.** srtdroid 1.10.1 has no fd getter and no `srt_bind_acquire` wrapper, and libsrt 1.5.7 exports the C
  symbol. A JNI shim of our own (`src/main/cpp/srt_bind.c`, `libseazn_srt_bind.so`, C only, no new dependency) finds
  `srt_bind_acquire` with `dlsym` in the libsrtdroid.so srtdroid already loaded (`RTLD_NOLOAD`), once for the process
  (`pthread_once`). It makes a UDP socket
  of the ingest address's family, binds it to the network, binds it to a wildcard address, and hands it to libsrt, after
  every socket option and before the connect. The SRT socket's id is read by reflection (`CoroutineSrtSocket.socket`,
  then `SrtSocket.srtsocket`, kept for an app that minifies).
- **Never fatal.** Every outcome is one `srt-bind` line (new kind): `bound`, `no-network`, `unavailable` (the shim, the
  socket id, libsrtdroid or the symbol, with `op` and a class name) or `failed` (`op` socket, network, bind or acquire,
  with `errno-<n>` or libsrt's `srt-<n>`). Anything short of `bound` connects unbound, as before.
- **A failed acquire** (review of 002dec1e): libsrt's state for that SRT socket is unknown, so the sink closes it and
  connects a fresh one, made with the same options (`fresh`), unbound; the line adds `action: fresh-socket`, and the
  close's class as `rootError` if it threw. The UDP socket is left open, since libsrt may have closed it already, and
  binding then stops for the process, every sink included (`AcquireStop.PROCESS`, `op: disabled`), so at most one is
  left.
- **The switch.** `BIND_SRT_TO_NETWORK` (`srt/connect/SrtBind.kt`) ships on; off, nothing is bound or said.
- **Close order.** A replace runs `disconnect(previous)`, which stops and closes the old endpoint and its socket, before
  the new `connect` (`CaptureRun.reconnect`), so the old socket's shutdown goes out before the new socket opens, on the
  old socket's own network. That the shutdown reaches Cloudflare, and that Cloudflare then lets the new connection take
  the input at once, is INFERRED and device-only, as is everything the shim does.

**Batch 2, re-review of d006c2dd (2026-11-24).**

- **`snapshot-failed` keeps its minute on recovery.** A snapshot that goes up again says the held failures only once a
  minute has passed since the last line, and every line restarts the minute; the rest wait for the next such
  recovery or the session's end. Failures and recoveries by turns write at most three lines in two minutes.
- **One fault, one ladder (the controller's ruling, applying the recommendation).** A not-delivered restart for a poor
  link waits out the stuck ladder's wait (`StuckReplaces.waitLeftMs`) instead of going at once, and counts as its step;
  the first two still go at once. A waiting restart whose link turns poor goes once that ladder allows it. A link that
  stays poor restarts on 15, 30, 60, 120 s, not every 20 s.
- **Going live says the start's held failures** (`connect-failed {transport, count}`), as the session's end does.
- **A stuck verdict refused** by the 6 s gate or a replace's wait keeps its run (`StuckWatch.refused`), so it acts at the
  first reading the gate allows.

**Batch 2, re-review of 28f46d54 (2026-11-24).** A poor link's restart waits out the stuck ladder, judged at the
verdict; while it waits, once the link is no longer poor (Weak signal lapses 30 s after the last cut), it goes at the
sooner of that wait and the delivery ladder's time from the verdict, as the delivery ladder's step
(`Deliveries.recovered`, `OnAir.recoveredAtMs`). A link still poor keeps the stuck wait.

### N50 — A start held by a call no cancel ends would have held the capture queue past its bound

**Seen:** not on a device. The engine scan's S9 (2026-11-24) asked whether komuxer's RTMPS connect, which
`CaptureRun.connect` bounds with `withTimeoutOrNull(START_BOUND_MS)` (14 s, C6 I-1), is a cancellable suspend or a
blocking socket call. A cancel ends only a suspend; a blocking call holds the queue, and the Stop, unpair and release
queued behind it, until it returns.

**Read (javap of the jars the module pins, no sources in the Gradle cache):**

- StreamPack 3.2.1, `streampack-rtmp`: `RtmpEndpoint.open` runs on its `ioDispatcher` (`withContext`), takes the
  endpoint's `Mutex`, and calls komuxer's `RtmpConnectionBuilder.connect` with `RtmpClientSettings` all defaults
  (mask 63). `RtmpEndpoint.close` takes the same `Mutex`.
- komuxer 0.5.0, `rtmp`: `connect` wraps the TCP connect and TLS in `withTimeout(connectionTimeout)`
  (`withConnectionTimeout`; `DEFAULT_CONNECTION_TIMEOUT` is 10 s, so "komuxer has no timeout of its own" is no longer
  true), then the RTMP handshake and `connect` command, all suspends on Ktor's channels.
- Ktor 3.5.1, `ktor-network-jvm`: `TcpSocketBuilder.connect(host, port)` builds `InetSocketAddress(host, port)`, which
  makes a `java.net.InetSocketAddress` and so resolves the host with a blocking call; then `tcpConnect` opens a
  non-blocking `SocketChannel` and waits in `SelectorManagerSupport.select`, a `CancellableContinuationImpl`.

**So: cancellable, but for one call.** A host that black-holes TCP 443 hangs in `select`, which a cancel ends, and
komuxer's own 10 s ends first. The host's lookup is the call no cancel ends (Android's `getaddrinfo` ignores an
interrupt, as `HostLookup` already says). `HostLookup.warm` looks the host up first, within the bound, so komuxer's
lookup normally finds the platform's cache warm; a resolver that stalls on the second lookup all the same is the
residual. That lookup runs on StreamPack's IO thread inside `withContext`, which waits for its block even once
cancelled, so the start, awaited in the queue, held it past the bound.

**Fixed (phone), for a Stop only:** the start runs as a job of its own, not the queue's child, and the bound ends the
wait for it (`CaptureRun.connect`). At the bound the attempt fails `TIMEOUT` as before; a start that ends within
`ABANDON_MS` (500 ms) of its cancel is closed at once, as before; one that does not is abandoned, and the queue goes on.
That frees a Stop, which needs no endpoint close, and the machine hears the failure at the bound. Its endpoint is closed
once it ends, only while no newer attempt holds the endpoint (C6 CRITICAL) and within the same opening: after an unpair
or a re-pair's new build its late end touches nothing. Tests (`CaptureRunAttemptTest`, "S9 …"): a start holding a real
thread for up to 30 s fails `TIMEOUT` at 14 s and a Stop queued behind it is done before the machine's 15 s; an
abandoned start that ends after the next attempt connected, or after an unpair or a re-pair, closes nothing. Each guard
was mutated once and a test failed.

**Not fixed: an unpair, and the next RTMPS attempt.** An unpair's release runs on the queue (`closed()` →
`parts.release()` → `stopStream()`/`close()`, `StreamerAdapter`), and `RtmpEndpoint.close` takes the same `Mutex` the
abandoned open holds, so the unpair, and everything queued behind it, still waits until the resolver returns. The core
tests do not show it: the fake's release takes no lock. The next RTMPS attempt is not held by the queue, but its own
open waits on that `Mutex`, and fails `TIMEOUT` at its own 14 s bound if the resolver has not returned. Device-only and
not reproduced: it needs a resolver that answers the warm lookup and stalls on komuxer's own.

### N51 — A resumed broadcast already starts on a keyframe, so no keyframe is asked for

**Seen:** not on a device. The owner asked for a keyframe on resume (2026-11-24, spec 2026-11-24-capture-tuning §1,
ruling 4), unless StreamPack already starts each resumed stream on one.

**Read (javap of StreamPack 3.2.1, `streampack-core`):** every outage in `SessionMachine` (a drop, a stuck link's new
session, a stalled video's rebuild, a not-delivered restart) ends in a new `Command.Connect`, and `CaptureRun` stops
the attempt it held first (`parts.stop()`, `held.stopStream()`). `SingleStreamer.stopStream` runs
`EncodingPipelineOutput.stopStreamElements`, which stops the video encoder (`MediaCodecEncoder.stopStream`: a flush,
then `MediaCodec.stop`) and resets it (`resetVideoEncoder`: `MediaCodec.reset`, then `configure`). The next
`startStream` starts the codec from `CONFIGURED` only (`startStreamUnsafe` returns at once from `STARTED`,
`PENDING_START` or `ERROR`), so each resumed stream is a fresh codec session, whose first output frame is an IDR.

**So:** no `requestKeyFrame` on resume; it would ask for what the encoder already does. Open: seeing the IDR as the
first frame after a reconnect, on the wire, is the device check's (spec 2026-11-24-capture-tuning §7, item 6).

### N52 — A reconnect over a network not yet validated broke again, and its retry waited as any other

**Status:** fixed on `feat/provisional-reconnect` (owner ruling, 2026-11-26, option B); spec
`docs/specs/2026-11-26-provisional-reconnect.md`. Device check open.
**Where:** capture app · `SessionMachine` (`Transports.dropped`, `Transports.network`) · `ProvisionalRetries`

**Seen:** record R-SAV6 (staging, 2026-11-26), airplane mode on and off for about 5 s, on air over SRT. SRT
reconnected at 17:55:28.8Z while Android had not validated the network yet, broke again 5.7 s later, and the retry
waited today's 2 s; validation came at 40.2. Viewers were back about 10 s later than they might have been.

**So:** a connection made while the default network is not validated is provisional. Its break retries at once,
within a flap bound of 3 in any 30 s (a sliding window) spaced 1 s, with no step of the never-live ladder; the fallback count already
skipped it. The hold is not skipped: it is the platform's clock. Validation on the network the attempt was asked on
confirms it with no reconnect; on another network, or with none known, it is replaced at once. The record says it with
listed keys only: `connected {validated: false}`, `dropped {retryMs}`, `network-switched {reason: provisional}`.

### N53 — The picture held the floor for 5 minutes after a cut, and Send record had lost the lines that would say why

**Status:** fixed on `feat/regulator-reset-and-record-file` (owner ruling, 2026-11-26: "yes both"); spec
`docs/specs/2026-11-26-regulator-reset-and-record-file.md`. Device check open.
**Where:** capture app · `BitrateRegulator` (`raiseCap`, `newNetwork`) · `SessionMachine` (`network`, `switchedOver`) ·
`RecordFile.read` · `recordSelection.ts`

**Seen:** session 66753ccd (staging, 2026-11-26, about 40 minutes on air over SRT). Twice the bitrate sat at the 500k
floor for 4.5 to 5 minutes with no raise and no `bitrate-held` line: from 20:03:14.8 to 20:08:15.1, and from 20:17:07 to
20:22:07.3. Send record posted the JS ring's last 1,000 lines, mostly `vendor-log`, so the 20:03 lines were not in it;
the shared record (10,662 lines) was.

**So:** F-P5-7's failed-rate cap (80% of the rate that failed, for 5 minutes) held both. In the first it capped raises at
563,040; in the second it was 486,400, under the floor, so no raise could happen. Rule 1: a new network, or validation
after a link remade unvalidated (N52) naming another network handle than the attempt's (or none known), restarts the
regulator from 1.5M with no cap; on the same handle the failed rate and its repeats stand. The record carries no
handle, so the change of network at 20:17 (confirmed by the owner and seaznstream) is not provable from it. Rule 2: a cap under 1M is held
60 s, doubling to 300 s on repeats. Send and Share read native's record file (`readRecord`, AGENTS §2's third call that
answers): Send the code's lines (the contract's A1 and A2) within 1,000 lines and 1 MB, Share every line up to 250,000
characters.

**Cross-check (the same run, from the relay and Cloudflare):**

- The floor holds: 10.8 minutes of the run at or under 0.7M, as designed.
- The 20:17 outage: the phone was off for 5.1 s. Cloudflare held the dead SRT connection until it errored at 20:17:11
  and disconnected it at 20:17:25; the relay rebuilt 5 times and was live at 20:17:33. The recording has no gap.
- The 20:03 relay freeze was 1 s. The phone showed 9 s because it learns of it from the beat, at the beat's interval.
- The relay's CPU was at 80 to 96% all run, with `overlay_half_rate` on from 19:55:41 and 357 frames dropped. That is
  independent of the phone: relay-side, seaznstream's.

### N55 — Packets stamped with the capture time spent SRT's latency on the phone, and a restart began mid-GOP

**Status:** fixed on `feat/stage-a-phone-overlay` (stall fix B; the controller's, within the diagnosis's "needs no owner
ruling"). Device check open.
**Where:** capture app · `SeaznSrtSink` (`msgCtrl`, `write`) · `SrtStartGate`

**Seen:** build 1470 (`11f8c8a9`), NE2211, record R-2Q5Q against control R-9DR4, 2026-11-29. At every lock, wake and
app-focus change on air the app's media threads were starved for 0.3–2 s: the encoder's output was not taken for up to
2 s and then released 42–50 a second, the microphone overran by 220–1159 ms, and 13–20 fps reached the encoder while the
camera held 30. The control and the quiet stretches, foreground and background, had none of it. The restart at
22:38:18, during a lock, dropped 1.58 s of frames at the sink (`frames-gap 1584`) and started its connection mid-GOP.

**So:** our sink was StreamPack's `SrtSink`, which sends each packet with `srcTime` = the frame's capture time and
drops every packet captured before the connection (`connectionTime > packet.ts`). With the capture time, SRT's TSBPD
deadline at Cloudflare is the capture time plus the 2,000 ms latency, so a 1–2 s hold on the phone arrives at or past its
play time with nothing left to retransmit, and the sender sees clean egress (`dropped 0, lost 0`). This deliberately
departs from StreamPack's sink: libsrt now stamps each packet as it is sent (`MsgCtrl` with the boundary only), so a hold
on the phone delays the picture but keeps its whole network budget; Cloudflare gets the same bytes and PTS (since N63,
every PCR in those bytes is rewritten to its frame's PTS less 700 ms, after this gate). The
capture-time drop is replaced by `SrtStartGate`: each connection drops media, audio included, until its first video
keyframe, and always passes the tables (PAT, PMT, SDT); from the keyframe on it passes everything. It reads a frame's
start from the buffer, never from `SrtPacket.isFirstPacketFrame`: StreamPack 3.2.1 sets that flag only when a frame
is flushed at its first TS packet (`TS.kt:139`, `packetIndicator == 0`), so a frame of more than one TS packet never
has it and a tiny one always does (review of `8698db4e`, C1; the first cut read the flag and would have opened only at
a table, mid-GOP, and dropped media after a tiny P-frame). Each `TS.write` fills a fresh buffer, and only its first TS
packet has payload_unit_start (`TS.kt:50–68`), so a frame's first SRT packet starts with the sync byte 0x47 and that
bit. A table has no adaptation field (`Psi.write`); a PES always has one (`Pes.write`), and a keyframe is the PES whose
adaptation field has random_access_indicator and whose stream id is video, 0xE0–0xEF (every AAC frame has
random_access too, so the stream id decides). Any other packet, a frame's tail included, passes only once the
connection is open, so a reconnect drops a frame's tail whose head went on the old connection. The tests build their
packets with a line-for-line port of 3.2.1's `TS.write` (`MuxedTs`). Each connection counts what it drops and says it
once: `srt-gate {state: opened, dropped, ms}` at the keyframe, or `srt-gate {state: never-opened, dropped, ms}` when a
connection that dropped something ends without one (review I2). An open gate passes everything until the next
connection, so it never closes again under one. A fresh attempt's encoder starts on an IDR (N51), so a clean start
loses nothing; a reconnect mid-GOP waits for the next keyframe (3 s at most, N47) instead of sending frames the
receiver cannot decode.

**Open (device):** that Cloudflare no longer falls behind at a lock or a wake (diagnosis §5 step 8), and that a
reconnect's first video packet on the wire is the keyframe, with one `srt-gate opened` line per connection.

**Device check (build 1487, record R-NDKT, 2026-12-01; `docs/specs/2026-11-29-stage-a-device-results.md`):** one
`srt-gate opened` on each of the run's two connections (dropped 12 and 8 packets, after 477 and 435 ms): the gate's own
line says each connection opened once, at its keyframe; no wire capture checked that the first packet sent was the
keyframe. Cloudflare still fell behind at a lock, by less than before: the
recording lost about 3 s at the first lock and about 13 s across the third (24 s locked), and nothing at three Homes;
R-2Q5Q lost about 106 of 314 s (N56). The encoder held 30 fps in and out through the third lock and the regulator saw
no drops, so whether the phone or Cloudflare held the media there is unproven: the record has no per-second egress
line around a transition. **Open:** that line, in the next PR (the owner's ruling, 2026-12-01, "merge now and do one
more fix"). Built on `fix/stall-egress-slate` as N62's `srt-stats`; run on the phone in R-QDX4.

### N56 — A lock or a focus change on air turned Cloudflare's lag into loss, and froze the score

**Status:** fixed on `feat/stage-a-phone-overlay` (stall fix A, C and D; C under the owner's ruling R-S1, 2026-11-30).
The score freeze is accepted (R-S2, the owner's, same day). Device check open.
**Where:** capture app · `SessionMachine` (`Deliveries.fetched`, the on-air tick) · `DeliveryWatch.lagging` ·
`Transitions` · `TransitionWatch` · `PipelineLag` · `MediaThreads` · `ScoreOverlayHost`

**Seen:** R-2Q5Q (N55's run). Each starvation (N55) left Cloudflare's playlist behind real time with the phone's own
link clean. DeliveryWatch's `lagging` rule then restarted a healthy link about 20 s into the lag, which threw away
the media Cloudflare was holding: about 104 of the 106 s lost in 314 s. The restart at 22:38:18 went during a lock.

**So (R-S1, "Wait, don't restart"):** a `lagging` verdict with the own link healthy is waited out, with no restart
until the ceiling below: the plate stays LIVE and the strip's line reads "Viewers' picture is delayed" in caution
orange, a routine line (nothing is lost while it waits and nobody can act on it, so a phone warning may take the line;
AGENTS §6; at the ceiling the restart does throw away what Cloudflare holds). A `stalled` verdict still restarts
on S2's ladder, but never within 10 s of a screen off or on or the activity losing or gaining the foreground; it is
judged again at the first look after the window. The glue reports those changes (`Input.Transitioned`), and each is a
`transition {state}` line while paired. A per-second capture→endpoint lag over 500 ms is a `pipeline-lag {lagMs}` line,
so the record alone shows a hold beside the change that caused it. The media threads the app owns (the SRT sink's,
RTMP's) run at video priority, and StreamPack's own are pinned at video and audio priority.

**Amended after review (the controller's rulings on the review of `8698db4e`, M1, M3, M5, M6):** `lagging` has
hysteresis: it starts at 20 s of lag growth in the minute and ends only under 10 s, so the delayed line does not flap
at the limit, and a failed or garbled fetch holds it as it was (a master saying nothing is live, a switch's grace and a
new session still withdraw it); the `lagging` verdict keeps the 20 s rule. Restarts held by windows in a row are
released after 30 s of holding (`Transitions.HOLD_LIMIT_MS`), with one `restart-released {ms}` line, so transitions
under 10 s apart never hold a real stall for good; a released row holds nothing more, a verdict's backoff wait
included, until a window passes or the playlist is seen delivering. `transition` lines are written only while paired
(Paired to On air). Once 10 seconds within 60 passed 500 ms, in a row or not (round 3, the controller's: a lag over
and under the limit each second is capped too), a lag says one line per 10 s, `pipeline-lag {lagMs, count}`, and a run
of more than 10 in a row ends with one `pipeline-lag {state: cleared, count, lagMs}`, its `lagMs` the largest not yet
said.

**Ceiling, the owner's ruling (2026-12-01, "Restart after 3 min (Rec)", review I1):** waiting has a ceiling, because
F-P5-13 (`docs/specs/2026-09-11-p5-android-results.md`, shape 1) was a clean phone whose playlist gained about one segment a
minute while Cloudflare fell about 500 s behind real time; the backlog was never packaged, and only a new session fixed
it. The delayed word that holds for 3 minutes outside every transition window restarts the link once, through the
normal restart path as a `lagging` verdict, with one `lagging-ceiling {ms}` line (`LaggingCeiling`). The count follows
the word: the word holding starts it, and a measured look starts it again only once the word is off (growth under 10 s,
its hysteresis exit), so a look whose growth dips under 20 s while the word holds does not. On a drip near 20 s a
minute the 3 s segments' sawtooth put looks either side of 20 s, and a count that ended under 20 s would never reach 3
minutes while the operator read "delayed" for an hour (round 3, the controller's). For the same reason the ceiling
never waits for a raw `lagging` verdict (20 s of growth): a drip of 10–20 s a minute holds the word with none, so once
due it goes at the next measured look while the word holds (`LaggingCeiling.verdict`; pre-merge item 1, closing
re-review round 3's Minor 3, which found it held "delayed" with no restart). The controller's rulings (2026-12-01): the
count starts whenever the word holds, after a transition's window too ("whenever the delayed line has been on for 3
minutes"; cost if wrong: a restart a few seconds earlier than a stricter reading); and a due ceiling on a link that
failed lately restarts through the stuck ladder, like any verdict there, since a poor link with viewers 3 minutes
behind should restart (cost if wrong: one extra restart on a bad link). The word starts at 20 s of growth and ends
under 10 s, so a drip that stays at 10–20 s a minute from the start never starts the word, and the ceiling never covers
it (`LaggingCeilingTest`'s drip after restart pins that no second restart comes). At the ceiling the restart throws
away what Cloudflare holds, as any restart does: that is its price for ending the wait.

**Not fixed, the owner's call (R-S2, "Record it, accept"):** the score page's virtual display is in the default
display group, so it powers off with the screen. While the phone is locked on air the score freezes in the video,
reads stale at 30 s and leaves the video at 60 s (`OverlayPolicy`), and comes back when the screen does. A display of
its own group needs a system permission on stock Android. Operator guidance: keep the phone unlocked on the Live
Stream screen during a match.

**Found while fixing it, not fixed (routed):** StreamPack 3.2.1 builds its encoders inside `withContextMutex` on
`dispatcherProvider.default` (`EncodingPipelineOutput.kt:951`, `Dispatchers.Default`), and `MediaCodecEncoder` calls
`setCallback` with no handler (`MediaCodecEncoder.kt:125`). A codec created on a thread with no Looper delivers its
callbacks on the main looper (AOSP `MediaCodec`, from memory: no Android source is installed here), so every encoded
frame's `onOutputBufferAvailable`, and the audio encoder's `onInputBufferAvailable` that drives the microphone read, waits
for the main thread before it reaches the video-priority threads. The main thread is busiest at exactly a lock, a wake
or a focus change. This fits N55's "output not taken for up to 2 s" and "microphone overran" better than thread
priority does. Fixing it means a codec built on a Looper thread of its own, a StreamPack change; prove it first with a
Perfetto trace across one lock (diagnosis §5).

**Open (device):** that a lock on air no longer costs the viewers' picture; that the delayed line shows and clears; that
no restart goes inside a transition's window; and the `pipeline-lag` lines across a lock.

**Device check (build 1487, record R-NDKT, 2026-12-01, 467 s on air; `docs/specs/2026-11-29-stage-a-device-results.md`):**
the recording (`c6ed4f91…`, 400.45 s for about 466 s connected) lost about 60 s, 13% (R-2Q5Q: 106 of 314 s, 34%): the
start and three Homes nothing; the first lock about 3 s; the third lock (24 s) about 13 s while locked and about 25 s
at its stalled restart; the camera app's slate about 17 of 43 s (N57); about 2 s at the stop.

- Home ×3: no not-delivered and no restart (R-2Q5Q's first `lagging` restart, 22:36:32, ended a stall that began at
  22:36:12, during its first Home; its second and third Homes had no reconnect of their own).
- One restart: `not-delivered {cause: stalled, stalledMs: 20290, lagGrowthMs: 33393}` at 09:27:42.75, 10.7 s after
  the third lock's focus-gained, so outside the window, as R-S1 has it; outage 1955 ms, `delivered` at 09:27:51.3.
  The window's hold was not exercised: no `restart-held` line, and the one restart came 0.75 s after the window closed.
- `transition` lines: confirmed (focus-lost and focus-gained at each Home, screen-off and screen-on at each lock).
- `pipeline-lag` lines: confirmed, 515, 508 and 929 ms at the first Home, up to 1101 ms at the locks, 1909 ms (with
  `tick-late 1275` and `frames-gap 1013`) when the camera app took the camera.
- The delayed word: started and ended episodes only, `viewers-delayed started` at 09:27:30.6 (`lagGrowthMs` 21198)
  after the third lock, and again 09:28:36.1 to 09:29:08.5 after the camera app; no hold at 10–20 s of growth, the
  hysteresis's own band, was observed.
- The lagging ceiling: not exercised (no 3-minute drip).
- The encoder held 30 fps in and out through the third lock (OplusFeedbackInfo), so the 20 s playlist stall before the
  restart was downstream of the encoder.

**Still open:** whether the phone or Cloudflare holds the media at a lock (no per-second egress line around a
transition; the next PR, the owner's ruling, 2026-12-01; built as N62's `srt-stats`, run on the phone in R-QDX4); the main-looper
question above; R-S2's freeze and the delayed line's colour on the strip were not recorded in this round.

### N57 — StreamPack 3.2.1 overwrites the adaptation field and PES header of any PES that fits one TS packet

**Status:** proven on the JVM against 3.2.1's bytecode, and fixed on `fix/stall-egress-slate` by padding (below). On
the device (R-QDX4) the pad fires on both streams and padded silence likely plays (not proven: the line has totals
only), but the slate still loses about half its time: the pad does not fix that loss, whose cause is open under N62.
The muted-microphone check is still open.

**Found reading the vendor for the SRT start gate (round 3 of the stall fix; not seen on a device).** `Pes.write`
(`muxers/ts/packets/Pes.kt:53-59`) calls `TS.write` with `stuffingForLastPacket = true` for every frame. In `TS.write`
(`muxers/ts/packets/TS.kt:103-123`) the stuffing branch fires when the payload still to write fits in the packet's room,
and it puts the stuffing at the packet's byte 4 (`currentPacketFirstPosition + 4`): a length of
`188 - payload - headerSize - 1`, a zero flags byte, then 0xFF. For a later packet of a PES that is right, since its
header is 4 bytes. For a PES that fits its first packet, the adaptation field (random access, the PCR) and the PES
header (`00 00 01`, the stream id and the PTS) were already written from byte 4 (`TS.kt:90-98`, `headerSize` counts
them), so the stuffing overwrites them: the packet carries PUSI, a stuffing-only adaptation field, the raw payload
with no PES start and no PTS, and `headerSize - 4` bytes of 0xFF after it.

Which frames: any encoded frame under about 160 bytes (188 less 4, the 8-byte adaptation field and 14 of PES header on
video). Real pictures never are, but a VBR encoder on a static picture (the slate, a still camera) makes tiny P-frames,
and an AAC frame from a muted or silent microphone can be that small too. A demuxer has no PES start to read them from,
so they are dropped, or worse joined to the next. The start gate is unaffected: such a frame is never a keyframe, and it
reads as media either way. The test fixture models it: `MuxedTs` ports the stuffing branch as 3.2.1 has it, from byte
4 (`MuxedTs.kt:69-81`), so the gate's tests meet a tiny frame (`delta(100)`) as StreamPack sends it, mangled.

**Open (device, routed to the build 1471 round):** play back a recording that spans a slate stretch, and a stretch
with the microphone muted, and check the video does not freeze or stutter there and the audio does not drop out or
click. If it does, the fix is a StreamPack change (stuffing after the header, not at byte 4), upstream or in our copy.

**Device check (build 1487, the round meant as 1471, record R-NDKT, 2026-12-01):** another app took our camera on air
(focus-lost 09:27:55.7, `camera-lost` device to busy at 09:27:57.8) and the slate went up; Cloudflare's camera ingest
read errored at 09:28:01.2 (`server-delivery`), 3 s after the slate began. In the recording the slate plays, but its
43 s (09:27:54 to 09:28:37) show as 26 s: about 17 s lost. That fits this finding (a still slate under VBR makes tiny
P-frames) and does not prove it: no frame sizes were read. The muted-microphone stretch was not run. **Open:** the
slate frame-size fix, in the next PR (the owner's ruling, 2026-12-01, "merge now and do one more fix").

**Proven on the JVM (B1, `fix/stall-egress-slate`, 2026-12-01).** Worked from ISO/IEC 13818-1 and 3.2.1's header
sizes: one TS packet holds 162 payload bytes on the video (PCR) stream (188 less 4, the 8-byte adaptation field and the
14-byte PES header) and 168 on audio (a 2-byte adaptation field); AAC goes in as ADTS, 7 bytes, so a raw AAC frame
under 161 bytes is mangled. Two proofs:

- In core's suite (`TsPadTest`), through `MuxedTs` and a demuxer of the test's own: a 161-byte P-frame comes out of
  3.2.1's writer as no PES at all, a 162-byte one whole; a 40-byte frame lands at byte 126 of its one packet behind a
  121-byte "adaptation field", with 22 bytes of 0xFF after it and no `00 00 01` anywhere; AAC the same at 160 and 161.
- On 3.2.1's own bytecode (the aar's classes are Java 18; a scratch copy had each class file's major version set to 61
  so JDK 17 loads it, Java 18 having added no class-file feature): its `TS.write`, `AdaptationField` and `PesHeader`,
  driven as `Pes.write` drives them, carried 6 s of a still 1280×720 picture from ffmpeg (libx264 main, a 90-frame GOP,
  as the slate is: one picture, re-encoded) and 6 s of a silent 48 kHz stereo AAC LC stream at 128k. 176 of the 180
  video frames and **all 283 audio frames** fit one packet. ffprobe read 4 of the 180 video frames from 3.2.1's output
  and no audio stream at all.

So 3.2.1 drops every frame that fits one packet, and a still slate on SRT sends viewers its keyframes and almost
nothing else if the phone's encoder makes such frames, as libx264 did here. That also fits Cloudflare's ingest read
erroring 3 s into R-NDKT's slate (unproven: no frame sizes were read there). That a silent room on SRT sends no audio is
a hypothesis from ffmpeg's AAC encoder, whose silent frames all fit one packet: the phone's MediaCodec AAC frame sizes on
a muted microphone are unread (review minor 6).

**Fixed (B2, B3), without forking StreamPack.** The seam is the SRT path's endpoint: `CaptureEndpointFactory` wraps
`CompositeEndpoint(TsMuxer, sink)` in `PaddedTsEndpoint`, so every frame on its way to the muxer passes it, and RTMPS
(FLV, no TS packets) does not. A frame under `TsPad.MIN_BYTES` (169) is padded to at least that, so it spans two packets
on either stream and its last packet, never its first, takes the stuffing, which 3.2.1 writes correctly there:

- H.264, a non-key Annex-B frame with a slice in it: one filler-data NAL (`00 00 00 01 0C`, 0xFF bytes, `0x80`) after
  its last byte (H.264 7.3.2.7; a filler NAL may follow the slice, never precede it, 7.4.1.2.3). A keyframe is never
  touched: `TsMuxer` puts its AUD, SPS and PPS first, and it is never small.
- AAC: fill elements ahead of the raw block's own (`ID_FIL`; ISO/IEC 14496-3 4.4.2.1, 4.5.2.9): seven empty ones and
  one escaped one make 8 whole bytes, then 14 to 160 payload bytes, so the frame's own bits stay byte-aligned. The
  payload is an extension_payload of type `EXT_FIL` (0000), whose remaining bits are `other_bits`, any value, skipped
  unread; it carries 4 zero bits and then 0xA5 bytes, the values `EXT_FILL_DATA` (0001) requires of its `fill_nibble`
  and `fill_byte`s. It stays `EXT_FIL` (review minor 5, the implementer's choice): those are the bytes B1 proved on
  3.2.1's bytecode, and `EXT_FILL_DATA` would add only values a decoder may check. The block cannot be walked to its
  `ID_END` without decoding it, so the fill goes first. The stream is AAC LC (StreamPack's default for
  `audio/mp4a-latm`), which 3.2.1 sends as ADTS.

The padded frame goes on as StreamPack's own pooled copy (`Frame.copy`), which TsMuxer closes as it closes every frame;
the encoder's frame is closed once, by the wrapper, in a `finally`. Through the same real-bytecode run every frame came
through: 180 of 180 video and 283 of 283 audio frames read, no decode error, and each decoded picture's and audio
frame's MD5 equal to decoding ffmpeg's own elementary streams, so FFmpeg's decoders ignore the pad. Each connection that
padded anything says so once, at its end: `ts-pad {count, bytes, ms, source}` (frames padded, bytes added, how long
after the connect padding started, and `video`, `audio` or `both`). That is the implementer's reading of "one record
line per connection when padding starts, with a count": a line at the first pad could carry no count, so the line
comes at the connection's end and its `ms` says when padding started; a process death loses it.

**Open before the device round (R-QDX4, below, answers part):** a recording that spans a slate stretch plays it whole
(43 s of slate shows as 43 s): no, R-QDX4's slate still lost about half its time; read the AAC frame sizes on a muted
microphone (whether the phone's encoder makes frames under 161 bytes at all): still unread; a muted-microphone stretch
keeps its audio track with no drop-out or click: not separable from the quiet room; one `ts-pad` line per such
connection, and its `source` says which streams were padded: yes. Before R-QDX4 only FFmpeg's decoders had run with
the pad; R-QDX4 ran Cloudflare's ingest, and YouTube has still not been run with it.

**Device check (build 1524, `fix/stall-egress-slate` at `8c73fa82`, record R-QDX4, 2026-12-01, Seazn-hosted).** One SRT
connection for the whole broadcast, 14:24:05 to 14:30:11, and one `ts-pad` line at its end: `count` 404, `bytes` 3788,
`source` both, so the phone's encoders made frames under `MIN_BYTES` on the video stream and on the audio stream (the
line has totals only, so how many of each, and which frames, are not known). Cloudflare's live input history shows the
one connection with no error state. The slate (`camera-lost` 14:29:15.9 to `camera-resumed` 14:29:42.3; logcat: the
app went to the background at 14:29:12.1 and the phone's own camera app opened at 14:29:14.2) is digital silence in the recording `ecb8ab07…` (about −91 dB, about 18 s) and it plays,
as the quiet room (−40 to −61 dB) does throughout; the ledger reads that as the audio half of this finding confirmed on
the device. Likely, not proven: `count` 404 covers both streams and is fewer than the about 840 AAC frames (1,024
samples at 48 kHz) in the slate's 18 s of digital silence alone, so not all of that silence was padded frames, and the
line does not say which were. The slate's picture still lost about 15 of its about 30 s by the match timer in the
picture, while the three locks, with no slate, lost 7, 15 and 4 s with SRT's sender dropping nothing (N62). So the pad
did no visible harm on Cloudflare's ingest and does not fix the slate's loss, whose cause is open under N62, likely
the locks'. The muted-microphone stretch was not separable from the quiet room, so the AAC frame sizes on a covered
microphone stay unread. YouTube has not been run with the pad.

### N58 — Live Stream has no control to switch cameras, so Stage A's camera-switch checks cannot run on a device

**Status:** open, a product call. Older than Stage A: plan A's results reserved the intent with no control ("reserved,
not a defect", `docs/specs/2026-09-30-s1-plan-a-results.md`, item 10).
**Where:** `CaptureEnginePort.ts` (`switchCamera`) · `FakeCaptureEngine.ts` · core `IntentMapping.kt` →
`Input.SwitchCamera` → `Command.SwitchCamera` (the capture run) · nothing in `src/` or `app/`

**Seen:** Stage A's device check, step 3 (build 1468, 2026-11-30): the camera-switch step could not be run, since
nothing on the Live Stream screen switches cameras.

**So:** the intent is wired from the port through native's capture run, and no screen sends it: an inert seam (AGENTS
§13, class 1), by design since S1. Stage A's device list wanted two things from a switch, the score back on the preview
within 1 s of a switch with a static page (the final review's M6, the controller's ruling) and the preview's size after
a switch (Task 5b). Both stay unproven on a device until a control exists; the switch itself is covered only by the
core tests that drive `Command.SwitchCamera`.

### N59 — On air without a score page, Home or a lock still recreates the camera session

**Status:** fixed for the routed path (a page held, Stage A's default) on `feat/stage-a-phone-overlay` (`4ea9baf8`,
`11f8c8a9`) and seen on builds 1470 and 1487. The direct path is closed by N68 (2026-12-02, built, device round
pending): the viewfinder is now always routed. Before that it was open, a follow-up after #81 (the controller's ruling,
2026-11-30: it is the behaviour before Stage A, N28; cost if wrong: an organiser with a refused page gets the old ~3 s
cut).
**Where:** `SixteenNinePreview` (`stopPreview`, `resetPreview`, `settle`) · core `HiddenViewfinder.keepsCamera`,
`KeptPreview` (`Viewfinder.kt`) · StreamPack 3.2.1 `PreviewView.stopPreview`, `CameraController.removeOutput`

**Seen:** build 1468, record R-5J2F (2026-11-30), on air. The app going to the background at 17:08:19 closed the camera
session with both its outputs; the camera came back at 17:08:41 with one. At 17:09:04 a not-delivered (stalled,
`stalledMs` 20116, `lagGrowthMs` 21728) reconnected (outage 1914 ms), which cut about 3.3 s from the recording. The lock
at 17:09:40 closed it again, back at 17:09:45 with a refused configure (N61). The recording's clock ran 1:1 through the
background, so the camera kept capturing and the cut was the reconnect's.

**So:** StreamPack's `PreviewView` stops and resets the preview when its window goes invisible. The reset removes the
camera's preview output, which recreates the camera session, the encoder's surface with it, and the return's set
recreates it again: the N28 and N32 pattern, not a Stage A regression (main's camera wrapper delegates the same way).
Routed, the camera's preview output is the processor's own input, which outlives the window. So on air, with the camera
as the streamer's source, the stop and the reset only hide the viewfinder (`HiddenViewfinder.keepsCamera`), the return's
set finds the same output already added, and the skipped stop and reset are paid once at the broadcast's end
(`KeptPreview.settle`; a reset that throws stays owed, `11f8c8a9`).

On the device: R-2Q5Q (build 1470) created the session once, at 22:34:46, and not again until 22:41:05, after the stop,
across three Homes and four locks. R-NDKT (build 1487, its logcat) created it at pairing and not again across three
Homes and three locks, until another app took the camera at 09:27:57.8. Neither had a crash or a "Can't release video
source output surface".

**Not fixed:** direct (no page held: a refused page or display, or a phone that cannot draw), the viewfinder is the
window's own surface, which goes with the window, so Home or a lock on air still recreates the session twice (the
review of `4ea9baf8`, Minor 2, by read; not run on a device since build 1468).

### N60 — A broadcast started by hand is not stopped after the result, as designed

**Status:** by design, not a defect (A4).
**Where:** the server's automatic stop · the console's "Stream the match automatically" switch · the phone's Automatic
switch

**Seen:** build 1468, the YouTube run (2026-11-30). After the match was decided the panel read "Match decided — still
streaming", and the broadcast went on until the website's Stop at 17:22:31 (R-5J2F).

**So:** A4 (`docs/specs/2026-10-01-s1-amendment-stable-code-design.md`): Seazn stops a broadcast about 3 minutes after
the result is saved only when the console's per-fixture switch ("Stream the match automatically") and the phone's
Automatic switch are both on. That broadcast was started by hand with the console's switch off, so nothing stops it, and
the panel says so.

### N61 — After Stop, the camera HAL refuses the owed camera reset every time

**Status:** open, harmless on a stream code: Stop unpairs (A3), so no preview is left to show. Recorded, not fixed.
**Where:** `SixteenNinePreview.settle` (`real.stopPreview()`, `real.resetPreview()`) · core `KeptPreview` · the
NE2211's camera HAL (`CameraDeviceClient.endConfigure`)

**Seen:** builds 1470 and 1487. After the operator's Stop the kept stop and reset are paid (N59), and the recreate's
configure is refused: `endConfigure: Camera 0: Unsupported set of inputs/outputs provided`, at 22:41:05 (R-2Q5Q), after
the control run R-9DR4's stop too, and at 09:29:36.8 (R-NDKT, its logcat). The same refusal came at the unlock's
recreate on air in R-5J2F (17:09:45, build 1468, before the routed fix; that set held the encoder's surface and the
processor's preview input), and once at the pairing's first configure in R-NDKT's logcat (09:20:33.2), with another
configure straight after it and the camera running.

**So:** the refused reset stays owed (`11f8c8a9`) and is paid by the next hand-over or reset. Its cause is unproven.
**Open:** on a court code, Stop ends the match and keeps the court (O5), so a preview stays on the screen after it.
Whether the refused reset leaves that preview, or the next match's, broken is not known: that path was not run on a
device.

### N62 — The record could not say whether the phone or Cloudflare held the media at a lock

**Status:** built on `fix/stall-egress-slate` (the owner's ruling, 2026-12-01, "merge now and do one more fix"). On the
device (R-QDX4) SRT's sender dropped nothing through any lost span. At lock 2 it sent steadily through 15 s lost,
which points downstream of SRT's sender; locks 1 and 3 are mixed by the reading below, Home 1 and the slate unsettled.
Its stretch cap hid the slate's seconds, fixed before merge (a transition starts a new stretch; core's tests only,
device-unproven). Open: where the media is lost at a transition; the TS tap ran in R-903R, and its finding is N63.
**Where:** capture app · core `SrtStats` (`Transports.link`, `Transitions.heard`, `Transports.connected`) ·
`CaptureClockLine` · `SeaznSrtSink.counters`

**Seen:** R-NDKT (N55, N56): about 3 s lost at the first lock and about 13 s while locked at the third, with the encoder
at 30 fps in and out and the regulator seeing no drops. The record's link reading feeds the regulator once a second
and writes nothing of its own, so whether SRT's sender stalled, queued or dropped across those seconds, or sent cleanly
while Cloudflare held the media, was unproven.

**So:** while on air on SRT, each link reading (about once a second) writes libsrt's own sender counters for that
second as one `srt-stats` line, from a transition (screen off or on, focus lost or gained), a connection's start or a
`pipeline-lag` line until 30 s after the last of them; outside those windows nothing extra, and RTMPS never. A reading
under 500 ms after the last line (a queue that bunched two) is held, and its counts ride the next line, so no second's
sending is lost, and each line says how long it covers. The hold is that short, not a second, because a reading's time
is when the engine's queue reached it: at the busy moments the window is for, a delayed reading can land 700 ms after
the one before, and a one-second hold would merge two seconds there (review minor 1). The window survives a reconnect,
and each connection counts from its own zero. A standing pipeline lag (a line every 10 s) or a reconnect loop keeps the
window open as long as it lasts, about 3,600 lines an hour, so after 120 lines in one stretch (from a window opening
while none was open until it closes) a line is written only 10 s after the last, carrying the readings held since,
until the window closes; the next window starts a new stretch (review minor 2), and so does a transition, even inside
an open window (R-QDX4, below); a `pipeline-lag` line or a connect inside an open window does not, since those are
what a standing lag and a reconnect loop repeat. Send record's 1,000-line cut also
treats `srt-stats` as chatty, as it does StreamPack's `vendor-log`: the broadcast's own lines are kept before either
(`CHATTY_KINDS`). capture-record.v1 has no key of its own for most of these, and the contract allows no new
one, so each takes the contract's key that fits: `sent` packets sent, `dropped` sender drops (libsrt's too-late ones and
our full send buffer's, as every other line's `dropped`), `lost` packets the receiver reported lost, `count` packets
retransmitted, `ms` the round trip, `sendBufferMs` and `bytes` the send buffer (`bytes` left out with no reading: the
contract has it an integer of at least 0, so a null would drop the line), `egressBps` the bits sent a second over the
line's span, `sinceLastMs` that span, and `attempt`. The send rate is worked from byte counts, never libsrt's
`mbpsSendRate`, which the cumulative read (`bistats(clear = false)`) does not give per second. Numbers only: no URL,
key, passphrase or stream id. The window, the hold and the cap are the core's, JVM-tested (`SrtStatsLineTest`); the glue
reports each `pipeline-lag` line as `Input.PipelineLagged` and reads libsrt's `byteSndBuf`, both pinned
(`GlueRulesTest`). Real `srt-stats` and `ts-pad` lines, one with no `bytes`, are pinned to SessionRecord's output
(`EgressLinesVectorsTest`, `scrub/egress-lines.json`) and validated against the vendored contract
(`egressLines.contract.test.ts`).

**The reading, set before the device round:** at a lock that loses picture, a sender that keeps sending at its rate
with a steady buffer puts the hold downstream of SRT's sender, at Cloudflare; a send rate that falls with the buffer
growing, drops or a jumping round trip puts it on the phone. R-QDX4, below, brought the lines and is read this way.

**Device check (build 1524, `fix/stall-egress-slate` at `8c73fa82`, record R-QDX4, 2026-12-01, Seazn-hosted).** On air
14:24:05 to 14:30:11 on one SRT connection, with no restart, reconnect or stall; the record kept 497 lines and dropped
none. 273 `srt-stats` lines: 103,328 packets sent, 27 reported lost and all retransmitted, 0 dropped. Cloudflare's live
input history shows that one connection, from 14:24:07.8 to the client's disconnect at 14:30:12.4, with no error
state. The recording `ecb8ab07…` is 318.7 s for 366.3 s on air, about 48 s (13%) lost, read against the score page's
match timer in the picture (the phone's own overlay), in five spans:

| Span                                              | `srt-stats` there (record)                                                                              | Lost (VOD)                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------- |
| Home 1, focus-lost 14:25:15                       | steady, dropped 0 (the ledger's summary of every lost span)                                             | About 3 s                  |
| Lock 1, 14:27:23 to 14:27:36                      | sender steady at 2 to 5.7 Mbps; send buffer peaked at 652 ms (677 KB) 0.7 s after screen-on             | About 7 s, at the unlock   |
| Lock 2, 14:28:02 to 14:28:15                      | sender steady at 1.3 to 2.7 Mbps, buffer peak 278 ms, lost 0; the encoder about 30 fps throughout       | About 15 s, the whole lock |
| Lock 3, 14:28:34 to 14:28:35                      | one second of 25 packets (255 kbps) with `frames-gap` 1021 ms and `pipeline-lag` 1498 ms, then 7.5 Mbps | About 4 s                  |
| The slate, `camera-lost` 14:29:15.9 to 14:29:42.3 | egress 23 to 258 kbps (a still picture), `pipeline-lag` up to 2353 ms; capped from 14:29:22             | About 15 of about 30 s     |

(The ledger's VOD note gives lock 2's sender as 1.3 to 6.4 Mbps over the lost span.) The five spans sum to about 44 s
of the 48; the rest is not placed. Cloudflare kept the connection with no error and SRT's sender dropped nothing, yet
the recording lost whole spans of picture and sound. By the reading above, span by span:

- **Lock 2:** the sender steady at its rate through the 15 s lost, buffer peak 278 ms, lost 0: the hold is downstream
  of SRT's sender.
- **Lock 1:** the send buffer grew to 652 ms (677 KB) 0.7 s after screen-on, at the unlock that lost 7 s: the phone's
  side of the reading, though the rate held and nothing dropped. Mixed.
- **Lock 3:** one thin second (25 packets, 255 kbps) with a 1021 ms frame gap, then a 7.5 Mbps burst: a falling rate,
  the phone's side, at a span that lost about 4 s. Mixed.
- **Home 1 and the slate:** unsettled. Home 1's seconds were read only as the ledger's summary; the slate's lines were
  capped at one per 10 s from 6 s in (below), so its seconds cannot be read one by one.

So where the media is lost is not settled: downstream of SRT's sender at lock 2, mixed or unread at the rest. The
suspect is the stream's own timing at a transition (`pipeline-lag` lines up to 2.4 s there: the media's timestamps
against when its bytes arrive), unproven.

**The cap bit (R-QDX4).** A stretch open since about the first lock reached 120 lines at 14:29:22, 6 s into the slate,
so the slate got one line per 10 s: the design limit the re-review named. Fixed on this branch before merge (the owner's
"yes", 2026-12-01): a transition starts a new stretch even inside an open window (`SrtStats.transitioned`), so the
seconds after a lock or a focus change get a line each again, but for the first: inside a capped stretch it carries
every reading held since the last line, a span of up to 10 s (the test pins 7 s). A `pipeline-lag` line or a connect
inside an open window still does not reset it (`SrtStatsLineTest`). A run of transitions is not capped: at most one
line a second from the link reading, about 3,600 an hour, held by the record file's own size bound and by Send
record's cut, which keeps `srt-stats` last with `vendor-log` (`CHATTY_KINDS`). Core's tests only: device-unproven.

**Open:** where the media is lost at a transition: downstream of SRT's sender at lock 2, mixed or unread at the rest
(above). Next: a development-only build
that writes the exact bytes the phone sends (after the pad) to files on the phone from each transition and each
connect until 60 s after the last, to compare arrival with the stream's PCR and PTS (the owner's "yes", 2026-12-01; a
local branch, never merged). It ran in R-903R (N63): the phone handed libsrt a continuous, clean stream through both
locks, libsrt dropped nothing, and Cloudflare's recording still lost each lock from its start to the reconnect (about
37 and 26 s); the ledger reads that loss as Cloudflare's for locks 1 and 2. The same bytes showed every PTS trailing its
PCR, by 10 to 863 ms: N63 rewrites the PCR, and the next tap round tests whether that was the cause.

### N63 — StreamPack 3.2.1 stamps each PCR with the time it muxes, so every frame's PTS trails its PCR

**Status:** built (the owner's "Ok", 2026-12-01, to fixing the stream clock, then one more TS-tap round), first with a
500 ms lead, then 700 ms (the controller's ruling after R-S645, below). On the device the rewrite held (R-0ZXK's tap) and
one lock lost about 4 s, where it had lost 26 to 37 s (R-S645). At the 700 ms lead (R-SRRA, build 1549) one lock and a
Home lost nothing in Cloudflare's recording, and the other lock about 22 s, to an uplink choke. One clean lock is one
lock: whether the PCR is why Cloudflare's recording loses a lock is open, and R-SRRA's lock 2 is a follow-up, below.
**Where:** capture app · `SeaznSrtSink.write` · `TsPcrRewriter` · StreamPack 3.2.1 `Pes.write`

**Seen:** R-903R (build 1527, the development-only TS tap on `spike/ts-tap`, NE2211, 2026-12-01 16:26–16:33Z,
Seazn-hosted): on air 345 s, from 16:27:06.4 to 16:32:51.5; Cloudflare's recording `f446ae2e…` is 262.9 s, about 82 s
(24%) lost: about 37 s at lock 1 and about 26 s at lock 2 (each from the lock's start until the phone reconnected),
about 8 of 28 s at the slate, about 3 s at a Home and about 3 s before lock 2 (the ledger's VOD read, ±3 s). The tap,
one file of the bytes the sink handed libsrt after the pad and the start gate (95.4 MB, 89,127 writes, none dropped),
is continuous through both locks and the slate: 30 video and 47 AAC frames every second, PTS in 33 ms steps, continuity
errors only at the reconnects, and a full decode with no error (10,127 video and 15,880 AAC frames). `srt-stats` through
lock 1 read 2.1 to 3.4 Mbps, a round trip of 11 to 62 ms with acknowledgements flowing, losses retransmitted and nothing
dropped; lock 2's `srt-stats` are not cited (the ledger reads lock 1's alone, and logcat carries no record line), so
for lock 2 the clean sending rests on the tap alone. So the phone sent a clean, continuous stream that Cloudflare's SRT
receiver acknowledged at lock 1, and the recording still has nothing from a lock's start to the reconnect: the ledger
reads that loss as Cloudflare's, after SRT's receive, for lock 1 on both readings and for lock 2 on the tap's.

In the same bytes (offline, the tap's own scan): all 10,127 PCRs are on the video PID, each in the first TS packet of a
video PES whose header carries a PTS and no DTS, and every PCR is ahead of its PTS, by 10.4 to 863.4 ms, about 106 ms
on average: about 0.10 s steady, 0.22 s at the Home, 0.48 s at lock 1's start and 0.71 s at the slate (the ledger's).
The PTS never goes backwards.

**Why:** 3.2.1's `Pes.write` (`muxers/ts/packets/Pes.kt:35-39`) stamps the PCR with `TimeUtils.currentTime()`, the
uptime when the frame is muxed, while the PES header's PTS is the frame's capture time (`frame.ptsInUs`). So each PTS
trails its PCR by the time the frame spent between the camera and the muxer, which is what N56's `pipeline-lag` measures
and what grows at a lock, a focus change and the slate. ISO/IEC 13818-1 has each access unit reach the decoder before its
DTS on the PCR's timeline; here every frame arrives already late on it. The lead tracks the Home (0.22 s, about 3 s lost)
and lock 1 (0.48 s, 37 s lost) but not lock 2 (0.15 s, yet lost), so it is a candidate cause, unproven.

**So:** the SRT sink rewrites each PCR before libsrt reads it, without forking StreamPack (`TsPcrRewriter`). For each
whole TS packet whose adaptation field carries a PCR and which starts a PES with a PTS, the PCR's 90 kHz base becomes
the PES's DTS, or its PTS when it has none (always, from 3.2.1), less 700 ms, wrapped to 33 bits, with the reserved bits
set and extension 0. It writes in place on StreamPack's pooled buffer after the start gate (N55), so the send is
unchanged and libsrt, and the spike's tap, read the new PCR; PTS, DTS, payloads, tables and audio are never touched
(3.2.1 puts the PCR on the first video stream only, `TsMuxer.kt:357`). RTMPS has no PCR and is not touched. The 700 ms is
ffmpeg's MPEG-TS muxer's `-muxdelay` default, which OBS keeps and Cloudflare already takes from those encoders (ffmpeg 9
on a libx264 test stream put every DTS exactly 700 ms after its PCR; with no B-frames that DTS is the PTS). The lead is
decoder buffering on top of SRT's own delay, not a share of it, so it adds its length to the end-to-end delay. A frame
reaches the receiver before its DTS on the PCR's timeline only while its lag between the camera and the muxer stays
within the lead of the steady lag: a lag spike above the lead plus the steady lag still arrives late on it (R-903R's
lag reached 0.71 s at the slate and 0.86 s at its peak), where under the muxer's clock every frame arrived late. The first
cut was 500 ms; R-S645 (below) lost about 4 s at a lock's start, where the lag jumped about 0.47 s on top of its steady
lag, close to that margin, so the controller ruled 700 ms (2026-12-01): 200 ms more delay for margin against lag spikes,
the controller's ruling, not the owner's. A PCR with no PES timestamp beside it moves by the offset the last rewrite applied, so the clock keeps its
lead and its order (with none yet it passes as it came); 3.2.1 never writes one: a PES small enough to fit one TS packet
loses its PCR flag to the stuffing (N57), and `TsPcrRewriterTest` proves no fallback over every frame size from 1 to 400
bytes. The 33-bit wrap is handled and is no corner: R-903R's last PCR was 118 s short of 2^33 (the phone's uptime at 90 kHz wraps every 26.5 hours).

Each connection says, in one line at its close, `ts-pcr {count, ms, failed}`: the PCRs rewritten, the most the PTS had
trailed the original PCR (the defect's size; null when none was rewritten), and the fallbacks; a connection with no PCR
says nothing. capture-record.v1 has no key of its own for these and allows no new one, so each takes the contract's key
that fits; a new kind in `scrub/allow-list.json` (133 kinds). Tests: `TsPcrRewriterTest` (23, on `MuxedTs`, now with
3.2.1's clocks: a real packet's adaptation field and PES header from the tap are reproduced byte for byte), the sink's
seam pinned in `GlueRulesTest` (`N63 …`), and two real `ts-pcr` lines in `scrub/egress-lines.json`, pinned to
SessionRecord's output (`EgressLinesVectorsTest`) and validated against the vendored contract
(`egressLines.contract.test.ts`).

**Offline check against R-903R's bytes (scratchpad only, not committed), at the first cut's 500 ms:** the rewriter, run
over the tap write by write as the sink handed libsrt, rewrote all 10,127 PCRs with no fallback
(`ts-pcr {count: 10127, ms: 863, failed: 0}`); each new PCR is its PTS less exactly 500 ms, none goes backwards, and no
other byte of the 95.4 MB changed. ffmpeg decodes the rewritten file to the same frames as the tap (26,007 identical
`framemd5` lines, no error either way). The PCR fix's review read the same rewritten file further: two video gaps of
0.73 to 1.02 s at the slate still arrive late on the new PCR, and the PCR intervals over ISO's 100 ms fell from 65 to
16 (the review's reading, not re-run here).

**Device rounds (local `spike/ts-tap-pcr`, NE2211, 2026-12-01, the ledger's; build 1531 at the 500 ms lead, build 1549
at 700 ms):**

- R-0ZXK (17:54–18:03Z): the tap's first file read every PCR its PTS less 0.50 s, each second; the connection's line
  read `ts-pcr {count: 4298, ms: 2073, failed: 0}` (3.2.1's PCR had run up to 2.07 s ahead of its PTS). The round then
  lost its video to a stall restart at a lock (N64), which says nothing of the PCR.
- R-S645 (live 18:06:46 to the operator's stop at 18:11:00, one SRT connection, no stall or restart): Cloudflare's
  recording `67f1f8a3…` is 244.0 s of 254.7 s on air, about 10.7 s (4%) lost, against R-QDX4's 13% and R-903R's 24%,
  read against the score page's match timer: about 4 s at the lock's start (the remaining ~20 s of the lock recorded),
  none at a Home, about 6 s around the camera handover at the slate, about 1 s at the ends. At the lock's start the tap
  shows the encoder's backlog, then a burst (45 frames in a second, 1.57 s of PTS), the pipeline's lag up about 0.47 s,
  and the rewritten PCR still its PTS less 0.500 s exactly. One lock only: not yet proof.
- R-SRRA (build 1549, at 700 ms, a stream code: live 21:15:11.5 to the operator's stop at 21:20:02.1, 290.6 s, no stall
  or restart): a Home at 21:15:58, lock 1 from 21:17:03.5 to 21:17:20.0 (screen off 21:17:05.0, on 21:17:18.7), lock 2
  from 21:17:40.1 to 21:18:01.9, and the Camera app from 21:19:01 to 21:19:22. The tap read 30 fps every second through
  both locks and the Home. Each connection's `ts-pcr` line read `failed: 0`, with `ms` 340 (attempt 1) and 1180 (attempt
  2). Cloudflare's recording (one video) is 256.75 s of 290.6 s, about 33.9 s lost. The page has no clock (cricket), so
  the ledger aligned the recording by events against the phone's own record: its audio gap at 46.74 s is the Home at
  21:15:58 exactly, and its audio gap at 113.8 s is lock 1's screen off at 21:17:05, so the Home and lock 1 lost nothing
  (the first lock continuous in a Cloudflare recording). Its video froze 2.8 s at 21:17:50, so nothing was lost until
  lock 2's uplink choked, and then about 22 s were lost from 21:17:50 to 21:18:15. The camera handover's slate froze
  11.6 s against its 19 s on air (about 7 s lost), and about 4 s were lost at the end and the resume. One clean lock,
  one lock lost to the uplink: not proof of the PCR either way.

**Device check owed (the next tap round, at 700 ms; R-SRRA met part of it):**

- The tap: every PCR is its PTS less 700 ms (63,000 at 90 kHz), extension 0, and the rest of each write is the muxer's.
  R-SRRA did not record it: still owed.
- The record: one `ts-pcr` per connection with `failed: 0`, its `ms` the old defect's size (about 100 steady, hundreds
  across a lock). Met in R-SRRA for both connections (`failed: 0`; `ms` 340 and 1180).
- Cloudflare's recording continuous through several locks, a focus change and the slate: no span lost from a lock's
  start to the next reconnect. Met once, at lock 1 and the Home (R-SRRA); lock 2 and the slate lost spans, lock 2's to
  an uplink choke. Still owed over several locks. If it still loses them, compare each lost span's `pipeline-lag` with
  the lead before ruling the clock out: a lag spike above the lead plus the steady lag still arrives late, so a loss
  there does not clear the PCR.
- The live player and the recording play with sound in step (the PTS did not move). R-SRRA did not record it: still
  owed.

**Open follow-up (R-SRRA's lock 2; not a PCR defect, and not fixed here):** from 21:17:48 to :58 the encoder's egress
ran at 2.7 to 3.1 Mbps against a 1.8 Mbps target (about 1.6 times: the VBR overshoot), SRT's send buffer rose to 2 s, it
dropped 44 to 274 and lost 17 to 195 a second, and the regulator went from 1.8 Mbps to 500 kbps. The link was clean from
21:17:59, yet Cloudflare's playlist stalled for 14.6 s (`not-delivered` with `cause: lagging`, `stalledMs` 14607 at
21:18:14) until the phone's own lagging reconnect (SRT attempt 2, a 1.56 s outage, delivered again at 21:18:22). The
same kind of choke with the phone unlocked, at 21:16:24 to :26 (93 lost, 54 dropped), cost nothing in the recording. Two
causes to look at: the encoder overshooting its target, and Cloudflare not resuming after a heavy loss burst without the
phone's reconnect. Neither is the lock path or the PCR.

### N64 — A stall restart at a lock left the GL thread waiting on the old encoder for good, and no restart after it had video

**Status:** built (the controller's three-part ruling, 2026-12-01, after the dead-video diagnosis), on the same branch
as N63. Its lock round is met (R-SRRA, build 1549, 2026-12-01, below): no stall restart, no rebuild, video never died.
One round, and a restart at a stop and a whole rebuild were not exercised, so those stay device-unproven.
**Where:** capture app · `OverlayProcessor` · `StreamerAdapter.Parts.stop` · `CaptureRun.reconnect` ·
`StallWatchdog.frames` · StreamPack 3.2.1 `EncodingPipelineOutput.stopStreamUnsafe`

**Seen:** R-0ZXK (build 1531, NE2211, 2026-12-01, a stream code; the ledger's and the phone's logcat): live at 17:55:05.
At 17:57:27 the lock (focus lost) starved the camera: the encoder's input fell to 10 fps, a 2,118 ms frame gap, then
`video-stalled {below-floor}` at 8.3 fps and a restart (attempt 2) at 17:57:29.6, the activity paused. From 17:57:30 the
app's GL thread (tid 14627) waited in `dequeueBuffer` on the video encoder's input (`GraphicBufferSource`) for good:
`waitForFreeSlotThenRelock TIMED_OUT … custom timeout -1 … acquiredCount=16` with `mMaxAcquiredBufferCount=16`, a line
a second from 17:57:31.007, 2,058 of them, to the log's end at 18:31:54. No video frame reached the sink after it: 50
restarts about every 5 s, each with the SRT start gate never open and `video-stalled {no-first-frame}`, through the
screen on (17:57:40), focus back (17:57:45) and a camera reconfigure (17:57:46), until `hold-expired {cause:
video-stalled}` ended the broadcast at 18:00:32. A start by hand at 18:01:19 never went live. An unpair and a pair
cleared it with no app restart: the new streamer's GL thread (tid 21904, from 18:06:25.8) drew, and R-S645 went live in
the same process at 18:06:46. The old thread was still waiting at the log's end, 34 minutes on.

**Why:** a stall restart (`Command.Rebuild`) stopped the stream and started it again on the streamer held. 3.2.1's stop
(`EncodingPipelineOutput.stopStreamUnsafe`, `EncodingPipelineOutput.kt:781-796`) flushes the surface encoder
(`MediaCodecEncoder.kt:216`) and resets it to a new input surface (`resetVideoEncoder`), and only then says it no longer
streams (`_isStreamingFlow.emit(false)`, :795). The reset first emits no surface, which queues the old surface's removal
on the GL thread, then makes the new surface and queues its add (`StreamerPipeline.kt:596-606`), so the removal is
always queued before the add, and the window is from the flush to that removal (the review's minor 8 corrected the
wording here). Meanwhile `onFrameAvailable` kept drawing into the old surface, whose output still read streaming. The lock had starved the codec's drain (the diagnosis read its stash go 11
to 16 from 17:57:28.87), so the codec held all 16 buffers, the reset never handed them back, and the GL thread's next
draw waited for a free one with no timeout. Every later post to that thread (the old surface's removal, the new encoder
surface, the viewfinder's show and hide) queued behind it, so no restart's encoder had a frame. A new streamer has a new
processor and a new GL thread, which is why the pairing cleared it. The SurfaceView's `BufferQueue has been abandoned`
at 17:57:29.53 is the paused activity's own view, a red herring (the diagnosis).

**So:** three parts, the controller's ruling (2026-12-01):

- (b) Prevention: the overlay processor draws a camera frame into an encoder output only through a gate
  (`EncoderGate`), checked beside the output's own `isStreaming`. Before it stops a stream that is streaming
  (`Parts.stop`, and `Parts.release`), the adapter shuts it and confirms it on the processor's GL thread: a no-op posted
  there and waited for, at most `EncoderGate.CONFIRM_MS`, 500 ms (the controller's value: the processor's own bound for
  a caller off its GL thread). The next encoder surface the processor is given, which the stop's reset makes, opens it.
  The viewfinder and the proof reader never read it, so the operator's picture and the score layer go on; the proof's
  in-video fact follows the gate. A stop of a stream that is not streaming is not gated: StreamPack resets no encoder
  then, so no new surface would open it. A stop StreamPack makes on its own when the endpoint closes is gated too
  (review minor 1, below); one it makes on an encoder's error is not: (a) is its recovery.
- (a) Recovery: a stall rebuild after a rebuild for no first frame, with no frame since (`Session.firstFrameMissed`,
  across attempts and drops), is whole (`Command.Rebuild.whole`), and so is a Rebuild or a new session whose stop could
  not confirm the gate. The capture stops the attempt, releases the streamer, builds it afresh and connects the next
  attempt, as an unpair and a pair do; the pairing, the broadcast and the score page stay (the page is the engine's and
  outlives every streamer). One `capture-rebuilt {action}` line says why, `no-first-frame` or `gate-timeout`: a kind
  capture-record.v1 already allows, its allow-list text naming both words. The cost: a release does not free a GL
  thread stuck in `dequeueBuffer` (R-0ZXK's 14627, above), so a wedge leaks one thread, its EGL context and the old
  encoder surface's graphic buffers (R-0ZXK's BQDUMP: 16 of about 1.4 MB each, some 22 MB) for the life of the
  process. A whole rebuild of a streamer that is not stuck leaks nothing.
- (c) Waiver: no rate floor is judged within 10 s of a lock, a wake or a focus change (`Transitions.TRANSITION_QUIET_MS`,
  the window `LaggingCeiling` and the held restarts use), so R-0ZXK's 2 s dip and 8.3 fps would have restarted nothing;
  the rates are still taken. Only the floor is waived. A full stop of frames is the tick's zero test, untouched: no new
  video frame for 3 s (`no-video`), or none at all 5 s after a connect (`no-first-frame`). The cost: a picture that
  stays under the floor after a transition is rebuilt up to 10 s later, and transitions under 10 s apart waive it for
  30 s in a row at most (review minor 9, below).

**Review (Opus, 2026-12-01): approved, nine Minor findings, each fixed on the branch or ruled:**

1. StreamPack's own stop when the endpoint closes was not gated. Fixed: the adapter hears the close from the same flow
   (`Parts.endpointClosed`), closes the gate at once with no confirm (`EncoderGate.close`, since that stop's flush has
   started or is about to), and only the reset's new surface opens it again. The first fix also opened it when the
   stream stopped streaming; the scoped re-review found that flag is the pipeline's (`SingleStreamerImpl.kt:111`),
   which drops when the camera input stops, before the encoder's flush (`EncodingPipelineOutput.stopStreamUnsafe`:
   `onStopStream`, then `stopStreamElements`), so it reopened the gate through the window it covers, and over a stop of
   ours that overlapped it (N52's provisional retry). That opener is gone (fix round 1). The flag, read just before the
   close, still orders the close before the reset's add. Ruling proposed for the controller: StreamPack's stop on an
   encoder's error (`onInternalError`) stays ungated, since nothing tells the capture of it before the flush; (a) is
   its recovery.
2. 500 ms could not tell a slow GL thread (lock starvation holds one 0.3 to 2 s) from a stuck one. Fixed: the shut
   returns a `GateConfirm`, and the stop reads it after the stream's stop and the close, so a thread that caught up by
   then is not stuck (`StopGate.of`).
3. The gate opened on any surface added. Fixed: only on a surface it has never had (a weak, identity-keyed set), so
   StreamPack's re-add of the same surfaces (`VideoInput.updateOutputSurfaces`) opens nothing. The scoped re-review
   found a surface never had is not always this stop's: a previous reset's add, held up on a slow GL thread, could run
   after the next shut and open the gate before that stop's flush. Fix round 1: an add opens it only when the GL thread
   has run the marker of the last shut or close before it (the shut's confirm no-op; the close posts one, unwaited).
   Posts run in order, so the reset's add, made after the shut or close, opens it, and one queued before opens nothing.
4. A gate timeout outside a reconnect was dropped. Fixed: a Stop, a Disconnect, a connect that replaces an attempt and
   an abandoned start's late stop rebuild the streamer at once when the gate was not confirmed, as a reopen does
   (`CaptureRun.stopParts`, `capture-rebuilt {gate-timeout}`), so a court's next match gets a new GL thread. An End does
   not, since its release follows; a reconnect keeps its own rule.
5. The confirm's latency was not recorded. Fixed for the record: `GateConfirm.confirmedMs`, and a `capture-rebuilt`
   line after a gated, confirmed stop carries it as `ms` (a plain key capture-record.v1 allows). Not done: the
   dispatch's logcat line. The glue never logs to the console (`GlueRulesTest`, after AGENTS §11's one levelled
   logger), so a stop that rebuilds nothing reports no time; the controller's call between a pinned exemption for one
   line and a record line for every gated stop.
6. Before the first live frame, whole rebuilds had no bound (no hold before live) and the KDoc said otherwise. Fixed:
   the machine spaces them (`WholeRebuilds`): the first at once, then 30, 60, 120 and 240 s from the last (S1's
   below-floor numbers, one free), cheap rebuilds between; a frame starts the spacing again. Proposed, not ruled: the
   one free and the numbers.
7. A whole rebuild whose build fails, not busy, fails the pairing mid-broadcast, sticky for the pairing and, for the
   encoder's configuration, for the process (CD11). Kept so (the controller's ruling), documented in
   `CaptureRun.reconnect` and pinned by `CaptureRunWedgeTest` and `BridgeCoreFailureTest`.
8. Wording, the leak's buffers and an unreachable guard. Fixed: the window's wording (above), the 22 MB of graphic
   buffers per wedge, and the released-processor guard in `shutEncoder`, which would have called a GL thread stuck
   before its release ran confirmed, removed.
9. Transitions under 10 s apart waived the floor for ever. Fixed: 30 s in a row at most
   (`StallWatchdog.floorWaivedSinceMs`, `Transitions.HOLD_LIMIT_MS`), as the held restarts are bounded.

Tests: `StallWatchdogTest` (9 s, a millisecond under 10 s, 10 s and 11 s after a transition, and none; the zero tests
inside the window; a waiver of 30 s at most), `BelowFloorRebuildTest` (the machine passes the transition: the first
below-floor rebuild is 10 s after it; transitions every 5 s waive 30 s at most), `WedgeRebuildTest` (R-0ZXK's shape:
no-video, then no-first-frame twice, the second whole; a whole one that did not help tried again 30 s on, cheap ones
between; before live, at once, then 30, 60, 120 and 240 s apart; one no-first-frame forgotten after frames; a drop
between keeps it), `CaptureRunWedgeTest` (a whole Rebuild, and a gate timeout on a Rebuild and a new session, release
and build before the start; a confirmed gate stays cheap; a failed build answers the connect as nothing held, and one
not busy fails the pairing; a Stop, a Disconnect and a replacing connect rebuild on a gate timeout, an End does not; the
line's `ms`), `CaptureRunAttemptTest` (an abandoned start's late stop on a gate timeout), `BridgeCoreFailureTest` (that
failure on air ends the broadcast and, for the encoder, the process's next pairing), `EncoderGateTest` (the gate, its
500 ms bound, a confirm read again after it, its time, a surface it has had, the close held until a new surface), `StopGateTest`, and
`EncoderGateGuardTest` (the processor's and the adapter's wiring, read from their sources, since JVM tests cannot run
either).

**Device-only:** that the gate keeps the GL thread out of `dequeueBuffer` at a stop; that a whole rebuild brings video
back mid-broadcast with the score page kept; that a lock no longer restarts; that a drop the far end makes (the
endpoint closing) leaves the GL thread drawing, and the next attempt has video; and what the confirm costs a stop on a
healthy GL thread (a frame or two is the expectation), which the record shows only on a `capture-rebuilt` line's `ms`.

**Device check (the lock round it owed; R-SRRA, build 1549, a stream code, 2026-12-01, the ledger's):** met. Two locks
(21:17:03.5 to 21:17:20.0 and 21:17:40.1 to 21:18:01.9), a Home press (21:15:58 to 21:16:14) and the Camera app's
handover (21:19:01 to 21:19:22) on a 290.6 s broadcast: no `video-stalled`, no `capture-rebuilt`, no wedge; the camera
came back after the Camera app (`camera-lost` 21:19:03.1, resumed 21:19:22.1); the tap read 30 fps every second through
both locks and the Home press.

- A lock on air that starves the camera as R-0ZXK's did: no below-floor restart within 10 s of the transition, and the
  picture back on its own. Met: no restart. The tap's 30 fps through both locks says these locks did not starve the
  encoder's input, so R-0ZXK's trigger itself did not recur.
- If a restart happens at a stop: video returns within one connect, with no run of `no-first-frame`; logcat shows no
  `waitForFreeSlotThenRelock TIMED_OUT` on the GL thread. Not exercised: no restart happened.
- If `capture-rebuilt {no-first-frame}` or `{gate-timeout}` appears: video returns after it, the broadcast stays held,
  and the score page stays on the preview and in the video. Not exercised: none appeared.

### N65 — VBR sent 1.4 to 1.6 times its target, so the regulator raised into a choke and fell to the floor

**Status:** built (the owner's "Ok", 2026-12-01, to correcting the encoder's target for its measured overshoot and
raising only into room the link has shown; VBR stays), on `fix/regulator-overshoot`, and its fix round 1 (the Opus
review of 2026-12-02 and the controller's rulings on it, below). The numbers are the controller's within the brief, and
the controller ruled on the three proposed (below). Device round of 2026-12-02 (build 1561, record R-650Z): met for
no cut, no floor, the `overshoot` lines rate-limited and `headroom` with no ratchet; the egress, the drops and the
wire rate were not read, below.
**Where:** capture app · `BitrateRegulator` · `SessionMachine` (`Transports.link`, `connectCommand`) · `LinkMeter` ·
`SeaznSrtSink` · `MediaTally`

**Seen:** R-SRRA (build 1549, NE2211, a stream code, 2026-12-01; the ledger's, and the development-only TS tap's
per-second sizes, marked "tap"): on air 21:15:11.5 to 21:20:02.1. The regulator climbed 1.5M, 1.8M, 2.16M, 2.592M and
raised to 3.0M at 21:15:51.5 on an interval's egress of 3,246,774 b/s. At 2.592M the tap read 391 to 455 kB a second
(3.1 to 3.6 Mb/s), and at 3.0M 413 to 512 kB (3.3 to 4.1 Mb/s), with seconds of 681 kB at 21:16:14 and 809 kB at
21:16:22 (tap). The link choked at 21:16:24 to 26 (93 lost, 54 dropped). At 21:17:48 to 58, in lock 2, with the target
1.8M, the egress read 2.7 to 3.1 Mb/s, the send buffer reached 2 s, with 44 to 274 drops and 17 to 195 losses a
second, and the regulator went from 1.8M to the 500k floor. The tap read the encoder at about 1.84 Mb/s for 1.35M, 2.6
to 3.0 for 1.8M and about 0.8 for 0.5M: 1.4 to 1.6 times its target. The owner's "why blurry": the rate sat at the floor
after lock 2's choke (from 21:17:54) and again after the camera came back at 21:19:25.

**Why:** the regulator's target was the encoder's, and VBR on a busy picture sends well over it. A raise was tested on
the egress its target produced (F-P5-7), so 2.592M passed with 3.25 Mb/s out and the next step asked for 3.0M, which
sent 3.3 to 4.1 Mb/s into a link that had carried 3.25; a cut halved a target whose output was already 1.5 times it.
libsrt's `byteSentTotal`, the regulator's only measure, counts retransmits and SRT's headers, and stops growing when the
link backs up, so it cannot tell the encoder's output from the link's state.

**Not CBR:** constant bitrate would hold the encoder to its target, and the owner's A/B ruled it out for broadcast: on
the relay it cost 15 points of CPU (65% to 80%), 27 fps for 30 and 567 dropped frames, the ladder stepping down
([capture tuning §8](docs/specs/2026-11-24-capture-tuning.md), record R-NBM8;
[encoder diagnostics](docs/specs/2026-11-25-encoder-diagnostics.md)); the brief adds that c2.qti's CBR skips about 6% of
frames and starves I-frames (not re-measured here). The switch stays, off by default.

**So:**

1. The SRT sink counts every packet the muxer hands it, before the start gate and the send (`MediaTally`): the
   encoder's own output, video and audio as TS, whatever the link does. `LinkMeter` makes it a rate beside egress
   (`LinkSample.mediaBps`). RTMPS has none: there the ratio holds what SRT measured, or 1.0. Its `bytesWritten` is
   no substitute (fix round 1, review item 9): it is RTMPS's egress already (`RtmpsLink`'s `bytesSent`), counted after
   komuxer's write drops and stalled by TCP's backpressure, so on a choke it would read the link, lower the ratio and
   ask the encoder for more into it, the reason the brief put the count at the sink. A count ahead of StreamPack's RTMPS
   endpoint is more than a one-file change, so a fallen-back session keeps SRT's ratio: on a picture turned quiet it
   under-asks, a softer picture, never a choke.
2. The regulator's target is the desired output, 500k to 3000k as before. The encoder is asked the desired output over
   the measured ratio of its output to its target (`askedFor`). Each reading's sample, media over the target asked,
   held to 1.0 to 2.0, moves the ratio half the way to it when it is over the ratio and a tenth when under
   (`RATIO_RISE_PERCENT`, `RATIO_FALL_PERCENT`; fix round 1, review item 1, the controller's ruling: fast to protect the
   link, slow to relax). A quiet picture turning busy, 1.15 to a steady 1.5, is asked its corrected target within two
   settled samples, the output 1.30, 1.13, then 1.06 times the desired output, where a tenth took 20 s to close 80% of
   the gap; a busy picture turning quiet relaxes a tenth at a time, so after one busy burst the ratio stays high about
   15 s, a slightly softer picture meanwhile. As designed on a steady picture (the re-review's model): the output sits 4
   to 8% under the desired output, the ratio re-asking the encoder 1 to 8 times a minute in a sawtooth that stays under
   it, with at most 180 `overshoot` lines in 3 h. A reading
   measures only while our camera's frames flow (a frame in the last second, `FRAMES_FLOWING_MS`; never the slate, a
   reopen or a switch), outside N64's 10 s after a lock, a wake or a focus change (`Transitions.TRANSITION_QUIET_MS`;
   fix round 1, review item 7: those seconds' starved frames, R-0ZXK's 8.3 fps, are not the picture's), and 2 s after
   the encoder's target or the frames last changed (`RATIO_SETTLE_MS`); a reading with frames and no bytes at the sink
   starts the 2 s again, as a frames gap does (review item 8), so the muxer's catch-up after it is no sample. A move of
   the desired output asks exactly, and one that leaves the target asked where it was keeps the settle (review item
   3); the ratio alone re-asks at 5% off (`ASK_STEP_PERCENT`); a connect asks exactly. Every re-ask reaches the encoder,
   and the first in a minute (`OVERSHOOT_LINE_MS`) is a `bitrate` line with reason `overshoot` and `count`, the re-asks
   since the last such line, this one included, as `bitrate-held` counts (review item 2, the controller's ruling: the
   review's model wrote 450 to 1,200 lines in 3 h against Send's 1,000-line cap; the cost is a coarser trace of the
   ratio). Cuts, the gate, N53's caps and `afterDrop` act on the desired output, unchanged. `SetBitrate`, `SRTO_MAXBW`
   and the connect carry the target asked.
3. Within a minute of a cut (`ROOM_WINDOW_MS`), a raise takes the output to no more than 90% (`ROOM_PERCENT`) of the most
   egress the link carried cleanly in that minute; a reading with drops, loss or a backlog is carried by no one. Outside
   the minute a raise probes, as F-P5-7 tests it. The room never caps under two floors, so recovery from the floor is
   N53's alone. A new network forgets what the old link carried. Its reach is narrow, kept as belt and braces (the
   controller's ruling on the review's item 4): see the rulings below.
4. The `bitrate` line names the encoder's target (`target`) when it is not `to`, and the ratio (`headroom`, in tenths,
   as every decimal the record writes) when it is not 1.0. Both are the record contract's keys already, as numbers, so
   no contract change: `scrub/bitrate-lines.json` holds the lines, pinned to `SessionRecord` in Kotlin and validated
   against the vendored contract in TypeScript. `to` and `target` give the ratio exactly where the tenths do not. Both
   keys are scoped by kind (review item 5): `target` on `bitrate` is the encoder's target, and on `bitrate-held` and
   `link-stuck` the regulator's target, which is the desired output since N65; `headroom` is the ratio on `bitrate` and
   the platform's thermal headroom on `thermal`. The allow-list says so; the web reads neither.
5. The snapshot's `targetBitrateKbps` (`Projection`) is the regulator's target, so the desired output now (review item
   6): Diagnostics' Target row and the notification's figure (`LIVE · 3000k`) show what should go out, not the
   encoder's own target in its `MediaFormat`, which the `bitrate` lines' `target` names. No JavaScript change.

**Replay (by hand, a closed loop, `BitrateRegulatorReplayTest`):** a reading a second from 21:15:11.5, an encoder that
sends 1.5 times what it is asked, and a link that carries cleanly up to 3,246,774 b/s and chokes past it. The encoder is
never asked 3.0M: the desired output reaches 3.0M at about 21:15:52, with the encoder asked about 2.00M and its output
about 3.00 Mb/s, 8% under the carry, through 21:17:36, with no cut (fix round 1's fast rise; a tenth a sample asked
about 2.03M and sent 3.04). The regulator before N65, in the same model, asks the encoder 2.592M, sends 3.9 Mb/s and
cuts. So the brief's "no raise to 3.0M at 21:15:51" holds for the encoder, not for the output: the link had then
carried 3.25 Mb/s and failed nothing, so the room does not bind and a raise probes. The model leaves out VBR's single
seconds over its mean (the tap's 681 and 809 kB at 3.0M asked would be about 3.6 and 4.3 Mb/s at 2.00M), so it does
not show 21:16:24's choke gone. Under N65 that choke has two parts left: VBR's busy seconds over its mean, and the
ratio's lag behind a picture turning busy. Fix round 1's fast rise answers the second; whether a 3.0M output holds on
that link through the first is the device check's.

**Rulings (proposed by the implementer, ruled by the controller on the review, 2026-12-02):**

- Agreed: the 500k floor is the encoder's: it is never asked under it, so the picture at the floor is no worse than
  before, and its output is the ratio's over it (about 0.8 Mb/s at 1.6). The desired output's floor stays 500k, so
  R-RTRF's floor cuts, N53's low cap and the link-stuck watch read as before. The other choice, a floor on the output,
  would ask the encoder about 310k at the floor on a busy picture. A consequence: at a ratio of 1.5 a desired output of
  500k to 750k asks 500k, so N53's first raises from the floor move no encoder.
- Agreed, the room kept as belt and braces: it binds only within a minute of a cut, and never under two floors. The
  brief's rule as written, a raise only when the step's output fits under a share of the best clean carry, never raises
  at all once the output tracks the desired output: clean egress is bounded by what is offered, so a 20% step never fits
  under 90% of it (R-SRRA's seconds ran 6 to 20% over their mean, tap). Its reach is narrow (review item 4): N65 makes
  F-P5-7's failed-rate cap an output cap (`failed.bps` is the desired output), 80% of what the link failed, and that cap
  carries most of "raise only into room". The room binds alone in two cases: by about 3% on a 20% raise that choked
  before any clean reading (0.9 × 1.034 r against 0.8 × 1.2 r), and after a clean link's drop that forgot the failed rate
  (`afterDrop`'s `failedInEpisode`), where it holds raises above the restored target until 60 s after the cut. Within 30
  to 60 s of a cut on a quiet link, a due raise the room caps at the target writes no `bitrate-held` line.
- Agreed: N53's floor recovery is unchanged (owner direction 3): the ledger's floor periods (21:17:54 to the Camera app
  at 21:19:01, and after 21:19:25) fit its 60 s low-cap hold and the slate, and the regulator's per-reading lines are
  not in the ledger, so no defect is shown.

**Limits:** audio is in the measured output, so the ratio moves a few per cent with the target; the cut's sizing by
egress and the gate keep their 115% and audio terms on the desired output, a little conservative now; `SRTO_MAXBW`
follows the encoder's target, as it did (F-P5-11), so against the output it is unchanged; re-asks the minute kept
quiet are not said at a session's end, as held raises are not.

**Device-only:** that the encoder's output follows the target asked within a second or two (`SetBitrate` is
`MediaCodec`'s `PARAMETER_KEY_VIDEO_BITRATE`, which c2.qti may apply late; review item 10: if it lags past a second,
the first settled sample divides the old output by the new target and the ratio ratchets on downward re-asks); that the
sink's count matches the tap's bytes; how far a busy picture's seconds run over the desired output.

**Device check owed (met in part on 2026-12-02, below; the egress, the drops and the wire rate were not read):** a round on R-SRRA's Wi-Fi with a busy picture: the `bitrate` lines' `headroom` reads about 1.4 to
1.6 and `target` under `to`; the egress stays under what the link carries, with no choke (no drops, no 2 s send buffer)
and no floor through the round, locks included; and the picture's rate holds near 3.0M where the link carries it.
Item 10 (review, as the re-review put it): on a steady busy picture `headroom` stays near the tap's 1.4 to 1.6 and does
not ratchet up toward 2.0; a ratchet is the encoder applying its target late, and the settle then goes to 3 s. The
`overshoot` lines' sawtooth is designed, not a sign of it.
A quiet picture turning busy (a camera panned from the sky to play) chokes nothing while the ratio climbs.

**Device check (the round it owed; record R-650Z, build 1561, staging, Tennis Court 2, 2026-12-02, the controller's):**
met for no cut, no floor, the `overshoot` lines rate-limited and `headroom` with no ratchet. The record held 27
`bitrate` lines, none a cut and none at the floor.

- Item 10, a ratchet toward 2.0 on a steady busy picture: not seen. `headroom` read 1.1 to 1.8, and over a 10-minute
  broadcast 1.6, 1.5, 1.2, 1.5, 1.3, 1.4, 1.2, 1.4, 1.1, in order, so there is no sign of the encoder applying its
  target late.
- The `overshoot` lines: at most one a minute, each with its `count`.
- The asked target read 1.6M to 2.6M at a desired output of 3M, and the desired output reached 3M within about 40 s of
  each start.
- Not claimed here: the egress against what the link carried, drops and the send buffer, and the picture's rate on the
  wire; this summary of the round does not give them.

**Also seen in that round, not the regulator's:**

- Cloudflare's recordings: a 106 s broadcast with no focus change lost 0.8 s; the picture was lost on every focus loss
  (a lock, about 12 to 15 s counted from the focus loss, 4 s before the screen went off; Home, the whole 21 s; the
  notification shade, about 5 s). It is not the regulator's, and is investigated separately.
- The strip's text at 640 × 360: the app is laid out about 571 dp wide there (the camera half 260.7 dp, the strip's
  text 228.7), not the 640 and 298 dp `stripTextFit.test.ts` assumed; "Auto off — start and stop by hand" (235.6) showed
  cut. The test measures the laid-out width now and the ratchet grew from 71 strings to 202 (AGENTS.md §6; N35's
  convention for the owner's phone). Copy is unchanged: one line and an ellipsis is the house rule.

### N66 — At a lock, an unlock or Home the encoders' events waited on the main thread, and audio was stamped by its newest frame

**Status:** built (the owner's "double check before starting and do", 2026-12-02, to the
[focus-edge A/V design](docs/superpowers/specs/2026-12-02-focus-edge-av-design.md)), on `fix/regulator-overshoot`.
Device round pending: its result is added here after it.
**Where:** capture app · `LooperDispatchers` · `ClockedMicSource` · `AudioClock` · `EncoderThreads` · `StreamerAdapter`

**Seen:** R-RE1N (build 1571; Perfetto and the development-only TS tap): Cloudflare dropped 7.6 s at the lock and 7.3 s
at the unlock (`SEGMENT_DROPPED_AV_DESYNC` at 15:41:48Z); in R-650Z (N65's round) 13.6 s at the lock and 21.6 s at
Home. The phone kept publishing; Cloudflare threw the segments away. At each focus edge the whole phone was saturated
for 1 to 2 s (8 cores at 100%: system_server, systemui, the camera service, kswapd), and the GL thread waited for CPU:
video holes of 100 to 433 ms, not ours to fix. Both encoders delivered their `MediaCodec.Callback` events on the main
looper, which blocked 460 to 1,052 ms at each edge; the audio input thread then waited up to 1,014 ms for input
buffers, the mic overran, and the stream had audio holes of 360 to 981 ms, one for one with logcat's lost-mic-data
lines. After the first edge, audio ran 145 ± 15 ms ahead of video until the next reconnect. GOPs stayed 2.998 to 4.098
s, inside Cloudflare's 2 to 10 s. `INPUT_GOP_OUT_OF_RANGE` after the reconnect (15:46:41) is not explained, and is
watched in the round.

**Why:** StreamPack 3.2.1's `MediaCodecEncoder` sets its callback with no handler (javap:
`MediaCodec.setCallback:(Callback)V`), so Android uses the looper of the thread that made the codec, else main's, and
StreamPack makes both codecs inside `withContext(dispatcherProvider.default)` (`EncodingPipelineOutput.withContextMutex`
-> `buildAudioEncoder` / `buildVideoEncoder` -> `MediaCodecEncoder.<init>` -> `MediaCodecUtils.createCodec` ->
`MediaCodec.createByCodecName`), a `Dispatchers.Default` worker with no looper: main. Its `AudioRecordSource` stamps
each buffer with `AudioTimestamp.nanoTime`, the time of the newest frame the mic holds, ignoring `framePosition`, so a
backlog of unread audio moves every later stamp.

**So:**

1. The streamer's dispatcher provider is ours (`LooperDispatchers`). Its `default`, where StreamPack makes the codecs,
   is a looper thread of the streamer's own (`media-default`, at the video priority), so the codecs' events come there,
   never on main. It carries the rest of StreamPack's default work too, which is not control work only (review 1, I2):
   the control calls (pipeline start, stop and release, codec flush and stop, the endpoint's open, a snapshot, a source
   change) and one per-frame launch, the audio processor's consumer effects, so our level meter (`AudioLevelEffect`)
   runs once per audio frame there. The other media paths keep StreamPack's own dispatchers at stall fix A's
   priorities, and the RTMP endpoint's scope, where its FLV-tag loop runs, has a `default` of its own
   (`RtmpDispatcherProvider`, `Dispatchers.Default`, as before N66). Nothing of ours blocks the looper (I1): the overlay
   processor's snapshot suspends until the GL thread answers, never `get()`, and its input surface, made on every
   build, waits at most 5 s, a backstop past any GL wait the trace saw (433 ms at a lock), never the preview's 500 ms
   fail-fast, which would fail a rebuild at a lock (re-review N1, fix round 2); when it fires it is a `vendor-log`
   line. A cancelled build releases its streamer before its looper is quit (M8). It is
   quit once, after the streamer's release, or when a
   build fails. The design named the encoders' own dispatchers for the looper; they are not where the codecs are made,
   so they stay StreamPack's and are only watched: every codec callback dispatches onto them at once, so the
   dispatching thread is the events' thread, and the first of each encoder in a broadcast is one
   `encoder-thread {source, word}` line.
2. The microphone is ours (`ClockedMicSource`): StreamPack's source in all but the stamp (CAMCORDER, the minimum buffer,
   no effects, the same failures on the same calls). Each buffer is stamped with its first sample's time on the
   monotonic clock, `t_first = nanoTime − (framePosition − framesReadBefore) × 1e9 / rate`, counted from each
   recording's start (AOSP's `AudioRecord::start` zeroes the frames read and rebases the server position on them; the
   position counts only frames released to the client, so frames lost to an overrun land as a gap). A stamp at or
   before the previous one moves to the previous end; a buffer with no timestamp continues from the previous end (the
   first, with nothing before it, ends at the monotonic now); a gap over max(1.5 × buffer, 30 ms) and up to 2 s is
   filled with silent buffers stamped from the previous end, before the real one; a longer one is left (`AudioClock`).
   Review 1 sharpened it: the silence is the normal read's size, the largest read seen, never a short read's, and at
   most 256 buffers a gap, else the gap is left (M2); a backlog over max(the recording's buffer and the read, 2 s of
   frames) is no stamp, the guard on the AOSP reading above (M4), since a read delayed at a lock holds up to about 1 s
   of real backlog (the controller's ruling on re-review N2, fix round 2), and each is counted as `dropped` in the
   `audio-gap` line; with no timestamp the end is counted in frames from the last real
   stamp, so 2,048-frame buffers do not drift (M5); the order the silence and the held-back read go out in is
   `SilenceQueue`'s (M7; `MicQueue`'s since N71). At most one `audio-gap {ms, count, lost}` line a minute, and a stop or a release says what is
   held (M3).
3. The broadcast's session id, which MicWatch, N8's check and speech processing read, is our source's, typed, so the
   reflection into StreamPack's private `audioRecord` (`AudioSessionIds`) and its keep rule are gone.

**The controller's ruling on the looper (review 1, I3, 2026-12-02), not the owner's:** keep StreamPack's `default` on
the streamer's own looper. The codecs are made under `withContext(default)` (the chain under **Why**), so it is the
only seam that moves their callbacks without a fork or reflection. Rejected: the encoders' own dispatchers alone, which
do not move the callbacks (they are not where the codecs are made); forking StreamPack, for the maintenance of a
private copy of the library; reflection into it, which AGENTS bans. Its cost is that every StreamPack control path runs
on one serial thread per streamer, not a pool, and a blocking wait there freezes both encoders' events; the
conditions, met in this branch: nothing of ours blocks it (I1) and the RTMP endpoint is off it (I2), and the round adds
the cases that exercise it.

**Device-only:** that the codecs' events leave main (the round's trace, and the `encoder-thread` lines), that the mic
holes close and that A/V holds within ±20 ms (the tap), that Cloudflare loses nothing at a lock, an unlock or Home,
and that the snapshot's and the input surface's waits never hold the looper (no JVM test reaches them: GL). The round:
live; lock 20 s; wait 30 s; Home 20 s; wait 30 s; two shade pulls; Take photo on air twice; a camera switch on air;
Stop; a second broadcast in one pairing (the stamps after a restart, M4), with the tap reading audio holes throughout,
the trace showing the meter's per-frame work on `media-default`, `audio-gap`'s `dropped` read at each edge, and the
`capture-rebuilt` lines read for a rebuild at a lock.

**Open:** the overlay processor's constructor still waits for `renderer.init` with no bound (`future.get()`), on
`default` through StreamPack's `buildSurfaceProcessor`. Harmless at a build, before any codec exists; it would hold the
looper only if StreamPack rebuilt the processor while a codec runs, which 3.2.1 does not today (re-review, out of
scope; left for a later change).

### N68 — The viewfinder always goes through our processor, so Home or a lock on air never recreates the camera session

**Status:** built (RootEncoder copy, item 1; the owner, 2026-12-02: "items 1–3 OK", "do it now"), on
`fix/regulator-overshoot` (`7710568c`). Device round pending. Closes N59's open half.
**Where:** core `VIEWFINDER_ROUTED` (`Viewfinder.kt`) · `OverlayDriver.aim` · `PairingOverlay` (`routes = true`)

**Seen:** N59: with no page held (a refused page or display, a phone that cannot draw), the viewfinder was the window's
own surface, so Home or a lock on air recreated the camera session twice.

**So:** RootEncoder draws every preview through its own GL pipeline (its `GlStreamInterface`), so the camera only ever
feeds its inputs. Ours now does the same: the route no longer follows the page. The camera's preview output is the
processor's own input whatever the page, so N59's keep (`HiddenViewfinder.keepsCamera`, `KeptPreview`) applies with or
without one. The driver hands the route over only at a broadcast's end (for the owed stop and reset, and a fallback
preview set direct). Take photo, the slate, the 16:9 preview, zoom, pan, metering, the proof reader and §7's rules are the
targets' and unchanged: a routed viewfinder the targets leave out is the camera alone.

Review 1, m4: the page-keyed route used to reroute a first preview that fell back direct (its input not made within the
processor's 500 ms wait) when a page loaded before air. A hand-over reaches a preview only once a view surface is set
(`ViewfinderRestart.steps`), and the view attaches after the Hold, so the driver hands the route over once per Hold at
the first publish off air after the glue's preview view has been shown for 2 s (CD37's `viewfinder`;
`OverlayDriver.VIEW_SETTLE_MS`), and at each broadcast's end; a Hold on air waits for the end. A view shown under 2 s
before Go live gets the end's alone (fix round 2, the controller's ruling).

**Device-only:** that a broadcast with no page held keeps one camera session across Home and a lock (the round: no
page, live, Home 20 s, lock 20 s, Stop; one `capture-built` until the stop), and that the routed viewfinder before air on
a phone with no page looks as the direct one did.

### N69 — Raises came every 10 s at 20%, so the floor took 100 s to reach 3000k

**Status:** built (RootEncoder copy, item 2; the owner, 2026-12-02), on `fix/regulator-overshoot` (`47c61602`). Device
round pending.
**Where:** core `BitrateRegulator` (`raiseStepBps`, `raiseAim`, `remembersMs`, `RAISE_INTERVAL_MS`) · shared
`src/scrub/bitrate-lines.json` · AGENTS §8

**Seen:** R-990P's 20% per 10 s (2026-10-26) took a clean link from the 500k floor to 3000k in 10 raises over 101 s, and
from the 1.5M start in 41 s. RootEncoder's `QueueAwareBitrateAdapter` raises after 4 clean seconds, by 25% of the gap
to its ceiling and never less than 5%.

**So:** a raise comes after 4 clean seconds and is the largest of a quarter of the gap to its aim, 5% of the target and
100k. The aim is what already bounds a raise: 3000k, a failed rate's 80% cap, N65's room. From the floor 3000k comes at
41 s, from the start rate at 33 s. Every other rule stands: the 1.5M start, the 500k floor, F-P5-7's tested gate (now
over 4 s), the 30 s wait after a cut, the caps' holds, the new-network restart, N65.

Conflicts, ours wins (the implementer's rulings under the owner's "ours wins", ratified by the controller on
2026-12-02): C2-1, the least step stays 100k (RootEncoder's 5% is 25k at the floor). C2-2, RootEncoder's ceiling that a
cut may halve only once in a row is not adopted: our rule is the failed rate's 80% cap and its holds (5 min, or N53's
60 s doubling for a low cap). A cascade of cuts does halve twice in a row (2400k → 1200k → 600k, each a 50% drop
cut) and that is accepted: each cut names a rate the link just failed, and N53's low cap at the bottom is deliberate.
C2-3, the 30 s wait after a cut stays (RootEncoder raises 4 s after one). C2-5, found
while building: aimed at 3000k once a low cap's 60 s hold ended, the first probe leapt to about 1.35M, failed there with
a cap over two floors, and N53's repeat count reset, so the 60 s probes ran every minute again (N53's oscillation test).
A low cap now stays the gap's aim for its hold plus 5 min, N53's repeat window: a probe past it is the least step, and
a repeat stays a low cap. C2-6 (review 1, m7): a cut is still sized from the last 10 clean readings, 10 s at one a
second, the same span as before; at the 4 s cadence it may hold three targets of a climb, not two, so a cut right after a
fast climb can be deeper (1_346_899 against a quarter off's 1_617_187 after 1.5M → 1.875M → 2.156M; pinned in
`BitrateRegulatorGapTest`). Accepted: it sizes the cut to what the link carried cleanly in the last 10 s, as the egress
sizing always did, and the gap step climbs back 4 s apart once the 30 s wait is over.

**Device-only:** the climb on a real link, and that a 4 s interval is long enough for F-P5-7's gate on a VBR encoder.
Up to 2.5 times as many `bitrate` lines while climbing.

### N70 — The camera going quiet left a gap in the video; the last frame is now drawn again

**Status:** built (RootEncoder copy, item 3; the owner, 2026-12-02), on `fix/regulator-overshoot` (`a77c742d`). Device
round pending.
**Where:** core `FrameRepeats` · `FrameTally` · `OverlayProcessor` (`onRepeatTick`, `drawRepeat`) ·
`OverlayProcessorFactory` · `StreamerAdapter`

**Seen:** N66: at a focus edge the GL thread waited for CPU and the camera's frames stopped for 100 to 433 ms, which
reached the encoder as video holes. RootEncoder's `ForceRenderer` draws the last frame again when none came in a frame's
time.

**So:** when no camera frame has reached the processor for 100 ms, the last frame is drawn into the encoder again every
33 ms, for at most 3 s (`StallWatchdog.STALL_MS`), on the processor's own GL thread's handler, never the codecs'
looper. Each repeat is stamped one 33 ms past the last stamp drawn, and a camera frame stamped at or behind a repeat is
not drawn into the encoder, so its timestamps only move forward.

A repeat passes the N64 gate and carries the score when the targets name the encoder. It is never drawn on the
viewfinder, and neither it nor a skipped camera frame counts as sponsor airtime (review 1, m6). The repeats forget at a
source swap (the slate), a new encoder, a gate with no streaming encoder and release; their state is one value, so the
tick cannot throw (review 1, m5). They run on the GL thread, so N66's holes from that thread waiting for CPU are not
theirs to fill.

What the stall watch measures: `FrameTally`'s video count is now the encoded frames that reached the endpoint less the
repeats drawn, held to its high-water mark: fresh camera frames out of the encoder. So a stopped camera still reads
flat, and the no-video stall, the 10 fps floor, CD33's gap line and N65's `measurable` judge it as before. No record
kind: repeats show only as the encoder's count above the tally's, which the record does not carry.

**Device-only:** whether a hiccup reaches Cloudflare as a held picture rather than a hole (the tap), whether repeats on a
starved codec make the GL thread wait longer at a lock, and that the re-drawn texture, which both camera inputs latch
into, shows the camera's last picture.

### N71 — The mic was read on the audio encoder's input path, so a stalled muxer left it unread and its audio was lost

**Status:** built (RootEncoder copy, the mic reader; the owner approved copying RootEncoder's approach, 2026-12-02), on
`fix/regulator-overshoot`. Device round pending.
**Where:** core `MicQueue` · `MicPlan` · `MicRead` · `MicReading` · `MicReaders` · `AudioClock.countLost` ·
`ClockedMicSource` · `VendorLines` · `src/scrub/allow-list.json` (`lost`, `count`, `audio-gap`, `vendor-log`) · AGENTS §8

**Seen:** R-489H (build 1580; Perfetto and the development-only TS tap): at the lock, the unlock and Home every core ran
at 100% and ART's garbage collector held locks while short of CPU (4.4 s at the lock). The video output thread stalled
545 ms holding `TsMuxer.write`'s lock, the audio output waited 472 ms behind it, and the audio encoder's
`queueInputBuffer` took up to 686 ms with no free input buffer. N66's mic was read inside `fillAudioFrame`, which
StreamPack's `CallbackAudioPort` calls on that encoder's thread (`StreamPack-audio-encoder-0`), so it went unread for
2,799, 2,048 and 2,655 ms; AudioRecord overran (logcat `getTimestamp: BIRecord timeDiffMs` 2800, 2060, 2660), N66's
2 s fill limit left those gaps, the audio's stamps jumped 2 to 2.8 s, and Cloudflare dropped segments for A/V desync.
`media-default`, the codecs' looper, slept through every edge: not the cause. Also: at a stop the mic thread waited 73
ms in `getRecordingState()` while `media-default` ran `AudioRecord.native_stop()`, and around a reconnect the source
threw "Unknown audio record error: 0": a read the stop woke with 0, taken for an error.

**So:** RootEncoder's shape (`MicrophoneManager` 2.8.2: a thread of its own reads the mic into a queue the encoder takes
from), with our stamps.

1. `ClockedMicSource` starts a reader thread (`seazn-mic`, `THREAD_PRIORITY_URGENT_AUDIO`) at each start, which loops a
   blocking `AudioRecord.read` of 1,024 frames (one AAC frame), stamps each read with `AudioClock` at once (N66's
   formula, unchanged) and puts it in `MicQueue`. The encoder's `fillAudioFrame` only takes.
2. `MicQueue` is a ring made once at configure, 4 s of reads (188 at 48 kHz; 768 KB stereo), so neither thread allocates
   per buffer. A gap's silence goes in before the read that found it (N66's M7, moved here from `SilenceQueue`, which is
   gone). Full, it drops its oldest read; each run of drops until the next take is one gap left unfilled, counted in
   `audio-gap`'s `lost` (the allow-list's reason says so; no new key or kind). A start and a stop clear it and move its
   epoch, so a put from a reader it replaced is refused.
3. The recording is 500 ms (`MicPlan`), not the platform minimum: the mic's own backlog while the reader is late, 96 KB
   at 48 kHz stereo, with no added latency (a blocking read returns once its frames are there). `AudioClock`'s bound is
   the buffer the platform granted (`bufferSizeInFrames`), not the one asked for.
4. The stop's race: the reader asks its own flag whether to go on, never `getRecordingState` (`MicRead`); the stop lowers
   the flag, then `AudioRecord.stop` wakes the read in flight, whose 0 or part is the stop, never an error; then a join
   of at most 200 ms (RootEncoder's), on the codecs' looper. A release does the same before it frees the recording.
   A 0 while reading is no error; below 0 is AudioRecord's, kept for the encoder's next empty take; either pauses one
   read so a stopped or dead recording never spins the reader.

**The controller's rulings, not the owner's:**

- The queue's size, 4 s: the worst encoder-side stall R-489H measured left the mic unread 2.8 s, which the queue now
  holds, and a gap's silence (up to 2 s) goes in at once on top of what is queued. Oldest dropped, as the brief asked;
  RootEncoder drops the newest (`AudioEncoder.inputPCMData`: a full `offer` is refused), which would keep stale audio
  ahead of the live picture.
- An empty queue: the take waits two reads at most (42.7 ms at 48 kHz, what one of StreamPack's 2,048-frame blocking
  reads cost the encoder's thread before), then throws, as StreamPack's own source does for a failed read. StreamPack
  then queues an empty input buffer and logs a `vendor-log` line (`MediaCodecEncoder.onInputBufferAvailable`, 3.2.1);
  no frame reaches the meter, whose "no buffer" is "no mic" (`PeakMeter`). Rejected: an empty frame of our own, which
  would read a dead mic as a silent room on the meter; silence with a made-up stamp, which is the fill's to decide once
  the reader resumes; RootEncoder's unbounded `queue.take()`, which would hold StreamPack's processing mutex, and the
  encoder's stop behind it, for as long as the mic is gone.
- `AudioClock`'s 2 s no-fill limit stays. R-489H's 2 to 2.8 s gaps came from the read on the encoder's path, which this
  removes; a gap over 2 s now needs an urgent-audio thread starved past its 500 ms recording, or the recording
  interrupted, which silence would only hide, and its fill would crowd the 4 s queue. A 1,024-frame silence buffer puts
  2 s at 94 buffers, under its 256.

**Review 1 (the controller's rulings, 2026-12-02):**

- I1, never two readers on one recording: the loop is core's (`MicReading`, behind a `MicRecording` port, JVM-tested,
  M5) and asks its flag before every read. A stopped reader is kept until it ends (`MicReaders`): a start waits for it
  at most 1 s (`START_JOIN_MS`) and fails rather than start a second; a release frees the recording only once its reader
  has ended, else the reader frees it after its last read, so nothing reads or stamps a freed recording. A stop whose
  200 ms wait times out is a `vendor-log` line ("The microphone reader still reads after 200 ms").
- I2: the reader catches anything thrown, keeps it, and ends; the encoder's next empty take throws "The microphone reader
  ended: <class>", as StreamPack's own source failure would surface. A refused urgent-audio priority is one
  `vendor-log` line a process, and the reader reads at its thread's own priority.
- I3: the first take after a start waits up to 500 ms or until the first read lands (`MicPlan.startWaitNanos`), so a
  start or a reconnect normally hands the encoder no empty pts-0 buffer.
- M1: `VendorLines` writes a run of identical lines (level, tag, message, throwable class) once per 10 s; the first line
  after the window carries `count`, the lines it stands for (an existing key, its reason added). Lines held at a run's
  end are said at the next stop or release (re-review m2, below).
- M2: a take waits two reads or the platform's minimum buffer, whichever is longer (a HAL with long periods or bursts
  asks a longer minimum). The granted 500 ms is the backlog, not a period, so it is not the bound.
- M4: a codec input buffer under one frame throws `IllegalArgumentException` ("Input buffer under one frame"), never
  "no audio". It cannot be checked at configure: the codec's buffers are made after the source's configure.

**Re-review 1 (APPROVED; the controller's rulings on its minors, 2026-12-02):**

- m1: AGENTS §8 names the three bounded waits of ours on the codecs' looper (a start after a timed-out stop, 1 s; a
  stop's or a release's wait for the reader, 200 ms) and on the audio encoder's thread (the first take after a start,
  500 ms).
- m2: a broadcast's stop and the capture's release say every run's held `vendor-log` lines at once
  (`VendorLines.flush`), one line each with the `count` it stands for, so a run's count is its own broadcast's.
- m3: a steady take waits the platform's minimum 100 ms at most (`MicPlan.MAX_WAIT_MS`), never under two reads.
- m4: a clear (a start, a stop) wakes a take still waiting, which gives nothing, so a stop never waits behind it.
- m5: the runs `VendorLines` keeps are tested bounded once their windows end; a flush lets held runs go too.
- m6: the two timing tests have hundreds of ms of slack.
- m7: a reader that ended on a throw is restarted once a start, on the same recording and epoch, from the encoder's
  next empty take (`MicReaders.restart`), said as a `vendor-log` line ("…; restarted once"); a second throw stands until
  the next start, and the take's failure names it, as before.
- m8: `MicReaders` is synchronized: the encoder's restart and the control thread's start, stop and release both reach
  it. A stop before the restart leaves none to replace; a restart before the stop is stopped by it (core-tested).

**Device-only:** that the reader keeps reading through a lock, an unlock and Home (the trace: `seazn-mic` running while
the encoder's threads stall; no `BIRecord timeDiffMs` over 500), that the tap shows no audio hole and A/V within ±20 ms
at each edge, that Cloudflare drops nothing, that a stop no longer waits in `getRecordingState` and a reconnect no
longer says "Unknown audio record error: 0", how often the empty take's `vendor-log` line fires at an edge and in
steady state (its `count`), the number of "No microphone audio within the take's wait" lines at each start (expected
none), the first audio PTS against the first video PTS, whether "The microphone reader still reads after 200 ms" ever
appears, and the buffer each phone grants for 500 ms. The round: N66's, with `audio-gap`'s `lost` read at each edge.

### N72 — The codecs' looper was quit after a Stop, so the released camera's next call cancelled the new preview

**Status:** built on `fix/regulator-overshoot` (N66 regression, build 1580). Device round pending.
**Where:** `LooperDispatchers` · `StreamerAdapter` (build, release) · GlueRulesTest (N72)

**Seen:** R-528Z (build 1580). At the stop, the streamer was released and N66's `media-default` looper quit after it
(`LooperDispatchers.close`). The preview view still held the released streamer's camera: StreamPack 3.2.1's
`CameraSourceFactory.create` hands the provider's `default` to `CameraSource` and its `CameraController`, and every
preview call dispatches onto it (`withContext(defaultDispatcher)`). At the viewfinder's rebuild (Back, 23:24:03), the
view's switch to the new streamer stopped the old camera's preview first (`PreviewView.setVideoSourceProvider` ->
`SixteenNineCamera.stopPreview` -> `CameraSource.stopPreview`), which posted to the dead thread (logcat 23:24:04.003,
"sending message to a Handler on a dead thread", the same handler until 23:29), and kotlinx cancelled the view's job
(`HandlerContext.cancelOnRejection`). The new streamer's camera was never previewed (the preview stayed black), and the
next Go live broadcast black for 5 minutes.

**So:** the looper is one `HandlerThread` for the process, made by the first streamer and never quit; streamers share
it one after another. The late calls now run, so they must be safe on their own (review 2 I1, corrected by its
re-review). A late stop or reset is: StreamPack 3.2.1's `CameraController.release` clears its outputs after closing
the session and the device (`outputs.clear()` after its `withContext`, CameraController.kt:466-475; cc.txt bytecode
131-135), on this same looper, so `removeTarget` finds nothing. A late set and start are not: `setPreview` adds the
output again, and the `startPreview` after it calls `addTarget`, which rebuilds the device controller and opens the
camera, the same back camera id the new streamer holds; Camera2 lets the later opener evict the earlier one.
PreviewView makes those calls on its old provider when `onSizeChanged` or `onWindowVisibilityChanged(VISIBLE)` runs
before the rebind. So the release retires its streamer's camera before any StreamPack call on it
(`ReleasedCameras`, core `Retired`), and the preview wrapper (`SixteenNineCamera`) skips every set, start, stop and
reset on a retired camera, saying it as a `vendor-log` line (`A released camera's <call> was skipped`, folded by
`VendorLines`); its viewfinder hide still runs, so the token is let go. RetiredTest and GlueRulesTest (every
`real.*Preview(` behind the gate; the retire after the view's unbind and before `stopStream`) pin it. The other dispatchers we hand StreamPack were already
safe: the RTMP and SRT IO pools are made once with the adapter and never shut down, and the GL thread is the
processor's own, made by the provider and quit by the processor's own release (StreamPack's rule). GlueRulesTest pins
all of it: one `HandlerThread(` in `LooperDispatchers`, kept in its companion, no quit, close or shutdown in the files
that make or hold those dispatchers.

**No core rule:** the failure is Android's (a `Handler` on a quit `Looper`) and kotlinx's rejection, which a JVM test
cannot run; the rule that guards it is the glue rule above. The regression scenarios are device-only.

**Device-only:** start, stop, the viewfinder's rebuild (Back, then Live Stream again), start again: the preview shows
the camera and the broadcast is the picture; stop, a camera switch, start; no "dead thread" line in logcat for the
app; `media-default` one thread across both streamers (a trace). Review 2 I1: a stop with the viewfinder shown, then at
once Live Stream again and a start: no `CameraDevice` open of the old source after its release, no camera-loss line, no
exception or `capture-call-failed` after a release; a court's next match the same.

**Open (review 2 m5, older than N72):** StreamPack 3.2.1's `CameraSourceFactory` builds a `CameraDispatcherProvider`
per `CameraSource` with lazy camera executors (`createVideoExecutor`, `createVideoHandlerExecutor`), and neither
`CameraSource.release` nor `CameraController.release` shuts them down: probably one camera thread per streamer for the
process, one per match on a court day. Count the threads per broadcast in N72's trace before deciding; no code now
(StreamPack's, not reachable without a fork). N72's never-quit rule does not cover them.

### N73 — R-528Z's black broadcast had camera frames reaching the encoder, so a fresh-frame rule would not have seen it

**Status:** open; not built. The controller's B (a fresh-frame camera-lost rule) is held: its premise does not match
the evidence. The controller decides.
**Where:** R-528Z's logcat (build 1580) · `FrameTally` · `StallWatchdog` · `OverlayProcessor`

**Seen:** the brief read R-528Z's `videoFps` of about 30 with a black picture as frames that were not fresh. Build 1580
was 13 commits before this branch's head and had no N70 repeats: every encoded frame was drawn by the processor's
`onFrameAvailable`, which only a camera input's frame calls. The device's own encoder counter agrees: the camera opened
for the start at 23:24:28, and the AVC encoder's input ran at 29 fps from 23:24:29 (`OplusFeedbackInfo ... inputFps=29`,
then 23 and 19 by 23:26). In 1580 the encoder was drawn only in the stream input's `onFrameAvailable` (the overlay
layer's listener only sets a flag, and `onPreviewFrame` draws the viewfinder alone; review 2 m4, read at 7710568c), so
each encoder frame needed a producer frame on that input, which is the camera unless a slate source was swapped in;
R-528Z's record shows no slate over the black window. So frames from the camera reached the encoder through the black broadcast, and both rules the
brief offers (`FrameTally`'s fresh count, encoded less repeats; or the camera's own frame callback) would have counted
them and found nothing wrong. With N70, a camera that truly stops is already caught on air: its repeats are not fresh,
so the stall watchdog's zero test rebuilds after 3 s (`StallWatchdog.STALL_MS`), or 5 s for a first frame.

**Not known:** why the frames that reached the encoder were black. N72 explains the black preview (the view's switch was
cancelled) and is the likeliest cause of the black broadcast too, but not shown: the new camera opened and delivered.
Candidates to settle on a device: N72's fix alone ends it (the scenario above); the new camera's frames were black from
the start (exposure never converged, or a session the cancelled preview left half configured; at 23:29:34 a later
start met "Unsupported set of inputs/outputs"); the processor drew an empty texture.

**Options for the controller:** (a) wait for N72's device round; (b) a content check, the mean luma of a small read of
the encoded picture, which the sponsor proof's reader already does for the score layer alone (`OverlayProofReader`), a
new GL readback on the camera's pixels, which is a decision (§7 keeps the proof's reader off them); (c) the brief's fresh-frame rule anyway, for a camera that stops, knowing it
would not have caught R-528Z and duplicates the stall watchdog on air.

### N74 — Audio left the phone late at a lock and at Home: the AAC encoder took one read per round trip

**Status:** built on `fix/regulator-overshoot` (A and B). Device round pending.
**Where:** `MicQueue.take` · `MicPlan.INPUT_READS` · `StreamerAdapter.AUDIO` (`max-input-size`) · `KeptPriority` ·
`LooperDispatchers.keepPriority` · MicQueueJoinTest, KeptPriorityTest, GlueRulesTest (N74)

**Seen:** R-ZEE5 (build 1596) and its trace (`trace-1596/result.md`). N71 held: `seazn-mic` read 46–47 times a
second through the lock and Home, with no hole over 30 ms. But the audio encoder queued only 0–18 input buffers a
second at the edges, against the 47 the mic produced. Each buffer was one 1 024-frame read, a round trip through the
encoder thread, the codec's looper and `media.swcodec`'s AAC thread, all starved for CPU (every core 86–99 %, ~1 s
GCs). The queue's backlog was the audio's lag on the wire: 3.54 s and 3.65 s at the lock, 1.66 s at Home. Cloudflare
dropped the late audio (about 6 s lost at the lock; holes of 0.7 s and 1.2 s).

**Why one read per buffer (read from the sources):**

- StreamPack 3.2.1 passes no limit on the buffer. `CallbackAudioPort` hands `fillAudioFrame` the codec's input buffer
  whole. `queueInputBuffer` then sends what we filled (`position`, `limit`; javap of `MediaCodecEncoder$EncoderCallback`)
  with our stamp. The meter's copy and `MuteEffect` both size by `remaining()`.
- But StreamPack sets `max-input-size` to 0 (`AudioCodecConfig.getFormat`), so Codec2 gives the component's own size.
  `C2SoftAacEnc` calculates that as 1 024 × 2 bytes × channels: 4 096 at 48 kHz stereo, exactly one read.
- CCodec takes a larger client size for audio ("only used to ask for bigger buffers than component suggested size",
  `CCodec::configure`).
- The encoder loops over every sample in a buffer, and stamps each output frame from the input stamp plus the samples
  before it (`C2SoftAacEnc::process`).
- `AudioCodecConfig`'s `customize` runs after StreamPack sets the key (javap), so ours wins.

**So (A):** the codec is asked for 8 reads, 32 768 bytes (`MicPlan.inputBytes`, set in `AUDIO`'s `customize`).

- A take with a backlog fills the buffer with every queued chunk that fits and follows on in time from the first.
  "Follows on" means its stamp is where the chunks before it end, within 2 ms (`MicQueue.JOIN_TOLERANCE_US`, the
  builder's choice). The take answers the first chunk's stamp.
- A chunk that does not follow on starts the next take. That covers an unfilled gap, a run of drops, or a gap's
  silence that does not end where the read starts. A clear empties the queue, so nothing joins across one. AudioClock's
  silence fill is unchanged.
- With no backlog, a take is one read, as before. A starved encoder's 6 round trips a second now carry 47 reads.
- Hand-worked in MicQueueJoinTest: a backlog of 7 into a buffer of 4 goes as 4, then 3. The stamps are
  1 000 000 and 1 085 333.

**Seen (B):** `media-default` ran at nice 0 for the whole trace. `LooperDispatchers` makes it as a `HandlerThread` at
video priority, whose `run` sets it. What moved it is not known. At each streamer's build the thread now reads its
own priority. When it is not video priority it is set again, and a `vendor-log` line says what was found
(`KeptPriority`). The trace showed the looper was not the bottleneck, so this is a correction, not the fix.

**Not done (from the trace, for the controller):**

- The TS tap's lock blocked the audio output once for 226 ms (`SrtTsTap.write`). It should hand off a copy, or be
  built into diagnostic builds only.
- The TsMuxer lock, shared by audio and video writes, cost 0.1–0.4 s in the worst seconds. Changing it is a StreamPack
  change.

**Fix round 1 (the review of N74, 2026-12-03):**

- I1: on the device each read is stamped from its own `getTimestamp`, so under load the stamps jitter, and a 2 ms join
  would refuse most of them. AudioClock now continues from the previous end any read whose own stamp is within 4 ms of
  it, either side (`AudioClock.FOLLOW_ON_US`, the builder's). The stamps can then drift from the mic's clock by at most
  4 ms, because each one is measured against the end it continued. A gap past 4 ms keeps its own stamp and breaks the
  join. A loss of 4 ms or less is absorbed, not seen: the stamps after it run up to 4 ms early until the next
  re-anchor. This replaces N66's "a stamp inside the previous buffer stands" for misses up to 4 ms.
- I2: the takes are counted, and the device round has three `vendor-log` lines to read (counts and names only):
  - `StreamerAdapter: Audio encoder: <name>` at each start, the AAC encoder StreamPack picked.
  - `ClockedMicSource: Audio input buffer: <capacity> bytes, asked 32768` at the first take after each start.
  - `ClockedMicSource: Audio takes: <n> takes, <n> reads, mean <x>, most <n>; refused near <n>, gap <n>, worst miss
<us> us`, at most once a minute and once at a stop (`MicQueue.joinReport`). "Near" is a chunk within 10 ms of its
    place (`MicQueue.NEAR_MISS_US`), which is jitter past AudioClock's 4 ms; "gap" is further.
- M4: the priority is checked again once each stream has started, so no `media-default was at priority` line means it
  held after the codecs were made.
- M1 to M3 are N75's (below).

**Device-only:**

- At a lock and at Home on air, the TS audio lag stays under about 0.3 s, with no holes in Cloudflare's recording.
- Reading the lines:
  - The codec ignored the size: `Audio input buffer` says 4096, and `Audio takes` says `most 1`.
  - Jitter refused the joins: `Audio input buffer` says 32768, but `Audio takes` shows `most` near 1 at a lock and
    many `refused near`.
  - It worked: `most` reaches 8 at a lock and Home, and `mean` rises above 1 there.
  - On an encoder other than `c2.android.aac.encoder` (the one whose stamps were read: review M5), compare the TS audio
    PTS steps for repeats.
- No `media-default was at priority` line, or one per build or start (which says something resets it).
- Calm periods sound the same: no join across a real gap (`refused gap` counts them).

### N75 — Every broadcast lost about 4 s at its end: the Stop closed the SRT socket at once

**Status:** built on `fix/regulator-overshoot` (the bounded drain). Open: the receiver's share, below.
**Where:** `SeaznSrtSink.close` · `SrtDrain` · `SrtConnection.letGo` · `CaptureParts.stop(drain)` · `CaptureRun.stopBroadcast`
· SrtDrainTest, SrtConnectionTest, CaptureRunAttemptTest, GlueRulesTest (N75)

**Seen:** R-AGD6: the phone was live 31.2 s, and Cloudflare's recording held 27.0 s. R-ZEE5's second broadcast was
similar. This happened with no lock and no Home.

**How Stop ended it:**

1. StreamPack's `stopStream` stopped the encoders.
2. `close` reached our sink, which called `socket.close()` at once.
3. libsrt in live mode does not linger on a close (SRTO_LINGER is off in the live preset), so whatever the send
   buffer held was dropped. That is packets sent but not yet acknowledged, and packets not yet sent under MAXBW's pacing.

**So:** a broadcast's Stop or End drains the socket its close closes. A reconnect, a Rebuild or a replaced attempt
does not, because its link failed and the next socket must not meet the old one at the ingest.

- The connection is closed at once. The requested drop is said at the Stop, as before, and the machine and the
  operator's Stop move on at once.
- The socket is handed to a drain on the sink's own IO threads (`srt-io`, never main or `media-default`). The drain
  polls libsrt's `byteSndBuf` every 20 ms until it is 0, at most 2 s, then closes the socket.
- When the drain closes the old socket, possibly after the next broadcast has connected, its end is ignored
  (`letGone`), so it never ends or drops the new attempt. Every drained attempt is kept, so a second Stop within the
  first's drain is safe too (review M1).
- The decision is `SrtConnection.release`'s, tested by behaviour (review M3): a socket whose end already came, or none,
  closes at once. The flag is set only when there is a streamer to close and is cleared at every close (review M2).
- A broadcast on the backup link (RTMPS) still closes at once: TCP's own close is expected to deliver its tail. The
  device round includes one fell-back Stop to check it.
- A buffer left at the bound was said as a `vendor-log` line. N76 replaced it with an `srt-drain` line for every drain.

**Not known: how much of the 4 s this recovers.** The send buffer at a clean Stop usually holds about a round trip.

- The larger share may be the receiver's own buffer: up to the SRT latency of packets waiting for their play time,
  which a receiver may drop when the sender closes. Whether Cloudflare's ingest does is not known; libsrt's docs do
  not say.
- Cloudflare may also discard an incomplete last GOP (keyframes every 3 s).

**Options if the device round shows a loss left:**

- (a) Hold the socket open for the SRT latency after the buffer drains, still off the caller. This stays inside a
  bound if the controller widens it.
- (b) Ask for a keyframe just before the encoders stop, so the last GOP is complete.
- (c) Both.

**Device-only:** Stop after 30 s on air, three times. Compare the phone's live time with Cloudflare's recording; look
for `srt-drain {state: emptied}` on a clean link (N76). Then a court's next match, and a quick Stop then Go live:
the new connect is not refused, and the old socket is gone within 2 s.

### N76 — Cloudflare lost a GOP or more at a lock, at Home and at each Stop, though the phone sent every byte

**Status:** built on `fix/regulator-overshoot`: keyframes at the edges, and the end-of-broadcast lines. The cause is a
hypothesis until the device check below.
**Where:** `KeyFrames` · `KeyFrameSpacing` · `CaptureRun.stopBroadcast`, `transitioned` · `CaptureParts.askKeyFrame`,
`keyFrameWritten` · `CountingEndpoint` · `BridgeCore.endLine` · `SrtDrain.Outcome.entry` · `MicQueue.JoinReport.entry`
· KeyFramesTest, CaptureRunKeyFrameTest, BridgeCoreEndLineTest, SrtDrainTest, MicQueueJoinTest, KeyFrameGuardTest

**Seen:** R-60ES (build 1606, two broadcasts). The phone delivered everything: SRT dropped 0 and lost 0 for the whole
run, and the send buffer stayed at 223 ms or less. The encoder's GOP was a steady 3.0 s (a keyframe every 90 frames),
with no extra keyframe at any focus change.

| Edge                                         | On the phone                                     | Cloudflare's recording                  |
| -------------------------------------------- | ------------------------------------------------ | --------------------------------------- |
| Lock: focus lost 09:26:24.8, screen off 29.1 | ~0.5 s of frames dropped; audio up to 1.8 s late | nothing from ~09:26:23 to ~30.4 (7.4 s) |
| Home: focus lost 09:28:12.4, back 09:28:34.8 | 0.6 s of video lag                               | nothing from ~09:28:11 to ~17 (6.1 s)   |
| Stop, first broadcast (B1) and second (B2)   | the last frame sent                              | ends 1.5 s (B1) and 3.2 s (B2) early    |

**Hypothesis (not proven):** Cloudflare keeps whole GOPs. It drops a GOP whose frames came disrupted, and the last GOP
when it is incomplete. A lock's 7.4 s is about the GOP that held the disruption plus the next; a Stop's loss is about
the last, incomplete GOP. A keyframe forced at each edge would make the dropped GOPs short.

**So:** the capture asks the video encoder for a keyframe at each edge (StreamPack 3.2.1's
`IEncoder.requestKeyFrame`, MediaCodec's `PARAMETER_KEY_REQUEST_SYNC_FRAME`).

- **Stop or End.** Before the stop, the capture asks for a keyframe and waits until it has been written past the
  endpoint (into the muxer and the SRT socket), at most 300 ms. Then the stop and N75's drain run as before. Only the
  capture's own queue waits: the machine's Stop is immediate, and nothing waits on `media-default`. The stop is marked
  as asked first, so an endpoint that closes during the wait is no drop.
- **A lost focus or a screen going off.** A keyframe is asked at once, and again 2 s later while still on air (cause
  `after-loss`; review M4). The starvation comes 0.3–2 s after the edge, inside the GOP the first keyframe began, so a
  phone that stays locked would otherwise wait for the next natural keyframe, up to 3 s.
- **A return (focus gained, screen on).** A keyframe is asked 2 s later, past stall fix C's starvation of 0.3–2 s. No
  reading says when the pipeline has caught up, so this is the brief's "short bound".
- Edge asks (a loss's two and a return's) are at least 1 s apart, so a flapping focus cannot storm the encoder. A
  Stop's ask is not limited: an extra keyframe at the end costs one frame's bits, and skipping it would bring back the
  incomplete last GOP.
- Asks happen only while an attempt is held. A reconnect or a replaced attempt asks for none, because its new codec
  session starts on a keyframe (N51). The camera-controls ruling's "keyframe on resume" means that reconnect case, which
  needs no code, so there was no mechanism to reuse.
- Edge asks are never waited for. Each is watched for one GOP (3 s), for its line only.

**Why the Stop's lines were missing (C).** The mic's takes line (N74) was written at each Stop. The record could not
keep it:

1. The machine writes `ended` the moment Stop is heard.
2. The capture's stop runs after that, so its lines come after `ended`. This includes the takes line, a gap flush and
   now the keyframe and drain lines.
3. Under capture-record's rule A2, a line with no sid is filed only inside a pairing window, which runs through
   `ended`. Send record drops such a line, and so does the server.

R-60ES shows this: nothing between each `ended` and the next `pair` survived except `stopped-delivered`, which fell
inside the next window. The takes line is still a `vendor-log` line with the minute's words, as a line about the
broadcast. `BridgeCore.endLine` writes it with a broadcast's sid, and rule A1 files a line by its sid whenever it
comes. The stop's `audio-gap` flush, the keyframe lines, the drain line and the stop's held `vendor-log` runs
(`VendorLines.flush`, review M1) go the same way, and so do a release's.

The sid is the one the event took when it began (review M2): the capture reads the broadcast held, or the last one held
(`BridgeCore.endSid`), as a Stop, an edge ask or a release begins (`CoreCalls.endWriter`), and every line of that
event carries it. So a broadcast armed during an old one's tail (a remote Go live within the drain's 2 s) never lends
the old lines its sid. A new pair clears the last sid, so a release on another code names none of the last code's
broadcasts.

The mic's flush is written from inside StreamPack's stop, which also runs when StreamPack stops on its own (its
endpoint closed). Its writer is the stop's only while our stop or release runs (`EndingLines.within`, re-review N1);
outside one, each line takes the sid held as it is written, so a later broadcast's self-stop is never filed under the
last Stop's sid.

**One window is left open (re-review N2).** The sid is read when the capture's serial queue reaches the Stop, not when
the machine decided it. If a new Go live reaches Arming and is published before then, the whole Stop's lines carry the
new broadcast's sid (`Phase.heldSid` names Arming's). That needs the queue to be busy longer than a start's ask and
answer, for example behind a connect waiting out its timeout, with a remote or automatic start; the operator's own 3 s
hold makes it unlikely. The effect is a misfiled diagnostic under the same code. Closing it means the machine carrying
the sid in `Command.StopBroadcast` and `Command.End`, which are emitted from four places in the core and matched in 23
test files, so it is left for a later change.

**New lines (D), counts and words only:**

- `keyframe {cause, state, ms}`: cause is `stop`, `focus-lost`, `after-loss` or `resume`. State is `written`, `unseen`
  (not within its bound) or `refused` (no encoder to ask, or the codec threw).
- `srt-drain {state, ms, bytes, held}`: state is `emptied`, `timed-out` (at 2 s) or `unknown` (a reading failed).
  `bytes` is what the send buffer held at the start, left out when not read; `held` is what was left at the close.
  It replaces N75's `vendor-log` line, which said only a buffer left at the bound.

Both kinds are listed in the allow-list. Capture-record admits a kind outside the list, and the keys are its own.

**Device check that would confirm it:** the same lock, Home and two Stops on a stream code, then the recording.

- Each edge loses at most a fraction of a GOP (under 3 s), against 6.1–7.4 s in R-60ES.
- Each Stop's tail is under 0.5 s.
- The record holds `keyframe {cause: focus-lost, state: written}` at the lock and at Home,
  `keyframe {cause: after-loss}` 2 s after each, and `keyframe {cause: resume}` 2 s after each return.
- Each Stop has `keyframe {cause: stop, state: written, ms}` with ms under 300, `srt-drain {state: emptied}`, and the
  takes line, all with the broadcast's sid, in Send record.
- A `written` keyframe's `ms` may be a natural keyframe that the encoder had already made and that was written just
  after the ask (review M5): the ask's mark is the count before it, and any later keyframe passes it. At a Stop on the
  3 s grid the line can read a few ms. The last GOP then starts at that keyframe and is just as short, so the loss is
  unchanged, but a low `ms` is not the encoder's response time.
- If an edge's keyframe reads `unseen`, or the losses stand with written keyframes, the hypothesis is wrong for that
  edge. Then the GOP is not what Cloudflare drops, and the next suspect is the receiver's latency window (N75 (a)).

### N77 — Cloudflare still lost about 6 s at a lock, and 4.7 s of a broadcast with no transition, though the phone sent every byte

**Status:** open. Accepted by the owner on 2026-12-04 (below); the cause is unknown and every explanation here is a
hypothesis.
**Where:** nothing changed. Evidence for N74, N75 and N76, which stand.

**Seen:** R-JYZ3 (build 1612 = N74 to N76, two broadcasts), set against R-60ES (build 1606).

- **The phone sent everything.** Every keyframe ask was written (10 of 10; the tap shows a real IDR at the lock's focus
  loss). SRT dropped 0 and lost 1, and the send buffer stayed at 185 ms or less. `srt-drain` read `emptied` with 0 bytes
  held at both Stops, so nothing was left on the phone at a Stop. Audio left the phone up to 1.2 s late at the lock
  (1606: 1.8 s; 1596: 3.5 s).
- **B1 (lock, Home, Stop):** 235.27 s recorded against 242.39 s sent, 7.1 s lost (2.9%; build 1606: 5.9%). The lock
  still lost about 6.2 s: Cloudflare's recording has nothing from about 2 s before the focus loss to about 6 s after
  (11:09:44 to 11:09:52.5; build 1606: about 7.4 s). Home, the Stop's tail and the start together lost under 1 s
  (build 1606: Home 6.1 s, tail 1.5 s). So N76 removed Home's loss and B1's tail, and moved the lock's by about 1 s.
- **B2 (no transitions, organiser start, Stop):** 62.96 s recorded against 67.64 s sent, 4.7 s lost (6.9%). It cannot
  be placed: the tap wrote only its first two windows, so it did not cover B2.

| Build | B1 lock | B1 Home        | B1 Stop tail | B1 total | B2 total |
| ----- | ------- | -------------- | ------------ | -------- | -------- |
| 1606  | ~7.4 s  | ~6.1 s         | ~1.5 s       | 5.9%     | 5.4%     |
| 1612  | ~6.2 s  | < 1 s together |              | 2.9%     | 6.9%     |

**So:** the lock's loss happens inside Cloudflare's ingest or recording. Nothing on the phone shows why: the bytes left,
the keyframes are in place and the buffer was empty at each Stop.

**Hypotheses (none proven):**

1. **A residual audio/video desync at screen-off, the leading suspect.** Cloudflare's input events in earlier rounds
   named `INPUT_GOP_OUT_OF_RANGE` and `SEGMENT_DROPPED_AV_DESYNC` at focus changes (N47, N49 and the unlock in N66).
   R-JYZ3's lock still sent audio up to 1.2 s behind video for about 2 s (the tap's A-V reads down to -740 ms at
   send). That may be enough for Cloudflare to drop a segment, whatever the keyframes. N76's keyframes cannot touch it.
2. Cloudflare discards around a send-rate disruption at screen-off, whatever the IDR.
3. B2's loss is a start trim and/or an end cut (build 1606's B2 was a start trim of about 0.85 s and a tail of about
   3.2 s, with no loss mid-broadcast). That is a guess from the earlier round, not a reading of this one.

**Decision (owner, 2026-12-04):** both broadcasts are under the 10% bar (owner, 2026-12-03: fix found gaps first, then
10% overall at most). Accepted, PR #88 pushed, and this finding left open.

**Next steps when reopened:**

1. Read Cloudflare's own input events for R-JYZ3's B1 input, at the lock (about 11:09:44 to 11:09:52): whether
   `SEGMENT_DROPPED_AV_DESYNC` or `INPUT_GOP_OUT_OF_RANGE` is there. This is the first step; it tests hypothesis 1.
2. A tap that covers every edge and every broadcast, so that B2's loss is placed.
3. A Cloudflare-side comparison for the lock: a second recording path, or Cloudflare's own ingest stats.

### N78 — A relaunched activity crashed the app: Expo Router's shared router dies with the old root

**Status:** fixed (2026-12-23), to be confirmed on the phone.
**Where:** `app/_layout.tsx`, `src/hooks/nativePorts.ts`, `src/services/native/expoRouterNavigation.ts`,
`src/services/incomingLink.ts`; the order is pinned in `test/rootRelaunch.test.tsx`.

**Seen:** build `b00c54c4`, 2026-12-23, started from the launcher with no link. One font size change was fine, the next
showed "The imperative router is unavailable before the first render has finished."

**Cause:** a font size, display size or language change is in none of the activity's `configChanges`, so Android
relaunches it. The JavaScript process stays, and the new activity's React root starts before the old one has gone: Expo
posts the old activity's `onDestroy` and runs the new one's `onCreate` at once (`ReactActivityDelegateWrapper.kt`).
`expo-router` 58.0.32's exported `router` is one object for the process. The new root binds it, then the old root's
cleanup unbinds it, for good (`ImperativeRoutingQueueBridge` in `routingQueueContext.js`). Which of the two comes first
is a race, so it crashed on some relaunches and not on others.

**Fix:** a root moves with its own router, from `useRouter()`, and never with the exported one.

**What else two roots shared:** the links. An old root could hear or take the new one's, and a link already opened could
open again. Only the last root to begin hears a link now, and each root parks its own. A link the old root heard goes to
the new one only if the old one's Home had not taken it, so one tap is acted on once (`claim`, `IncomingLinkPort`).

**Recents after Back:** the activity is opened on the link it was first opened with, and the link opened again. Android
marks that launch (`FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`), and the native part of N79 now takes the link off it.

**Owed on a phone:** ten font size changes in a row, and a link opened from Recents after Back.

### N79 — A link that restarted a killed app was lost, and the last match came up instead

**Status:** fixed with its neighbour below (2026-12-23), to be confirmed on the phone.
**Where:** `src/domain/mode/linkInbox.ts`, `src/services/incomingLink.ts`, `src/hooks/useLanded.ts`,
`SpentLinkPackage.kt` in `modules/capture-engine`; `test/rootRelaunch.test.tsx` ("a link that restarts
an app Android had killed").

**Seen:** build `b00c54c4`, 2026-12-23. The process was killed in the background with its task still in Recents, then an
app link was opened. The phone showed the match it had been killed in, with nothing said, so a scorer could score the
wrong one. Once by itself, then in 1 of 2 forced tries (`am kill`, then `am start -a android.intent.action.VIEW`).

**Cause:** Android creates the activity again on the intent it first had, here the launcher's, and hands the link to
`onNewIntent` on its own. React Native's `getInitialURL` reads the activity's intent (`IntentModule.kt`), so it answered
null. Its `url` event for `onNewIntent` is dropped when there is no context yet (`ReactHostImpl.kt`), and unheard when
JavaScript has not listened yet. Which of the two comes first is a race, so some tries worked.

**Fix:** `expo-linking`'s native side notes the URL of every intent as it comes (`LinkingReactActivityLifecycleListener`),
and `getLinkingURL()` reads the last. The first root of a process takes that one. A link is also
heard only once the router shows where the reopen gate sent the app (`useLanded`): before that the Home about to go took
it, and its answer ("Link not valid", "Unpair & open") went with that Home.

**The neighbour:** an activity first opened BY a link keeps that link as its intent. Kill the app, then open it from the
launcher or from Recents, and Android creates the activity on the old link again: it read as a new one and opened, over
whatever match came after it. JavaScript cannot tell it from a new tap on the same link. `SpentLinkPackage.kt` can: at
`onActivityPreCreated`, with a saved state (or the Recents mark of N78), it takes the link off the activity's intent
before React Native or `expo-linking` reads it, so `getInitialURL` answers null and the current match reopens. Expo's own
listeners cannot, since `MainActivity` hands `super.onCreate` null. A new link that wakes the activity comes through
`onNewIntent` on an intent of its own and still opens.

**A second one:** with the activity destroyed and the process alive, `getInitialURL` answered the first link after a new
one was tapped, and took its place. A launch URL never replaces or follows a link that came by event now, whichever is
heard first; that part is JavaScript's and holds without the native one.

**Limits:** a link that starts the app and is not opened before Android kills it is not opened when the app comes back. A
link the old root's Home took just before a relaunch is acted on there: its match is saved and comes up, or waits on
Home's Continue card, but a refusal ("Link not valid") goes with the old Home.

**Owed on a phone**, on a fresh prebuild: first open by link A and scan match B, then (1) `am kill` and the launcher: B
comes up; (2) `am kill` and link C: C opens; (3) "Don't keep activities", the launcher: B; (4) the same, link C: C; (5)
Back from Home, then Recents: no link opens; (6) the app closed and link A tapped: A opens.

### N80 — A relaunch with unsent taps could lose one the pad had shown, and send another twice

**Status:** fixed (2026-12-23). Found by reading, after N78; proved in `src/hooks/rootPorts.test.ts`, not on the phone.
**Where:** `src/hooks/rootPorts.ts`, `src/hooks/nativePorts.ts`, `src/hooks/scoringHub.ts`, `src/services/modeStore.ts`.

**Cause:** each React root built its own ports, so after a relaunch (N78) two tap queue stores wrote the same files, each
keeping only its own order of writes, and two hubs ran the same match. With taps unsent, the old root's hub went on
sending in the background while the new pad played the match. It sent the first tap a second time, and when its answer
came it wrote its own, shorter queue over the file. A tap made since was gone from the disk, and lost if the app was then
killed. The old hub's clean-up also read an old copy of the saved codes, and could delete the link of a match the new root
had just saved. Match Day's store had the same fault: two roots noting a match each kept one.

**Fix:** what guards a file lives as long as the process. The ports are built once (`portsForRoots`) and each root adds
only what is its own: its router, its links, its scan, its notices, its window's brightness, the phone's language and
zone. The hub is one per tap queue store. Handing over from the old hub was rejected: the new root cannot tell when the
old one has gone.

### N81 — The iOS scanner is written and has never been compiled

**Status:** open (2026-12-24). Written against the documented API; nothing here has run.
**Where:** `modules/code-scanner/ios/CodeScannerModule.swift` and `ScannerSheet.swift`; the iOS keys in `app.config.ts`.

**What was written:** the scan Android gets from Play services, on iPhone from VisionKit's `DataScannerViewController`: QR
only, full screen, with a Cancel bar, one result, then gone. The config names the camera text and the associated domains.

**Why it is uncompiled:** the build machine had no Xcode on 2026-12-24, only the command line tools, so no iOS SDK.
What was done instead is a type check, not a build: both files pass `swiftc -emit-sil` (Swift 6.3.3, language modes 5 and
6, iOS 16.4 Mac Catalyst target) against the UIKit in the macOS SDK, a copy of that SDK's VisionKit interface with its
"unavailable on Catalyst" marks taken off, and hand-written stand-ins for the parts of `ExpoModulesCore` they call.

**Unproven:**

1. It compiles and links in the app, on Expo's Swift settings.
2. The sheet comes up over Home and reads a Seazn QR, with the logo in its centre.
3. Cancel answers `cancelled`, Home is usable after it, and a second scan opens.
4. The first scan asks for the camera and goes on once it is allowed. The code no longer asks `isAvailable`, which may
   still be false just after the first yes: `startScanning()` decides once the sheet is up. Refused, or refused earlier,
   Home says `scanner.denied`.
5. A second `scan` while one is up, or while iOS is asking, answers `cancelled` and shows no second sheet.
6. The app going to the background with the sheet up ends the scan as `cancelled` and takes the sheet down, so Home is
   showing on the return and takes a link tapped meanwhile (it is dropped after 10 s). This replaces an earlier rule that
   started the camera again on the return. Home's half is tested with the fake scanner; the sheet's is not. Not covered:
   leaving while iOS's own camera question is up, before there is a sheet.
7. The Cancel item and VisionKit's guidance in es, fr and nl. They are the system's own, in a language the app's
   Info.plist lists; `CFBundleLocalizations` now lists all four. They follow the phone's language, not the app's own
   pick. iOS 26 may draw Cancel as a cross. The camera question's own text (`NSCameraUsageDescription`) is English only
   until Expo's `locales` are set.
8. A tapped `/app/` link opens the app. That also needs the web's `apple-app-site-association` and the Apple team.
9. A `present` or `dismiss` that UIKit drops still answers, `cancelled`, and the next scan opens. The answer sits in a box
   (`ScanAnswer`) that tells it once and, let go unanswered, says `cancelled`; Home waits with no time limit, so a scan
   that never answered would lock scanning until a restart. It works only if UIKit lets the dropped sheet go.

**The motion text:** the generated Info.plist carries `NSMotionUsageDescription`, which expo-sensors' plugin adds, although
the app's accelerometer path (`nativeMotion.ts`) never asks for motion permission. `app.config.ts` sets the words, "Reads
how the phone is held, to turn the screen.", so the library's default never ships. English only, as above.

**Phones that cannot scan:** `DataScannerViewController` needs an A12 chip. An iPhone 8, 8 Plus or X runs iOS 16.4 and
says `isSupported` false. The scan answers `noPlayServices` there, Android's word, because its line, "This phone can't open
the code scanner.", is the true one where `failed`'s "Try again" is not (the controller's ruling, 2026-12-24; renaming the
word is a port change left for later). No device capability is required of the phone, so it can still open a match by link.

**Closes when:** a local iOS build compiles it, then a real iPhone or BrowserStack passes 2 to 9. The Simulator has no
camera, so there `isSupported` should be false and the scan answers `noPlayServices`.

### N82 — On an iPhone, Update opened Google Play

**Status:** the button is gone there (2026-12-24); open until the app has an App Store record.
**Where:** `src/hooks/storePageWiring.ts`, `src/hooks/useScoringMatch.ts` (`useStoreUpdate`), `UpdateBanner.tsx`,
`ScoringStateCard.tsx`; `src/ui/screens/UpdateOffer.routed.test.tsx`.

**Found by:** the whole-branch review of the iPhone work, read from the code. No iPhone has shown it.

**What would happen:** when the web moves to a newer engine, a scorer mid-match reads "Seazn needs an update to keep
scoring this match". The primary button, Update, opened the app's Google Play page on every platform. In Safari that page
updates nothing.

**Cause:** the gap began in the spec. The iPhone design listed where Live Stream is offered and how each phone differs,
and never the store link, so the build kept Android's address as a constant in a hook.

**Fix:** the store page is a fact in `Ports`, `storePage`: Google Play's on Android, null on iOS (the controller's ruling,
2026-12-24). Where it is null no Update is drawn, on the pad's banner or on the outdated state's card, and "Score in the
browser" takes the lime plate. Android's screens are as they were.

**Closes when:** the App Store record exists and `storePageFor` answers its URL on iOS. Until then an iPhone's scorer is
not told where the update is, only how to go on in the browser.
