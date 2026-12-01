# Stage A: the phone draws the score (Android; YouTube and Seazn-hosted)

Date: 2026-11-29. Status: **approved by the owner** ("reword it and approve", 2026-11-29, after the Seazn-hosted wording in §6.1 item 9). Nothing is built. It replaces the held draft
`2026-11-27-phone-score-source-design.md` (kept for its record of decisions). No build plan until the owner approves this.

Repos: the capture app (this one) and the web (`seazn-club/seazn.club`). Web facts in §4 were read from web
`origin/main` `7dbf63488e` on 2026-11-27, from code, not run; re-read them before planning. Spike evidence: N54 and the
spike ledger `.superpowers/sdd/2026-11-26-phone-overlay-spike/progress.md` (branch `spike/phone-overlay`, local).

## 1. Intent

The owner wants the phone to put the scoreboard into its own video and send it to the destination with no compositor,
and to choose on the web, per match, whether the compositor or the phone draws the score. In the owner's words: "reduce
the latency and improve the perfomance, no blurs and we can move the camera withuot shuttering" (2026-11-26).

Measure, do not assume, whether this meets that. Removing the compositor removes one decode and encode and one hop. It
does not change the camera, so it is not expected to change stutter on a pan. The phone does more work.

Stage A is the first of several stages (controller's proposal, owner "Ok good", 2026-11-28): A phone overlay (this
document); B a throwaway cloud relay trial; C a relay for YouTube with a reconnect video and realtime video-status
messages; D Seazn-hosted through the relay. Multiple cameras and iOS are later.

## 2. Owner's decisions

Quoted and dated. Everything not listed here is the controller's proposal, marked where it matters.

| #   | Decision                                                                                                                                                                                                                                                                                                                                                     | Source                                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The phone may draw our web scoreboard into its video; the web controls whether a match uses the compositor                                                                                                                                                                                                                                                   | 2026-11-26/27                                                                                                                                |
| 2   | Approach A of the held draft: a web choice, the server tells the phone. Two choices only; "Camera only" dropped                                                                                                                                                                                                                                              | 2026-11-27                                                                                                                                   |
| 3   | The phone shows the scoreboard on its preview with the compositor too, never in the video it sends                                                                                                                                                                                                                                                           | 2026-11-27                                                                                                                                   |
| 4   | The filming screen takes no score taps ("We don; want to score in same live screen")                                                                                                                                                                                                                                                                         | 2026-11-27                                                                                                                                   |
| 5   | Sponsors: Phone is allowed for sponsored matches; the phone shows sponsors but records no airing proof, and the organiser is told so. Supersedes the 2026-11-27 rule (sponsored matches compositor-only on production)                                                                                                                                       | "B, i think , its already comim soon placehoder" (sponsor proof is a "coming soon" placeholder today), 2026-11-29                            |
| 6   | Release targets in §9                                                                                                                                                                                                                                                                                                                                        | "Yes", 2026-11-27                                                                                                                            |
| 7   | Never cut animation to save heat ("make sure that we can use great and good animation")                                                                                                                                                                                                                                                                      | 2026-11-28                                                                                                                                   |
| 8   | No polling on a timer; changes travel by realtime messages                                                                                                                                                                                                                                                                                                   | 2026-11-28                                                                                                                                   |
| 9   | Keepalives, silence timeouts and one read of current state after each reconnect are allowed                                                                                                                                                                                                                                                                  | 2026-11-28                                                                                                                                   |
| 10  | Stage A is **YouTube only**; Seazn-hosted matches always use the compositor until the relay design                                                                                                                                                                                                                                                           | 2026-11-28                                                                                                                                   |
| 11  | Stage A adds no new timed checks; the existing ones (phone's 2 s viewer playlist check, the beat, the server's ingest check) stay and are replaced in a later stage                                                                                                                                                                                          | "1, keep existing checks for now", 2026-11-28                                                                                                |
| 12  | Phone ships **without a reconnect screen** for viewers until the relay stage                                                                                                                                                                                                                                                                                 | 2026-11-28                                                                                                                                   |
| 13  | The score page keeps itself up to date over its own realtime connection; the app only watches its health                                                                                                                                                                                                                                                     | "1, page updates itself", 2026-11-28                                                                                                         |
| 14  | The score is always inside the video. A Seazn player drawing the score over the video is rejected                                                                                                                                                                                                                                                            | 2026-11-28                                                                                                                                   |
| 15  | Overlay pages are redesigned per sport, each with its own layout; no shared bar; today's bar/bug position option goes; most sports start with one default design                                                                                                                                                                                             | 2026-11-28/29                                                                                                                                |
| 16  | Multiple cameras are parked; nothing designed now may block them                                                                                                                                                                                                                                                                                             | 2026-11-28                                                                                                                                   |
| 17  | No charging per viewer-minute                                                                                                                                                                                                                                                                                                                                | 2026-11-28 (bears on D, not A)                                                                                                               |
| 18  | Phone is offered on production from the first release; no switch keeps it staging-only                                                                                                                                                                                                                                                                       | "1B", 2026-11-29                                                                                                                             |
| 19  | Today's page gets realtime updates and health signals **in phone mode only**; the compositor, OBS and YoloBox keep today's page until the overlay redesign                                                                                                                                                                                                   | "2B", 2026-11-29                                                                                                                             |
| 20  | If the source is Phone and the device cannot draw the score (iOS, a refused display, an encoder), viewers get no score; the phone does not report whether it can draw                                                                                                                                                                                        | "3B", 2026-11-29                                                                                                                             |
| 21  | **Phone is the default and the only choice offered in Stage A.** No per-match choice on the web; nobody picks the compositor. The compositor code is kept unchanged, to be offered later if a phone or HDMI setup cannot draw the score. No customers yet, so no older app versions to support. Supersedes the per-match choice of decisions 1-2 for Stage A | "We will build a Stage A with Phone Overlay and use this default and nobody choose the Compositor, we will keep the old code...", 2026-11-29 |
| 22  | **Seazn-hosted matches use the phone overlay too.** Supersedes decision 10: the compositor is used by no destination in Stage A                                                                                                                                                                                                                              | "No Seazn Hosted also using the Phone Overlay", 2026-11-29                                                                                   |
| 23  | **One replay per match on Seazn-hosted**, however long the phone was away: the web joins the recording parts before the move to Bunny                                                                                                                                                                                                                        | "A, add it and start the plan", 2026-11-29                                                                                                   |

