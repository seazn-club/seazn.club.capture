# Who draws the score: server or phone

Date: 2026-11-27. Status: **superseded by `2026-11-29-stage-a-phone-overlay-design.md`; kept for its record.** Was: **draft, held. Nothing is built.** The owner replied "approve", then, before any plan was
written: "don't do end designe yet. just do spike or brainstorm design only" (both 2026-11-27). Brainstorming and
throwaway tests only; no build plan.

## 0. Gaps found after the draft (web code read at `7dbf63488e` by a helper; not run, not checked again)

- **Overlay key:** today's key is one fixed value per fixture and is the same one in the OBS link. It cannot be
  cancelled alone, so letting it open a private match would widen every key already handed out. A phone needs its own
  key that can be cancelled. What cancelling does to a broadcast already running is open. A court's code is not tied
  to one fixture.
- **Private match:** refused in three places (page, score poll, realtime token), not one.
- **Sponsors:** hiding Phone on screen is not enough. Sponsors can be added after Phone is stored, the API accepts it,
  and with no compositor available the match falls back to Phone. There is no single "this match has sponsors" check.
- **Sponsor records:** the page's score poll writes sponsor assignments, even for a preview, with no proof of airing.
- **Page signals:** ready, alive and stale exist only inside the compositor path, which also turns on proof.
- **`scoreSource`:** needs the broadcast's own stored mode, the destination, and a court's own destination.
- **Contracts:** the schemas are closed, so the phone's parser must be checked before the web sends a new field. The
  next re-vendor also brings the encoder-format record keys.
  Repos: capture app (this one) and web (`seazn-club/seazn.club`). Web facts below were read from web `origin/main`
  `7dbf63488e`; they are read from code, not run. Spike evidence is finding N54.

## 1. Intent

The owner wants to stream with the phone drawing the scoreboard, to YouTube and to Seazn Hosted, with no compositor in
between, and to choose from the web whether a match uses the compositor. The reason, in the owner's words: "reduce the
latency and improve the perfomance, no blurs and we can move the camera withuot shuttering".

Measure, do not assume, whether this meets that. Removing the compositor removes one decode and encode. It does not
change the camera, so it is not expected to fix stutter on a pan. The phone does more work, not less.

## 2. Owner's decisions

- The phone may draw our web scoreboard into its video; test it to YouTube and Seazn Hosted with no compositor.
- The web controls whether a match uses the compositor.
- Approach A (section 4), with **two** choices. "Camera only" is dropped.
- Local testing of web changes goes over USB, not a public link.
- The phone shows the scoreboard with **Server** too ("in server also, we need to draw the scoring in phone",
  2026-11-27), on the phone's screen only, never in the video it sends.
- The filming screen **shows** the score and takes no score taps ("We don; want to score in same live screen",
  2026-11-27). Entering points stays on a second phone (Remote scoring) or the web.
