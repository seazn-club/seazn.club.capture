# Focus edges: encoder events off the main thread, one sound clock — design

Owner approved 2026-12-02 ("double check before starting and do"), after the trace run R-RE1N
(build 1571). Evidence: `.superpowers/sdd/2026-11-29-stage-a-phone-overlay/focus-loss-diagnosis.md` §8
(git-ignored; the numbers that matter are copied here).

## Why

Locking the phone, unlocking it or pressing Home while live loses viewers' picture: in R-RE1N Cloudflare
dropped 7.6 s at the lock and 7.3 s at the unlock (`SEGMENT_DROPPED_AV_DESYNC` at 15:41:48Z), and in
R-650Z 13.6 s at the lock and 21.6 s at Home. The phone kept publishing; Cloudflare threw the segments away.

## What the trace proved (R-RE1N, Perfetto + the TS tap)

- At each focus edge the whole phone is saturated for 1–2 s (8 cores at 100%: system_server, systemui,
  the camera service, kswapd). Our GL thread waits for CPU: video holes of 100–433 ms. Not ours to fix.
- Both encoders deliver their `MediaCodec.Callback` events on the **main looper**: StreamPack 3.2.1's
  `MediaCodecEncoder` calls `setCallback(callback)` with no handler (javap: `MediaCodec.setCallback:(Callback)V`),
  so Android uses the looper of the thread that made the codec, or the main one. Main blocks 460–1,052 ms
  at each edge; the audio input thread then waits up to 1,014 ms for input buffers, the mic overruns, and
  the stream has **audio holes of 360–981 ms** (one for one with the logcat's lost-mic-data lines).
- After the first edge **audio runs +145 ± 15 ms ahead of video** until the next reconnect: StreamPack's
  `AudioRecordSource.getTimestampInUs` stamps each buffer with `AudioTimestamp.nanoTime`, the time of the
  newest frame the mic has, ignoring `framePosition`, so a backlog of unread audio moves every later stamp.
- GOPs stayed 2.998–4.098 s, inside Cloudflare's 2–10 s. A keyframe after a gap is not needed.
- `INPUT_GOP_OUT_OF_RANGE` after the reconnect (15:46:41) is not explained. Out of scope; watched in the round.

## Goals

1. The encoders' callbacks never run on the main thread.
2. Every audio buffer is stamped with the capture time of its **first** sample, on the same monotonic
   clock as video (`AudioTimestamp.TIMEBASE_MONOTONIC`, which is `System.nanoTime`'s, as StreamPack's
   `TimeUtils.currentTime` and the camera's timestamps are).
3. Safety net (my recommendation, taken with the owner's "do"): when the mic still loses audio, the gap is
   filled with silence stamped in the gap, so the audio track has no hole.

## Non-goals

The CPU-starved video holes; a keyframe after a gap; the GOP-out-of-range event; iOS; any change to the
StreamPack version; any JS, snapshot or contract change.

## Approaches

- **A. Our dispatcher provider + our own mic source (chosen).** `cameraSingleStreamer` already takes our
  `dispatcherProvider` and `audioSourceFactory`. An `IDispatcherProvider` of ours gives the encoders
  dispatchers backed by a `HandlerThread` looper, so a codec made there gets that looper for its events;
  a mic source of ours (an `IAudioSourceInternal` over `AudioRecord`, CAMCORDER, no effects, as now) stamps
  from `framePosition` and fills gaps. No fork, both at the seams StreamPack offers.
- B. Fork or patch StreamPack. Rejected: a vendored fork to maintain for two small changes.
- C. Reflection into StreamPack's private fields. Rejected: brittle across versions, untestable.

## The rules (pure, in `core`, JVM-tested)

- **First-sample time:** `t_first = ts.nanoTime − (ts.framePosition − framesReadBeforeThisBuffer) × 1e9 / rate`,
  where `framesReadBeforeThisBuffer` counts frames this source has read since start. When `getTimestamp`
  fails, fall back to the previous buffer's `t_first + its duration` (never the wall clock now).
- **Monotonic:** a stamp is never at or before the previous one; a stamp that would be is moved to the
  previous end.
- **Gap:** when `t_first − previous end > max(1.5 × buffer duration, 30 ms)`, the gap is filled with silent
  buffers of the normal size stamped from the previous end, before the real buffer is given out. A gap
  longer than 2 s is not filled (the stream is reconnecting or stopped; the session's own rules apply),
  and is recorded.
- **Record:** at most one `audio-gap {ms, count, lost, dropped}` line a minute, like `overshoot` (N65),
  and one at a stop or a release for what is held: `ms` the silence filled, `count` the gaps filled,
  `lost` the gaps left unfilled (over 2 s, or over 256 buffers), `dropped` the stamps refused for a
  backlog over max(the recording's buffer and the read, 2 s) (amended after review 1, M1, M3, and fix
  round 2, N2: the record's keys must be the contract's listed keys, and `filledMs` is not one; N66).
  No credential, no snapshot field.

## Proof

- JVM tests for the clock rules, written first (failing): backlog keeps stamps true; overrun gap filled;
  > 2 s not filled; timestamp failure fallback; monotonic.
- The dispatcher: an Android-side check is device-only; the build records the encoder callback thread
  name once per broadcast (`encoder-thread {video, audio}`), and the round's logcat/trace shows main
  free of codec events.
- Device round (build with the TS tap): live; lock 20 s; wait 30 s; Home 20 s; wait 30 s; two shade pulls;
  Stop. Pass: Cloudflare recording loses nothing at the lock, the unlock or Home; no
  `SEGMENT_DROPPED_AV_DESYNC`; the tap shows A/V within ±20 ms throughout and no audio hole over 30 ms.

## Left to the builder

Thread names; buffer size (keep StreamPack's); where the classes live inside `capture/` and `core`
(follow the existing split: pure rule in `core`, Android glue in `capture/`).

## If wrong

Both parts sit at StreamPack's own seams and can be reverted alone. A source of ours that misbehaves
shows in the tap and the record before any viewer; the round decides.