Decision 5 is superseded (sponsor airtime design, 2026-11-30): the phone records an airing proof for each sponsor
card, a picture of the score layer alone, and the organiser is no longer told that none is recorded
(`docs/superpowers/specs/2026-11-30-sponsor-airtime-proof-design.md`).

Decision 15 is its **own project** in the web repo (controller's split). Stage A sets only the rules every overlay page
must follow (§7), so any sport's design works on the phone, the compositor, OBS and YoloBox without an app change.

## 3. Goals, non-goals, anti-goals

**Goals:** one score source in the viewers' video per broadcast, decided by the server; Phone works to YouTube; the same web
score page on every host; a score-page fault never touches the camera stream.

**Not in Stage A:** a reconnect, starting or finishing screen without the compositor; sponsor
proof from the phone; replacing existing timed checks; the overlay redesign itself; score taps on the filming screen;
iOS; 1080p or 60 fps; HDMI-camera support; any change to the encode ceiling or the degradation ladder.

**It has failed if:** viewers ever see two scoreboards; a score-page fault stops or degrades the camera broadcast; the
phone draws a score of its own (React Native or native); an animation is cut or simplified to save heat; a key or token
reaches a log, an error or the session record; the phone's preview with the compositor puts the score into the video.

## 4. Today (web `7dbf63488e`, read not run)

- `stream_mode` is `composed` or `passthrough`, per fixture (`fixture_stream_settings`), copied to each session
  (`fixture_stream_sessions.mode`). Passthrough is labelled "Camera only. The score won't be on the stream."
- YouTube and pasted destinations work without a compositor: Cloudflare forwards the camera input. The stream key
  never reaches the phone. A Seazn destination is forced to composed (`stream-sessions/start.ts`).
- The phone's descriptor already carries `overlayUrl` (the public overlay page, with an optional key that only grants
  realtime). The phone ignores it (AGENTS §7).
- The overlay page draws the score bar, match cards, moments and sponsor breaks. It **polls the score**. Its key is one
  fixed value per fixture, the same one handed out in the OBS link, and cannot be cancelled alone. A private fixture is
  refused in three places (page, score poll, realtime token).