- **Sponsors** (the controller's proposal; the owner answered "Yes", 2026-11-27): Phone is allowed with a warning for
  testing; a real sponsored match needs Server until the phone can record proof. How this is enforced, the
  controller's call: on production the web does not offer Phone for a match with sponsors; on staging it offers it
  with the warning.
- **Release targets** (the same answer), over a full-length match: preview and outgoing video at 29 fps or more in
  normal streaming; on a good network, delay and sharpness no worse than Server; a scoreboard fault never stops or
  damages the camera stream; heat recorded and reviewed, and the score never removed because of heat. Missing a
  target keeps Phone test-only while the cause is found.

| Choice | Phone's preview | Video the phone sends | Who viewers' score comes from |
| ------ | --------------- | --------------------- | ----------------------------- |
| Server | scoreboard      | camera only           | compositor                    |
| Phone  | scoreboard      | camera + scoreboard   | phone                         |

Everything else in this document was the controller's proposal; the owner approved the document as a whole.

- **Multiple camera views are parked** (2026-11-28: "LEt's park this later, but whatever we design now , that should be
  extendble later on"). None is built or designed here, but nothing designed now may block it.

- **Realtime, not polling** (2026-11-28: "Ok , make sure that don't use x seconds polling and make sure that all we have
  to do with realtime communication."). Nothing in this draft may learn of a change by asking on a timer. **This is not
  yet worked through.** It conflicts with what exists or was agreed before: the phone's regular beat (kept as truth and
  fallback in the 2026-11-24 nudge design), the phone's 2 s viewer playlist check, Match Day's 15 s poll (AGENTS §8) and
  the overlay page's score poll without realtime. Open, to settle before any plan: whether connection keepalives and
  silence timeouts are allowed (a dropped phone cannot send a message saying so), how a lost message is made good on
  reconnect, how a locked phone is reached, and how the viewers' picture is confirmed without the playlist check.

- **Great animations** (2026-11-28, on a suggestion to use fewer, simpler animations to reduce heat: "don't do thos,
  make sure that we can use great and good animation"). Heat is not to be reduced by cutting animation. **Not yet
  met:** the spike's off-screen web view drew some CSS animations at the wrong shape (an animated strip squeezed the
  word on it; an animated block squashed strip and word; cause unknown), and the demo's strip wipe and fade were
  removed to get round it. Any way of drawing the page must show ordinary web animations correctly on the phone.

### 2a. What keeps it extendable (controller's proposal, not approved)

Build one camera. Do not bake "one camera" into anything that would then have to be broken:

1. **A camera is not the broadcast.** A match's broadcast has camera sources, one today. Whatever stores, names or
   reports a phone's feed can name which camera it is.
2. **The destination belongs to the broadcast, not to a phone.** YouTube, the Seazn player and replays follow the
   broadcast's one output, so a switcher can later sit between cameras and that output.
3. **The server step stays optional and replaceable.** Today it may be nothing (Cloudflare forwards), a forwarder or the
   compositor. Viewers' pages do not depend on which.
4. **Start and stop of the broadcast stay separate from a camera joining, dropping or leaving,** wherever the wire or
   the stored state has to say either.
5. **`scoreSource` is the broadcast's choice** and every camera of it follows it. If cameras draw the score, each draws
   it from the same score feed.
6. **No multi-camera field, screen or setting is added now.** Contract schemas are closed, so a later camera field is
   a contract change made in the web repo first.

## 3. Today

- `stream_mode` is `composed` or `passthrough`, stored per fixture (`fixture_stream_settings`) and copied to each
  session (`fixture_stream_sessions.mode`). Null means composed when the deployment can run it, else passthrough.
- The web labels passthrough "Camera only. The score won't be on the stream."
- YouTube and pasted destinations already work without a compositor: Cloudflare forwards the camera input to the
  destination. The stream key never reaches the phone.
- A Seazn destination is forced to composed (`stream-sessions/start.ts`). Its live page, replays, recordings, the move
  to Bunny and cost tracking all use the compositor's second Cloudflare input (`role = 'programme'`).
- Programme phase, the reconnecting screen and sponsor airing proof come only from the compositor. Billing already
  works without it: the server's ingest poll sees the camera, then takes the credit.
- The phone's descriptor already carries `overlayUrl` (the public overlay page, with an optional key that only grants
  realtime). The phone ignores it (AGENTS §7).
- The public overlay page draws the score bar, match cards, moments and sponsor breaks. It does not draw the starting,
  reconnecting or final scenes, or send proof. A private fixture is not served to it (inferred from code).

## 4. Approaches

- **A. A web choice of who draws the score; the server tells the phone. Picked by the owner.** One authority, so two
  scoreboards cannot be chosen. Costs web and phone work.
- **B. Phone draws whenever the web says "Camera only".** Less work. Rejected: the web could not tell whether a score
  is being drawn.
- **C. A switch on the phone only.** Rejected: the owner wants web control, and the server could draw a second score.

## 5. Goals, non-goals, anti-goals

**Goals:** one scoreboard source per broadcast; YouTube and Seazn Hosted both work with Phone; same web scoreboard
design either way.

**Not in the first version:** entering points on the filming screen (decided against); iOS; a reconnecting screen made without the compositor; sponsor proof from the phone;
Take photo including the score; 60 fps or 1080p; any change to the encode ceiling or the degradation ladder.

**It has failed if:** viewers ever see two scoreboards; a scoreboard fault stops or degrades the camera broadcast; the
phone draws a score in a second way of its own; a key or token reaches a log or the session record.

## 6. Architecture

```
SERVER
  web ──score──▶ compositor
  phone camera ──SRT/RTMPS──▶ CF input 1 ──▶ compositor (draws) ──▶ CF input 2 ──▶ Seazn page + replay
                                                                              └──▶ YouTube

PHONE
  web ──"phone" + scoreboard link──▶ phone;   web ──score──▶ scoreboard page inside the phone
  phone: camera + page ──▶ preview
                       └──SRT/RTMPS──▶ CF input 1 ──▶ Seazn page + replay
                                                  └──▶ YouTube
```

## 7. Web

1. **The choice.** Per match, "Who draws the score?": **Server** or **Phone**. Stored values stay `composed` and
   `passthrough`; only their meaning and labels change, so there is no data migration (there are no users to carry
   over). A court's matches each use their own setting. Overlay style stays for both. Overlay delay shows for Server
   only: on the phone the score arrives after the live picture it belongs to, so it is not delayed.
2. **Default:** Server. If this deployment cannot run the compositor, Phone, and the page says why.
3. **Fixed for a broadcast.** As today, the session copies the choice. Changing it during a broadcast affects the next.
4. **Beside Phone, say plainly:** needs the Seazn app (a camera or encoder without it shows no score); no server
   reconnecting screen; no sponsor proof.
5. **Telling the phone.** A new field `scoreSource`: `"server"` or `"phone"`, in the descriptor and in the waiting
   answers, with `overlayUrl` beside it in both, so the preview is right before Go live. The descriptor decides for
   its broadcast. The contracts change in the web repo first and are vendored (`pnpm contracts:vendor`).
6. **Overlay page, phone mode** (`host=phone`): tells its host when it is ready, alive, and when its score is stale;
   no delay; serves a private fixture when the URL carries a valid key. The key grants reading that one fixture's
   overlay and nothing else.
7. **Seazn Hosted with Phone:** stop forcing composed. Everything that picks the `programme` input picks by session
   mode: the signed live player, replays, recordings, the Bunny move, cost tracking and the sweep. The camera input
   gets signed playback and allowed origins. The compositor's path is unchanged.
8. **The phone's own viewer check.** Red LIVE needs the viewers' picture confirmed. With Phone there is no programme
   phase, and signing the camera input would break the phone's unsigned `playbackUrl`. For a Phone session the server
   sends a `playbackUrl` the phone can read: signed, and valid for the longest broadcast.

## 8. Phone

1. **When to draw, with `overlayUrl` present:** `"phone"` draws on the preview and into the encoder's frames;
   `"server"` draws on the preview only; a missing or unknown `scoreSource` draws nothing. Without `overlayUrl`,
   nothing. The answer is read by the one Kotlin parser; no choice or switch is added to the app.
   With Server, the preview is the scoreboard as the phone loads it, **not** what viewers see: their score is delayed
   to match the video, and the server's reconnecting screen is not shown. The web view's cost (item 6) is paid in
   both choices, and everything below about failure, stale scores and safety applies to both.
2. **How:** native, as in the spike: the app's own copy of StreamPack's surface processor draws the web page into the
   encoder's frames and the preview. StreamPack stays pinned. No React Native scoreboard, ever.
3. **The web view lives for the whole pairing**, so Go live, backgrounding before air, camera rebuilds and reconnects
   do not reload it. A court's pairing loads each match's page as that match arrives.
4. **Failure:** a page that fails or a draw that throws leaves a plain camera and a streaming phone; a fault on the
   preview does not remove the score from the broadcast. The page is reloaded with a backoff.
5. **Stale or missing score:** the status line says so, as an urgent line in all four languages. If the page reports
   its score stale for 60 s, the phone removes it from the picture until it is fresh again: no score is better than a
   wrong one.
6. **Cost:** draw only when the page changes, at most 30 a second. The spike measured 10–36 ms of main-thread time per
   draw, so the app's touch response must be checked with the largest card up. The degradation ladder is unchanged and
   the score is never shed; heat is recorded.
7. **The slate** (camera taken or app in the background) carries no score.
8. **Sound and notifications:** starting the camera early for the preview must not mute the phone for the whole wait
   before air.
9. **Safety:** the page loads only from the build's Seazn host, cannot navigate away, shows no dialogs and has no
   bridge to the app. `overlayUrl` never reaches a log line, an error or the record.
10. **Record:** lines for source chosen, page ready, page failed, stale and fresh, and the overlay removed after an
    error. New keys go through the record contract.
11. **Rules to amend with this design:** AGENTS §7 (the phone draws no score) becomes: the phone may show the web's
    own scoreboard page on its preview, and may put it into its video only when the web chose Phone; it still never
    draws a score of its own. §6's "nothing is drawn over the camera box" gains the same exception.

## 8a. Settled after the builder check (controller's calls unless marked)

- **Plans and credits** (from the web code): both streaming entitlements are on for every plan, and a broadcast takes
  one credit either way. Phone changes neither. If the overlay entitlement is ever off for an organisation, Phone is
  not offered to it.
- **Part 1 and Seazn:** until Part 2 lands, a Seazn destination is still composed. `scoreSource` always reports what
  the broadcast will really do: `"server"` for a Seazn destination, and `"server"` while no destination is known. The
  web shows Phone as unavailable for Seazn, with the reason.
- **The overlay key** in phone mode reads one fixture's overlay, private or not, and nothing else. It stays the same
  for as long as the pairing and the fixture do, so answers never force a reload. Replacing the match's stream code
  revokes it. Realtime-only keys already issued gain nothing.
- **Signed `playbackUrl`:** the token sits where the current contract's bare manifest form allows it (no query),
  if Cloudflare's signed form permits; otherwise the contract changes in the web repo first. The phone treats the
  whole URL as a secret: masked in the record and logs. It lasts the longest broadcast plus rejoins. To be proved
  early in Part 2.
- **A locked phone** (remote or automatic Go live) is Part 1's first task: a device check that the page loads and
  keeps updating with the screen off and with the app not showing. A failure comes back to the owner before more is
  built.

## 9. Constraints

- One scoreboard source in the viewers' video per broadcast, decided by the server. With Server, the phone's preview
  scoreboard never reaches the encoder: this needs its own test.
- 720p30, 3000k ceiling. StreamPack strictly 3.2.1. Android only.
- Copied files keep their Apache 2.0 headers with a line saying what changed.
- The spike is throwaway: its branch is not merged. Code taken from it is rebuilt to this repo's rules and reviewed.
- The Cloudflare account is shared and prepaid. A YouTube test is one run of at least 10 minutes, asked for first.

## 10. Order and testing

1. **Part 1, YouTube:** the web choice and labels, `scoreSource`, phone mode on the overlay page, and the phone's
   production overlay.
2. **Part 2, Seazn Hosted:** section 7, items 7 and 8.
3. **Part 3, later: a lightweight server** for Phone matches (owner: "2 OK", 2026-11-27). It forwards the phone's
   video without drawing on it or re-encoding it. It needs its own design before it is built.
   - **First, a separate throwaway test:** switch from the phone's video to a prepared reconnect video and back, to
     YouTube and to the Seazn player, without breaking playback. If this fails, the main reason to build it weakens,
     and the result comes back to the owner.
   - **Then, in scope for its design:** the reconnect video made before the match, with that match's sponsors; input
     from Cloudflare input 1 (unproven for an SRT input); output to input 2 for Seazn, which may reuse today's live
     playback and replays; sponsor proof from the phone's report of what it showed, checked against a still from the
     video (needs new proof rules); telling the app video is going out.
   - **It assumes** the phone draws the starting and finishing screens, which Parts 1 and 2 do not include. That
     comes into Part 3's design.
   - It never adds graphics to camera video. Cameras without our app still need Server.

- **USB:** a debug build may open `http://localhost` through `adb reverse`, for the overlay page only. It checks
  drawing and score changes against a local match. It does not test pairing or the stream, and a release build never
  allows it.
- **The full flow** runs on staging.
- **Against the intent**, same scene, light and network, Server then Phone: delay (film a clock), sharpness of small
  text and movement on a good and a weak network, phone frame rate, heat. Report each, better or worse.
- **Before release:** one full-length match on a phone with heat recorded; either landscape side; background, lock,
  camera switch, reconnect and slate; a private fixture.

## 11. Known risks, unproven

- **Delay on Seazn Hosted may not improve.** The web asks for low-delay playback only on the compositor's input. Its
  code comment says that option does not take B-frames, wants a 2–4 s keyframe gap and prefers RTMP to SRT. Whether
  our phone's SRT input can use it is unknown; test it early in Part 2.
- Weak network: the score is part of the phone's video, so it loses quality with it.
- With Phone, what YouTube or Seazn viewers see during a dropout is unmeasured.
- The spike's 29 fps limit was not met throughout the real-scoreboard run; the cause is unknown.

## 12. Left to the builder

How the page's changes are detected; the exact page-to-host signals; where the web view's owner sits in the engine;
record kinds' names; the web's query and UI code layout; the reload backoff.
