# Stage A phone overlay — device results

Status: the phone draws the web's score page into its video on a device, and #81 merges with the on-air stall it
uncovered fixed in part (the owner, 2026-12-01: "merge now and do one more fix"). Across a run of Home and lock on air
the recording lost about 60 s of about 466 s (13%), against 106 of 314 s (34%) before the stall fix; what is left is
the next PR's. Its round, R-QDX4, lost about 48 of 366 s (13%) with SRT's sender dropping nothing: at the second lock
it sent steadily through 15 s lost, which points downstream of it; the first and third locks are mixed, the first Home
and the slate unsettled, and the cause is open, the TS tap next. Design `docs/superpowers/specs/2026-11-29-stage-a-phone-overlay-design.md`, plan
`docs/superpowers/plans/2026-11-29-stage-a-phone-overlay.md` (ledger of record:
`.superpowers/sdd/2026-11-29-stage-a-phone-overlay/progress.md`, git-excluded). The owner's OnePlus NE2211, Android 16,
the dev twin, local arm64 release builds, staging, a Seazn-hosted video on the staging fixture court-code-device-test.

Evidence is labelled: **record** is the session record, named by its ref; **VOD** is the Cloudflare recording, read
against a clock in the picture (a wall clock, the laptop console's ON AIR timer, or the score page's match timer drawn
by the phone); **logcat** is the controller's
capture of the phone's log; **ledger** is a result the ledger records. Times are UTC. Cloudflare videos are named by the
first 8 characters of their id. No URL, token, key, stream code or playback link is in this file.

## Rulings

### The owner's

| Ruling                                                                                                                                                                                                                                | Date       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| **R-S1**, "Wait, don't restart (Rec)": with clean egress, a lagging playlist is waited out and the status line says the picture is delayed; restart only on a stall, and never within about 10 s of a lock, a wake or a focus change. | 2026-11-30 |
| **R-S2**, "Record it, accept (Rec)": the score freezes in the video while the phone is locked; a known limit, with the operator guidance to keep the phone unlocked on Live Stream.                                                   | 2026-11-30 |
| **The ceiling**, "Restart after 3 min (Rec)", after reading F-P5-13: a clean-link lag that stands 3 minutes continuously outside every transition window restarts the link once. Amends R-S1.                                         | 2026-12-01 |
| "OK for device rounds": one 1 h signed Cloudflare playback link per staging device-round recording, without asking.                                                                                                                   | 2026-12-01 |
| "merge now and do one more fix": #81 merges after a pre-merge round; the per-second egress line and the slate frame-size fix go in a new PR after it.                                                                                 | 2026-12-01 |
| "yes", after R-QDX4: #85 merges with the `srt-stats` stretch fix folded in, and a development-only build records the exact bytes the phone sends after each lock and focus change (a local branch, never merged).                     | 2026-12-01 |

### The controller's (ledger)

| Ruling                                                                                                                                                                                                                                                                                                            | Cost if wrong                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Fix the on-air camera recreate in #81: routed, on air, with the camera as the streamer's source, the preview's stop and reset only hide the viewfinder (N59).                                                                                                                                                     | One more device round.                                                                |
| The direct route (no page held) still recreates on air: a follow-up, not #81 (N59).                                                                                                                                                                                                                               | An organiser with a refused page gets the old ~3 s cut.                               |
| The stall fix's review minors M1, M3, M5, M6 and M7 go into fix round 1; M2 (the line clears while viewers are still behind) and M4 (a routine line under heat) are deferred until there is device evidence.                                                                                                      | A slightly larger round 1.                                                            |
| The narrower readings in round 1: `srt-gate never-opened` for I2, nothing held after a released row until a window passes, hysteresis on the delayed word only, audio dropped before a connection's first keyframe.                                                                                               | One more small round.                                                                 |
| Round 3, before the build: the docs that contradicted the ceiling; the count reset only once the delayed word is off; the cleared line carries `lagMs`; a time cap on an alternating pipeline lag; the gate needs 5 bytes before it reads the adaptation field; the fixture's model; the misleading ceiling test. | One extra short round.                                                                |
| Pre-merge item 1: a due ceiling restarts while the delayed word holds, not only on a raw lagging verdict.                                                                                                                                                                                                         | One restart, after 3 minutes of "delayed", of a drip that might have caught up alone. |
| 2026-12-01: the ceiling's count starts whenever the delayed word holds, after a transition's window too ("whenever the delayed line has been on for 3 minutes").                                                                                                                                                  | A restart a few seconds earlier than a stricter reading.                              |
| 2026-12-01: a due ceiling on a poor link restarts through the stuck ladder: a poor link with viewers 3 minutes behind should restart.                                                                                                                                                                             | One extra restart on a bad link.                                                      |