- The page's score poll **writes sponsor assignments**, even for a preview, with no proof of airing.
- Ready, alive and stale signals exist only inside the compositor path, which also turns on proof.
- Contract schemas are closed: a new field in the descriptor or waiting answers fails the phone's parser until the
  contract is vendored (`pnpm contracts:vendor`). The next re-vendor also brings the encoder-format record keys.

## 5. Approaches

**Who decides who draws the score**

- **A. The web decides per match and tells the phone. Picked** (decision 2). One authority, so two scoreboards cannot
  be chosen.
- B. The phone draws whenever the web says "Camera only". Rejected: the web could not tell whether a score is drawn.
- C. A switch on the phone. Rejected: the owner wants web control, and the server could draw a second score.

**Who keeps the score page up to date on the phone**

- **1. The page itself, over its own realtime connection, as in OBS or YoloBox. Picked** (decision 13). One page and
  one update path everywhere; the web can improve it without an app release. The phone must watch its health.
- 2. The app receives realtime messages and passes scores into the page. Rejected: a second update path only for the
     phone, which could differ from OBS and needs an app release to change.

**How the phone draws the page** (controller's call, from the spike)

- **Hidden display. Picked.** The web view lives in a window on a private virtual display (`VirtualDisplay` +
  `Presentation`) whose surface is the overlay's input to the app's copy of StreamPack's surface processor. Android
  draws it as a normal window. Spike: all CSS animation variants drew correctly, background transparent over the
  camera, 30 fps out over a 14-minute YouTube run, kept drawing with the phone locked, and no reload at Go live.
- Detached web view copied by a pump. Rejected: distorted CSS animations (decision 7).

## 6. Design

### 6.1 Web

1. **No choice on the web in Stage A** (decisions 21, 22). Every broadcast's score source is **Phone**, whatever its
   destination: YouTube, pasted or Seazn. The compositor's code is kept unchanged so a per-match choice can be offered later. How today's `stream_mode`
   setting and its "Camera only" label are hidden or retired is left to the builder; nothing is migrated.
2. **Fixed for a broadcast.** The session records the source it started with.
3. **Sponsors:** a match with sponsors uses Phone too (decision 5); no airing proof is recorded. _Superseded (sponsor
   airtime design, 2026-11-30): the phone records an airing proof per sponsor card._
4. **Say plainly** where the organiser sets up streaming: the score is drawn by the Seazn Android app; a camera or
   encoder without it shows no score; viewers see no reconnect screen if the phone drops; sponsors are shown but no
   airing proof is recorded. _Superseded in its last clause (sponsor airtime design, 2026-11-30): the organiser is no
   longer told that no airing proof is recorded._
5. _(Reserved: the per-match choice, when the compositor is offered again.)_
6. **Telling the phone.** A new field `scoreSource`: `"server"` or `"phone"`, in the descriptor and in the waiting
   answers, with `overlayUrl` beside it in both, so the preview is right before Go live. The descriptor decides for its
   broadcast. In Stage A it is always `"phone"`; `"server"` stays in the contract for when the compositor is offered
   again. Contracts change in the web repo first and are vendored.
7. **The phone's own overlay key.** Reads one fixture's overlay, private or not, and nothing else. It stays the same
   for the pairing and fixture, so answers never force a reload. Replacing the match's stream code revokes it.
   Realtime-only keys already issued gain nothing. What revoking does to a broadcast already running: the page goes
   stale and §6.2 item 5 applies. **On a court code** (controller's call after the builder check): one key per court
   pairing, reading whichever fixture the court is streaming; replacing or withdrawing the court code revokes it. The
   page reloads as each match arrives (§6.2 item 3), not because of the key.
8. **Score page** follows §7. In phone mode it writes no sponsor records (today's poll writes them even for a preview).
   _Superseded for the airing log only (sponsor airtime design, 2026-11-30): in phone mode the page reports sponsor
   airings at `host=phone`; it still writes no assignment it does not write today._
9. **Seazn-hosted: the camera input becomes the output** (decision 22). Today a Seazn match goes phone → Cloudflare
   input 1 → compositor → input 2 (`programme`) → Seazn player and recording → Bunny. In Stage A it goes phone → input
   1 → Seazn player and recording → Bunny: one Cloudflare input per match and no compositor machine. The Bunny step is
   unchanged. The web change is to stop forcing composed for a Seazn destination, and to point every place that looks
   up the `programme` input at input 1 instead: the signed live player, the recording and its move to Bunny, cost
   tracking and the sweep. Input 1 gets the signed playback and allowed origins input 2 has today. The compositor's path
   stays in the code, unused.
   9a. **One replay per match** (decision 23). Cloudflare's live input records automatically with `timeoutSeconds: 180`
   (web `relay/config.ts`, read at `7dbf63488e`): a phone away longer than 3 minutes ends that recording and the next
   connect starts another. With the compositor gone, every long drop now splits the recording. Before the move to
   Bunny, the web joins a match's parts, in order, into one video, and Bunny gets that one. A match with one part is
   unchanged. How they are joined (Cloudflare, Bunny or a job of our own) is left to the builder, checked against cost
   and the shared prepaid account. YouTube is not affected: Seazn's broadcast has auto-stop off, so a drop never ends it.
10. **The phone's viewer check with Seazn-hosted.** Red LIVE needs the viewers' picture confirmed, and with no
    compositor there is no programme phase. Signing the camera input would break the phone's unsigned `playbackUrl`,
    so for a Phone session the server sends a `playbackUrl` the phone can read: signed, valid for the longest broadcast
    plus rejoins, with the token where the contract's bare manifest form allows it (no query) if Cloudflare's signed
    form permits; otherwise the contract changes in the web repo first. The phone treats the whole URL as a secret.
11. **Rework later (accepted):** stage D moves Seazn-hosted onto the relay, which reworks items 9 and 10 again.

### 6.2 Phone

1. **When to draw**, with `overlayUrl` present: `"phone"` draws on the preview and into the encoder's frames;
   `"server"` draws on the preview only; missing or unknown `scoreSource` draws nothing. Without `overlayUrl`, nothing.
   One Kotlin parser reads it; no setting is added to the app. With the compositor, the preview is the score as the
   phone loads it, not what viewers see.
2. **How:** native. The hidden display (§5) feeds the app's copy of StreamPack's surface processor, which draws into
   the encoder's frames and the preview. StreamPack stays pinned. No React Native scoreboard, ever.
3. **The web view lives for the whole pairing**, so Go live, backgrounding before air, camera rebuilds and reconnects
   do not reload it. The spike did **not** meet this for backgrounding before air (the streamer and its web view were
   released and the page reloaded on return): the plan must solve it, and a device test proves it. A court's pairing loads each match's page as that match arrives.
4. **Failure:** a page that fails or a draw that throws leaves a plain camera and a streaming phone. The page reloads
   with a backoff. A virtual display that cannot be created means no score, a record line, an urgent status line
   telling the operator the score cannot be shown (controller's call, 2026-11-29), and streaming as normal.
5. **Stale or missing score:** the status line says so, as an urgent line in four languages. If the page reports its
   score stale for 60 s, the phone removes it from the picture until fresh. No score is better than a wrong one.
6. **Cost:** frames arrive when the page changes, up to 30 a second. Main-thread cost of the hidden display is not
   measured yet (the old pump's draw was 10-36 ms); touch response must be checked with the largest card up. The
   degradation ladder is unchanged and the score is never shed; heat is recorded.
7. **The slate** (camera taken or app in the background) carries no score.
8. **Sound:** starting the camera early for the preview must not mute the phone for the wait before air.
9. **Safety:** the page loads only from the build's Seazn host, cannot navigate away, shows no dialogs, has no bridge
   to the app beyond the health signals of §7, and the virtual display is private (no other app can put content on
   it). `overlayUrl` never reaches a log line, an error or the record.
10. **Record:** lines for source chosen, page ready, page failed, stale and fresh, overlay removed after an error,
    display refused. New keys go through the record contract.
11. **Rules to amend with this design:** AGENTS §7 (the phone draws no score) becomes: the phone may show the web's own
    score page on its preview, and put it into its video only when the server says Phone; it never draws a score of its
    own. §6's "nothing is drawn over the camera box" gains the same exception.

### 6.3 Keeping it extendable (controller's proposal)

A camera is not the broadcast; the destination belongs to the broadcast; the server step stays optional and replaceable
(nothing, Cloudflare forwarding, a relay or the compositor); broadcast start and stop stay separate from a camera
joining or leaving; `scoreSource` is the broadcast's choice and every camera follows it. No multi-camera field is added.

## 7. Rules every overlay page follows (the overlay contract)

So any sport's design works on the phone, the compositor, OBS and YoloBox:

- **16:9**, transparent background, laid out to fill whatever 16:9 size the host gives it (today's page uses a
  1920 × 1080 canvas; the phone hosts it at 1280 × 720). Controller's call after the builder check, replacing a fixed
  1280 × 720.
- **Realtime updates**, with keepalives and a silence timeout; one read of current state on load and after each
  reconnect; never a read on a timer (decisions 8, 9).
- **Health signals to its host:** ready (first score drawn), alive, stale (no confirmed current state for N seconds, N
  left to the builder) and fresh again. Carried in a way that works with no app bridge for other hosts (left to the
  builder).
- **Host mode** in the URL (e.g. `host=phone`): no delay setting; no sponsor records; serves a private fixture when the
  key allows. _Superseded for the airing log only (sponsor airtime design, 2026-11-30): host mode reports sponsor
  airings at `host=phone`; it still writes no assignment it does not write today._
- No links, pop-ups, audio, autoplay video, or navigation.
- Any CSS animation is allowed (decision 7).

The redesign project builds new pages to these rules. Stage A changes today's page only in phone mode (`host=phone`,
decision 19); other hosts keep today's behaviour, including its score poll, until the redesign replaces the page.

## 8. Constraints

- One score source in the viewers' video per broadcast, decided by the server. With the compositor, the phone's preview
  score never reaches the encoder: its own test.
- 720p30, 3000k ceiling. StreamPack strictly 3.2.1. Android only.
- Copied files keep their Apache 2.0 headers with a line saying what changed.
- The spike is throwaway and not merged. Code taken from it is rebuilt to this repo's rules and reviewed.
- Cloudflare account shared and prepaid; a YouTube test is one run of at least 10 minutes, asked for first.

## 9. Order and testing

1. Web: the choice, labels, `scoreSource`, the phone's key, and today's page brought to §7 in phone mode.
2. Phone: production overlay behind `scoreSource`.
3. **First device task:** a locked phone with a remote Go live: the page loads and keeps updating with the screen off
   and the app not showing. One spike run kept drawing when locked after Go live; loading while locked is untested. A
   failure comes back to the owner before more is built.

Tests: the full flow on staging. **Against the intent**, same scene, light and network, Compositor then Phone: delay
(film a clock), sharpness of small text and movement on a good and a weak network, frame rate, heat. **Release
targets** (decision 6), over a full-length match: preview and outgoing video at 29 fps or more in normal streaming; on a
good network, delay and sharpness no worse than the compositor; a score-page fault never stops or damages the stream;
heat recorded and reviewed, the score never removed because of heat. With decision 18 there is no runtime switch: the
release that offers Phone on production is the gate, so it goes out only once these targets are measured (controller's
reading of 1B with decision 6; the owner may release before that). Before
release: either landscape side; background, lock, camera switch, reconnect and slate; a private fixture; more than one
phone model; an outdoor warm-day run.

## 10. Known risks

- Heat over a full match, especially outdoors near 30 °C, is unmeasured; the spike reached level 2 in 14 minutes.
- During the locked spike run the app's bitrate fell to 720k; cause unknown.
- With Phone, a dropout shows YouTube viewers loading or "stream will end shortly" (accepted, decision 12).
- Weak network: the score is part of the phone's video and loses quality with it.
- The hidden display was proven on one phone (NE2211, Android 16).
- **Seazn-hosted delay may not improve.** The web asks Cloudflare for low-delay playback only on the compositor's input;
  its code comment says that option does not take B-frames, wants a 2-4 s keyframe gap and prefers RTMP to SRT.
  Whether the phone's SRT camera input can use it is unknown: test early.
- Seazn-hosted viewers also get no reconnect screen (decision 12), and replays carry whatever the phone sent.
- Decision 20: a broadcast set to Phone from a device that cannot draw has no score, and nobody is told. The web's text
  beside Phone says it needs the Seazn Android app.
- Decision 19: until the redesign, today's page keeps polling for the compositor, OBS and YoloBox (an accepted
  exception to decision 8), and two behaviours of one page exist.

## 11. Left to the builder

How the page signals health to its host; the stale threshold; where the web view's owner sits in the engine; record
kinds' names; the reload backoff; the web's query and UI layout; the exact labels.