## Stage A on the device

| Item                                           | Result   | Evidence                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The phone's score is in the Seazn-hosted video | **Pass** | R-2Q5Q's recording `c84d817f…` carries the phone's score overlay (VOD). Build 1468's YouTube run carried it too: the scorebug, the RESULT card and "Powered by Seazn Club" (ledger, 2026-11-30).                                                                                                                    |
| No camera-session recreate on air              | **Pass** | R-2Q5Q (build 1470): the session was created once, at 22:34:46, and not again until 22:41:05, after the stop, across three Homes and four locks (ledger). R-NDKT (build 1487): not again across three Homes and three locks until another app took the camera at 09:27:57.8 (logcat). The rule: `KeptPreview`, N59. |
| No crash                                       | **Pass** | Neither run had a crash or a "Can't release video source output surface" (R-2Q5Q: ledger; R-NDKT: logcat).                                                                                                                                                                                                          |
| Stop is a 3 s hold                             | **Pass** | R-2Q5Q at 22:41:04 (`intent.stop`, ended `operator-stopped`, `wasLive` true); R-NDKT at 09:29:35.94. R-NDKT's Go live was the operator's hold too (09:21:48.85). (record)                                                                                                                                           |

Before these, build 1468's round (record R-5J2F) passed the page staying loaded for the whole pairing (one
`overlay-ready`, at pairing, through a background, a lock and a network loss) and a stale score coming back fresh with
no reload (stale 17:21:10, fresh 17:21:29, across a network loss from 17:20:51 to 17:21:23). It also found the on-air
camera recreate that N59 fixed.

## The stall

### Seen: R-2Q5Q against the control R-9DR4 (build 1470, 2026-11-30)

| Measure                    | R-2Q5Q, touched (Home ×3 and four locks on air)                                                         | R-9DR4, untouched for 5 min      |
| -------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------- |
| On air                     | 22:35:43 (the organiser's Go live, the phone locked) to 22:41:04, about 5 min 20 s                      | 23:09:00 to 23:14:20             |
| SRT connections            | 5 (43 + 105 + 24 + 59 + 83 s, about 314 s)                                                              | 1 (23:09:04.9 to 23:14:21.3)     |
| Not-delivered restarts     | 4: 22:36:32 lagging, 22:38:18 lagging, 22:38:42 stalled, 22:39:41 lagging; outages 1.7, 2.9, 1.6, 1.7 s | 0                                |
| Egress before the restarts | 3 Mbps, dropped 0, lost 0                                                                               | 3 Mbps, dropped 0, lost 0        |
| Cloudflare's camera ingest | errored at 22:37:56 and 22:38:37                                                                        | never errored                    |
| Recording                  | `c84d817f…`, 207.6 s: about **106 s missing** (34%)                                                     | `10ac443c…`, 314.95 s of 316.4 s |

The VOD was spliced with no timestamp gap over 0.33 s. Read against the console's ON AIR timer, about 27 s were missing
before on-air 0:47 and about 52 s between on-air 1:15 and 3:17 (22:36:58 to 22:39:00), the windows that hold the
playlist stalls. Airplane mode was ruled out: the Quick Settings tile read it off at every refresh from 22:34:35 to
22:39:22, with no Wi-Fi connect or disconnect. Home or a lock on air caused the stalls; the camera was not recreated
(N59), so something else in the stream changed.

### Diagnosis (ledger, 2026-11-30; medium-high confidence)

Each lock, wake or focus change starved the app's normal-priority media threads for 0.3 to 2 s on the hot NE2211: the
camera held 30 fps, the encoder's output was held about 2 s and then released 42 to 50 frames at once, and the
microphone overran 27 times (none in the control). The SRT sink stamped each packet with its capture time, so the held
frames reached Cloudflare past SRT's 2,000 ms latency and were dropped as too late. DeliveryWatch's four restarts at
about 20 s of lag account for about 104 of the 106 s lost. Ruled out: a stretch with no video, PTS going backwards, a
resolution change and missing keyframes.

### The fix

| Part           | What                                                                                                                                                                                               | Finding       | Commits                                               |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ----------------------------------------------------- |
| B              | libsrt stamps each packet as it is sent, and each connection starts at its first video keyframe (`SrtStartGate`, reading a frame's start from the buffer), with an `srt-gate` line per connection. | N55           | `86e2f939`, `35977872`, `bb0a3212`, `f5a8ac0c`        |
| C              | A clean-link lagging playlist is waited out and reads "Viewers' picture is delayed" (R-S1), with hysteresis; no restart within 10 s of a transition, with a 30 s release.                          | N56           | `ccec9076`, `1069ca7d`, `7c882aad`                    |
| The ceiling    | The delayed word that holds 3 minutes outside every window restarts the link once (the owner's ceiling).                                                                                           | N56           | `fb9c7fea`, `3f031436`, `2ce777d4` (pre-merge item 1) |
| A              | The sink's and RTMP's threads at video priority; StreamPack's own pinned at video and audio priority.                                                                                              | N56           | `f2fb77da`                                            |
| D              | A `pipeline-lag {lagMs}` line for each second held over 500 ms, capped once it stands; a `transition {state}` line for each lock and focus change while paired.                                    | N56           | `2fbe1914`, `15af52c3`, `0c36b19f`, `45e35053`        |
| Docs           | N55, N56, R-S1's amendment of S2, R-S2, N57.                                                                                                                                                       | N55, N56, N57 | `8698db4e`, `4172658e`, `24cd182c`, `3aaf7906`        |
| The routed fix | On air the preview's stop and reset only hide the viewfinder; the skipped ones are paid at the broadcast's end, and a refused one stays owed.                                                      | N59           | `4ea9baf8`, `11f8c8a9`                                |

### After the fix: R-NDKT (build 1487, 2026-12-01)

On air 467 s, from the operator's hold at 09:21:48.85 to the operator's Stop hold at 09:29:35.94, over two SRT
connections: 09:21:48.85 to 09:27:42.75 (354 s) and 09:27:43.70 to 09:29:35.94 (112 s). The recording `c6ed4f91…` is
400.45 s for about 466 s connected, about 66 s short; read against the clock, about 60 s were lost (13%).

| Event                | When (UTC)                                                                                                         | The record                                                                                                                                                                                                                         | Lost in the recording (VOD)                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Start                | 09:21:48.85                                                                                                        | `srt-gate opened` (dropped 12, 477 ms)                                                                                                                                                                                             | None (the clock's 09:21:49 is the video's start)                                          |
| Home ×3              | 09:23:17–30, 09:23:49–09:24:08, 09:24:46–09:25:03                                                                  | `pipeline-lag` 515, 508 and 929 ms at the first; no not-delivered and no restart; one heartbeat failed (InterruptedIOException, 09:23:55, during the second)                                                                       | None                                                                                      |
| Lock 1               | screen off and on 09:25:22–23                                                                                      | `pipeline-lag` up to 1101 ms across the locks                                                                                                                                                                                      | About 3 s (09:25:19 to 09:25:23), no restart                                              |
| Lock 2               | 09:26:13–22                                                                                                        | as above                                                                                                                                                                                                                           | None, inferred: the per-event losses sum to the total without it; not read from the clock |
| Lock 3               | 09:27:06–30 (24 s)                                                                                                 | `viewers-delayed started` at 09:27:30.6 (`lagGrowthMs` 21198); focus-gained 09:27:32.0                                                                                                                                             | About 13 s while locked (09:27:02 to 09:27:16), no restart                                |
| The stalled restart  | 09:27:42.75                                                                                                        | `not-delivered {cause: stalled, stalledMs: 20290, lagGrowthMs: 33393}`, 10.7 s after focus-gained, so outside the window (R-S1); outage 1955 ms; second connection's `srt-gate opened` (dropped 8, 435 ms); `delivered` 09:27:51.3 | About 25 s (09:27:18 to 09:27:44): Cloudflare's held part was thrown away                 |
| Another app's camera | focus-lost 09:27:55.7; `camera-lost` (device to busy) 09:27:57.8; `camera-reopened` 09:28:36.9; resumed 09:28:37.5 | the slate on air; Cloudflare's camera ingest errored 09:28:01.2; `pipeline-lag` up to 1909 ms, `tick-late` 1275 ms, `frames-gap` 1013 ms; `viewers-delayed` 09:28:36.1 to 09:29:08.5; thermal 3 (shed `preview-framerate`)         | About 17 of 43 s: 09:27:54 to 09:28:37 shows as 26 s. The slate itself plays              |
| Stop                 | 09:29:35.94                                                                                                        | the operator's 3 s hold                                                                                                                                                                                                            | About 2 s                                                                                 |

The encoder held 30 fps in and out through the third lock (the phone's OplusFeedbackInfo), and the regulator saw no
drops, so there was no bitrate cut. The 20 s playlist stall before the restart was downstream of the encoder.

### Open: the next PR

- **Phone or Cloudflare at a lock.** The losses at the first and third locks came with a steady encoder and clean
  egress, so whether the phone or Cloudflare held the media is unproven: the record has no per-second egress line
  around a transition. The next PR adds one (the owner's ruling, 2026-12-01).
- **The slate.** About 17 of the slate's 43 s were lost, and Cloudflare's camera ingest read errored 3 s after the slate
  began. N57 (StreamPack's stuffing overwrites the header of any frame that fits one TS packet, and a still slate under
  VBR makes tiny P-frames) is the suspect, unproven: no frame sizes were read. The next PR's slate frame-size fix.

Both are built on `fix/stall-egress-slate`, and R-QDX4, below, ran both on the phone; the transition reset added after
it is core's tests only, device-unproven:

- **N62, `srt-stats`:** libsrt's sender counters once a second on SRT, for 30 s after each transition, connection start
  and `pipeline-lag` line; past 120 lines in one open stretch, one per 10 s until it closes. A transition starts a new
  stretch even inside an open window; a `pipeline-lag` line or a connect does not.
- **N57, proven and padded:** on 3.2.1's own bytecode, a still 1280×720 slate's 6 s from libx264 came out as 4 of 180
  frames to ffprobe, and 6 s of ffmpeg's silent AAC as no audio at all (whether the phone's MediaCodec AAC frames on a
  muted microphone are that small is unread). With every frame under one packet padded before the muxer (a
  filler NAL after a P-frame, fill elements ahead of an AAC block), all 180 and 283 frames read, decoding to the same
  pictures and samples. One `ts-pad` line per connection that padded.

### The next PR on the phone: R-QDX4 (build 1524, 2026-12-01)

Build 1524 is `fix/stall-egress-slate` at `8c73fa82`, with N62's `srt-stats` and N57's pad. On air from 14:24:05 to
14:30:11 on one SRT connection (attempt 1), with no restart, no reconnect and no stall; `srt-gate opened` once (dropped
12). The record kept 497 lines and dropped none. Cloudflare's live input history shows the one connection, 14:24:07.8
to the client's disconnect at 14:30:12.4, with no error state (ledger). The recording `ecb8ab07…` is 318.7 s for
366.3 s on air: about 48 s (13%) lost, read against the score page's match timer in the picture.

| Event     | When (UTC)                                                                                                                                                    | The record                                                                                                                                                                                                                               | Lost in the recording (VOD)                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Home 1    | focus-lost 14:25:15                                                                                                                                           | the sender steady, dropped 0                                                                                                                                                                                                             | About 3 s (timer 1:28 to 1:30)                  |
| Lock 1    | 14:27:23 to 14:27:36                                                                                                                                          | `srt-stats`: the sender steady at 2 to 5.7 Mbps; the send buffer peaked at 652 ms (677 KB) 0.7 s after screen-on                                                                                                                         | About 7 s at the unlock (timer 3:47 to 3:53)    |
| Lock 2    | 14:28:02 to 14:28:15                                                                                                                                          | `srt-stats`: the sender steady at 1.3 to 2.7 Mbps, buffer peak 278 ms, lost 0; the encoder about 30 fps throughout                                                                                                                       | About 15 s, the whole lock (timer 4:12 to 4:26) |
| Lock 3    | 14:28:34 to 14:28:35 (about 1 s)                                                                                                                              | `srt-stats`: one second of 25 packets (255 kbps), with `frames-gap` 1021 ms and `pipeline-lag` 1498 ms, then a 7.5 Mbps burst                                                                                                            | About 4 s (timer 4:45 to 4:48)                  |
| The slate | `camera-lost` 14:29:15.9 to `camera-resumed` 14:29:42.3; logcat: the app went to the background at 14:29:12.1 and the phone's camera app opened at 14:29:14.2 | egress 23 to 258 kbps (a still picture); `pipeline-lag` up to 2353 ms, `frames-gap` 1512 ms; `viewers-delayed` from 14:29:31 (growth 20.6 s) to the stop; thermal 3, shed `preview-framerate` 14:29:25; `srt-stats` capped from 14:29:22 | About 15 of about 30 s (timer 5:25 to 5:54)     |

The ledger's VOD note gives lock 2's sender as 1.3 to 6.4 Mbps over the lost span. The five spans sum to about 44 of
the 48 s; the rest is not placed. Across the broadcast, 273 `srt-stats` lines: 103,328 packets sent, 27 reported lost
and all retransmitted, 0 dropped.

- **Where the media was lost (N62).** SRT's sender dropped nothing and Cloudflare kept the one connection with no
  error, yet the recording lost whole spans of picture and sound. Read by N62's rule, set before the round: at lock 2
  the sender was steady through the 15 s lost, which points downstream of SRT's sender. Lock 1 is mixed: its send
  buffer grew to 652 ms (677 KB) at the unlock that lost 7 s, the phone's side of the rule, though the rate held. Lock 3
  is mixed: one thin second, a falling rate on the phone's side, then a burst. Home 1 (read only as the ledger's
  summary) and the slate (its lines capped at 10 s) are unsettled. So where the media is lost is open. The suspect is
  the stream's own timing at a transition (`pipeline-lag` up to 2.4 s there: the media's timestamps against when its
  bytes arrive), unproven.
- **The pad (N57).** One `ts-pad` line: `count` 404, `bytes` 3788, `source` both, so the phone's encoders made frames
  under one packet on both streams (the line has totals only). The slate's digital silence (about −91 dB, about 18 s)
  plays in the recording, as the quiet room (−40 to −61 dB) does throughout: padded AAC likely reached Cloudflare and
  played (the ledger reads it as N57's audio half confirmed). Not proven: `count` 404 covers both streams and is fewer
  than the about 840 AAC frames (1,024 samples at 48 kHz) in that 18 s alone, so not all of the silence was padded.
  The slate's picture still lost about half its time, as the locks lost theirs with no slate: so the slate's loss has
  another cause, most likely the locks'. The covered-microphone stretch was not separable from the quiet room.
- **The cap (N62).** A stretch open since about the first lock reached 120 lines at 14:29:22, 6 s into the slate, which
  then got one `srt-stats` line per 10 s. Fixed on `fix/stall-egress-slate` before merge (the owner's "yes",
  2026-12-01): a transition starts a new stretch even inside an open window; a `pipeline-lag` line or a connect does not.
  The first line after a transition in a capped stretch still spans up to 10 s, and a run of transitions is not capped
  (about 3,600 lines an hour at most, held by the record file's bound and Send's cut). Core's tests only:
  device-unproven.

**Open:** where the media is lost at a transition: downstream of SRT's sender at lock 2, mixed or unread at the rest. Next, the owner's "yes"
(2026-12-01): a development-only build that writes the exact bytes the phone sends to files on the phone, from each
transition and each connect until 60 s after the last, with each write's arrival time, to set against the stream's PCR
and PTS. It lives on a local branch and is never merged.

## Device-only claims: confirmed or not

| Claim                                                                   | Result                         | Evidence                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `srt-gate` opens once per connection, at its keyframe                   | **Confirmed** by the record    | R-NDKT: the gate's own `srt-gate opened` line, once on each of two connections, dropped 12 and 8, after 477 and 435 ms; no wire capture checked that the first packet sent was the keyframe                                                              |
| `transition` lines                                                      | **Confirmed**                  | R-NDKT: focus-lost and focus-gained at each Home, screen-off and screen-on at each lock                                                                                                                                                                  |
| `pipeline-lag` lines                                                    | **Confirmed**                  | R-NDKT: 515, 508, 929 ms at the first Home, up to 1101 ms at the locks, at most 1909 ms                                                                                                                                                                  |
| The delayed word's hysteresis (`viewers-delayed`)                       | **Episodes only**              | R-NDKT: started and ended episodes, started at 21,198 ms of growth after the third lock, and 09:28:36.1 to 09:29:08.5; no hold at 10–20 s of growth was observed                                                                                         |
| No restart inside a transition's window                                 | **Not exercised**              | No `restart-held` line; R-NDKT's one restart came 10.7 s after the last focus change, 0.75 s after the window closed                                                                                                                                     |
| The lagging ceiling                                                     | **Not exercised**              | No 3-minute drip in R-NDKT                                                                                                                                                                                                                               |
| No camera recreate on air, routed (`KeptPreview`)                       | **Confirmed**                  | R-2Q5Q (ledger) and R-NDKT (logcat); N59                                                                                                                                                                                                                 |
| A lock on air no longer costs the viewers' picture (N55, N56)           | **Not met**                    | R-NDKT: about 3 s at the first lock, about 13 s plus 25 s at the third. R-QDX4: about 7, 15 and 4 s at three locks, with SRT's sender dropping nothing (N62)                                                                                             |
| `srt-stats` lines around each transition (N62)                          | **Confirmed** by the record    | R-QDX4: 273 lines, one a second around each lock; capped from 14:29:22, 6 s into the slate (fixed before merge, device-unproven)                                                                                                                         |
| One `ts-pad` line per connection that padded (N57)                      | **Confirmed** by the record    | R-QDX4: one connection, one line, `count` 404, `source` both                                                                                                                                                                                             |
| Padded AAC plays after Cloudflare's ingest (N57)                        | **Likely**                     | R-QDX4: the record says audio frames were padded, and the audio in the recording plays, the slate's digital silence included; which frames were padded is not in the line, and its 404 (both streams) are fewer than that silence's about 840 AAC frames |
| Thread priority (part A) is what fixes the starvation                   | **Not proven**                 | The encoder held 30 fps through the third lock; codec callbacks on the main looper stay a question for a Perfetto trace (N56)                                                                                                                            |
| N57 on the slate                                                        | **Not fixed by the pad**       | R-NDKT: about 17 of 43 s lost. R-QDX4, padded: still about 15 of about 30 s lost, as the locks lose theirs; the covered-microphone stretch was not separable from the quiet room                                                                         |
| The delayed line's orange on the real strip; R-S2's freeze while locked | **Not recorded** in this round | —                                                                                                                                                                                                                                                        |

## Findings

In `_FINDINGS.device.md`. Amended with this round's evidence: N55 (the start gate), N56 (the stall and the ceiling,
including pre-merge item 1) and N57 (the stuffing, the slate); N57 and N62 also carry R-QDX4's. New:

- **N58**: Live Stream has no control to switch cameras, so Stage A's camera-switch checks cannot run on a device.
- **N59**: on air without a score page, Home or a lock still recreates the camera session (fixed for the routed path,
  Stage A's default).
- **N60**: a broadcast started by hand is not stopped after the result, as designed (A4).
- **N61**: after Stop, the camera HAL refuses the owed camera reset every time; harmless while Stop unpairs, unknown on
  a court code, where Stop keeps the court.
- **N62** (`fix/stall-egress-slate`): the record could not say whether the phone or Cloudflare held the media at a
  lock; the `srt-stats` line.

## Open and backlog

- **The next PR** (the owner's ruling, 2026-12-01): the per-second egress line around a transition, and the slate
  frame-size fix. Built on `fix/stall-egress-slate` (N62, N57) and run on the phone in R-QDX4: the `srt-stats` and
  `ts-pad` lines came, padded AAC likely plays, and the slate still loses about half its time. Left: the AAC frame sizes on a
  covered microphone, and a covered-microphone stretch that keeps its audio.
- **Loss at a transition** (N62, R-QDX4): at lock 2 the phone's sender was steady through 15 s lost, which points
  downstream of it; locks 1 and 3 are mixed, Home 1 and the slate unsettled; the cause is open. Next: the development-only build that records the bytes the phone sends (the
  owner's "yes", 2026-12-01; a local branch, never merged).
- **The direct route's recreate** on air (N59), a follow-up.
- **A court's Stop after the refused reset** (N61): not run on a device.
- **Deferred minors of the stall fix (ledger):** M2, the delayed line clears about 60 s after growth stops while viewers
  are still behind; M4, the routine delayed line is hidden by Phone hot or Not charging; an alternating pipeline lag's
  last suppressed seconds are never written, and `PipelineLag` runs on wall time; a lock resets the ceiling's count
  rather than pausing it (the owner's wording, "outside any lock or app switch", sanctions it).
- **Codec callbacks on the main looper** (N56): prove with a Perfetto trace across one lock before any StreamPack change.
- **A camera-switch control** (N58): a product call.
