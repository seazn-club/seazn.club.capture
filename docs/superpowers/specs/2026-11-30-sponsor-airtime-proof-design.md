# Sponsor airtime for phone streams, with an overlay-only proof picture (Android)

Date: 2026-11-30. Status: **design, approved in outline by the owner** (2026-11-30, §2). Nothing is built and there is
no plan yet. Revised the same day after the builder check (the controller's calls in §6.1, §6.5; a corrected privacy
guard, §9; a draft notice, §9.1), the owner's answers (decisions 5-7) and the overlay team's constraints (§6.6). It
supersedes Stage A decision 5 ("the phone shows sponsors but records no airing
proof") and Stage A §7's "host mode: no sponsor records" for the airing log only: the phone page still writes no
assignment it does not write today.

Repos: the capture app (this one) and the web (`seazn-club/seazn.club`). Web facts in §3 were read from web `origin/main`
`cb03490fcc` (Stage A merged) on 2026-11-30, from code, not run. Phone facts were read from `feat/stage-a-phone-overlay`
(PR #81), not yet on main. Re-read both before planning.

## 1. Intent

Since Stage A every stream is passthrough and the compositor never runs. The only writer of `sponsor_airings` is the
compositor's heartbeat, which carries the overlay page's `seazn:sponsor:start|end` console lines. Phone streams still
get a sponsor pick (`sponsor_assignments`, written by the page's read), so cards show on air, but no airtime is ever
recorded. A sponsor report cannot prove a phone stream showed anyone's card.

This design gives phone streams an airing log that is as honest as the compositor's, and a proof picture that shows
what the card looked like on air without ever holding a camera pixel.

## 2. Owner's decisions

Quoted and dated. Everything else is the controller's proposal, marked where it matters.

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Source                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 1   | **"Page reports, server trims."** The overlay page reports each sponsor card's show and hide, authenticated by the phone key it already holds. The server writes `sponsor_airings` clipped to the session's live window. Chosen over phone-only reporting and over deferring                                                                                                                                                                                                                                                                                                                                  | 2026-11-30            |
| 2   | **A proof picture**, with phone changes allowed "but without affecting privacy like create a image without screenshot or something". The phone captures the score layer only, never camera pixels: the overlay texture as composited into the encoder, about 320 × 180, once per card on air, with whether the score was in the outgoing video, the time and the card id. It uploads to a new web endpoint under the pairing's stream-code credential. The server keeps the airing and marks it proven or unproven; a "not in video" proof removes that span; with no proof the page's time is kept, unproven | 2026-11-30            |
| 3   | Binding rules: never cut animation for heat; the page and its URL are credentials, never in a record line, log or URL query; Android only; no backfill (no customers yet); provider-neutral ports and adapters; the score page is the web's, unchanged in what it draws                                                                                                                                                                                                                                                                                                                                       | 2026-11-30 (restated) |
| 4   | **Privacy, explicitly:** the proof picture can never contain the phone's screen, the status bar or notifications, other apps, the keyboard, system dialogs, or this app's own UI ("including notification, etc., right?")                                                                                                                                                                                                                                                                                                                                                                                     | 2026-11-30            |
| 5   | **Who sees the proof: "Organiser and sponsor".** The sponsor's shared report shows phone proofs too, with the same signed URLs and lifetime as compositor frames; a not-in-video proof is labelled so, never shown as proof of airtime                                                                                                                                                                                                                                                                                                                                                                        | 2026-11-30            |
| 6   | **Privacy copy: "I approve at plan review".** §9.1 stays a draft; the plan carries a step for that approval before it ships                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 2026-11-30            |
| 7   | **`?key=` in the page URL: "Follow-up, after airtime".** Out of scope here (§11)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 2026-11-30            |

## 3. Today (web `cb03490fcc`, phone PR #81; read, not run)

- **The page knows when a card is on air.** The moment queue (`components/overlay/moment-queue.ts`) holds a sponsor
  moment through `in`, `hold`, `out`. `sponsorQueueLines` (`lib/overlay-compositor.ts`) is a pure tracker: a sponsor
  moment entering `hold` is one `start {momentId, cardId, style, source, breakKind, at}`, its leaving one
  `end {momentId, at, cutShort}`. The carousel (`sponsor-card.tsx`) logs scene showings the same way. Both emit only at
  `host=compositor`; `PhoneOverlayStage` passes `sponsorLines: false`.
- **The airing writer is deep and reusable.** `recordAirings(tx, session, items, now)` (`server/sponsors/airings.ts`)
  takes `RelayAiring` items and applies rules 0-5: NUL refusal, 10 min clock skew, scene vs break sponsor resolution,
  first-row-stands on `(session_id, moment_id)`, end closes the open row. `closeOpenAirings` closes leftovers at the
  session's end with an estimated end. The compositor's heartbeat is its only caller.
- **Proof stills already exist for the compositor.** `sponsor_airing_frames (session_id, moment_id, org_id, path)`, a
  private bucket at `<orgId>/<sessionId>/<base64url(momentId)>.jpg`, at most 256 KiB, JPEG only, with no foreign key to
  the airing (the frame often lands first), orphans purged 24 h after the session ends, every removed object
  tombstoned and swept. The organiser's report (`report.ts`) left-joins it and hands out one-hour signed URLs; the
  sponsor's token report (`/r/sponsor/[token]`) shows the same frames.
- **The phone key** (`server/overlay/phone-overlay-key.ts`): HMAC of `overlay-phone:code:{id}` or `court:{id}`, valid
  while its code is active. `phoneKeyReadsFixture` answers yes or no. Today the page sends it as a URL query on its
  read (`overlayPollPath`, `?host=phone&key=…`).
- **Session window:** `fixture_stream_sessions.live_at` (state → live) and `ended_at`; states
  `requested … live, ending, completed, failed`.
- **The phone-authenticated upload model:** `POST /api/v1/capture/codes/{code}/records`, `Bearer tok`, behind
  `capturePhoneRoute` (rate bucket per code), `private, no-store`.
- **Phone:** `OverlayProcessor` latches the overlay's external texture (`OverlayLayer`, 1280 × 720, unit 1) once per
  camera frame on StreamPack's GL thread and draws it as one quad, with its own transform and never the camera's, into
  each encoder output when `targets()` names `ENCODER` (`OverlayPolicy`: phone source, ready, not removed after 60 s
  stale). `TitleSignal` parses four words, `MAX_LENGTH` 64. The page lives on a private `VirtualDisplay` (flags 0) in
  a not-focusable, not-touchable `Presentation`, with no bridge, dialogs or navigation. `BridgeCore` already posts
  natively under `pairing.token` (beats, `scoringLink`).

## 4. Approaches

**How the phone learns which card is on air, and when** (the join's hard half)

- **A. The page also says it through its title. Picked.** Two new title words, `card-on:<momentId>` and
  `card-off:<momentId>`, written by the same pure health module that writes `ready` and `alive`. The phone parses them
  as it parses the others, on the main thread, with no new channel, no bridge, and no network. It keeps no copy of the
  page's queue: the page says "on" and "off", and the phone reacts to each word, so there is still one state machine,
  the page's (AGENTS §2). Cost: a change to a pinned channel, made in the web first (§6.3).
- B. The server tells the phone after the page reports (a realtime nudge or a beat answer). Rejected: the nudge lands
  seconds late, a lower third holds 8 s, so the phone would often capture after the card left; it fails with no
  network, when the capture itself needs none; and it couples the beat contract to sponsors.
- C. The phone samples the score layer on a timer, or detects cards by pixels. Rejected: no card id to join on, many
  more pictures than "once per card", and a second guess at the page's state.
- D. A JavaScript bridge (`addJavascriptInterface`). Rejected: Stage A §6.2.9 allows no bridge beyond the title, and a
  bridge is attack surface for a page that loads from the network.
- E. The phone uploads untagged pictures and the server joins by time. Rejected: back-to-back carousel cards make the
  join ambiguous.

**How the GL capture reads back without stalling** (controller's call)

- **1. A small `ImageReader` output of the overlay alone. Picked.** A 320 × 180 `ImageReader` (RGBA_8888, two images)
  made into an EGL window surface on the processor's context. On a capture frame the GL thread makes it current,
  clears it to transparent, draws the latched `OverlayLayer` with its own transform, and swaps. The swap returns at
  once; the pixels arrive on the reader's own handler thread. No `glReadPixels` on the GL thread, no GLES 3 needed.
- 2. A pixel-pack buffer (PBO) with a fence. Rejected as the default: needs a GLES 3 context, and StreamPack's context
     version is not ours to choose; mapping still runs on the GL thread. Kept as the builder's fallback only if (1) fails
     a device check.
- 3. StreamPack's `takeSnapshot`. Rejected outright: it reads the composed camera frame, synchronously.

**Where the proof picture comes from**

- **The phone's score layer. Picked** (decision 2).
- A still taken on the server from the ingest, as the compositor posts one JPEG 1.5 s after an airing starts
  (`POST /api/internal/relay/sessions/[sid]/airings/[momentId]/frame`, at most `AIRING_FRAME_MAX_BYTES` = 262,144).
  Rejected: an ingest frame carries camera pixels, so people, which breaks the owner's privacy rule (decisions 2, 4).
  **What is reused:** the phone proof is far inside the same 262,144-byte cap (64 KiB) and lands in the same table,
  bucket, path and sweep (§6.2.3). The **route is not reused**: it takes the relay's job token, which a phone never
  holds, and carries no in-video facts; the phone posts to its own capture route under `tok` (§6.2.1).

## 5. The two signal paths and the join

```
page (host=phone) ── report start/end, Bearer phoneKey ──▶ web: airing row  (session_id, moment_id)
      │                                                                          ▲
      └── title card-on/off:<momentId> ─▶ phone: capture score layer ─ Bearer tok ┘ proof row (session_id, moment_id)
```

The join key is the one the compositor path already uses: **`(session_id, moment_id)`**. The page knows the moment id
but not the session; the server resolves it (§6.1). The phone knows the moment id from the title and the session from
the broadcast it holds (the descriptor's `sid`). Each half lands in its own row, in either order; the report joins
them at read time, as it joins compositor frames today. Neither path waits for the other.

## 6. Design

### 6.1 Web: the page's report (decision 1)

1. **The page emits.** `PhoneOverlayStage` turns on the same tracker the compositor uses (`sponsorQueueLines`, and the
   carousel's showing tracker) with a different sink. **Strategy pattern:** the tracker takes a `SponsorAiringSink`;
   `consoleSink` (compositor, unchanged) and `phoneSink` (new). The phone sink does two things per item: hands it to
   the report queue, and writes the title word (§6.3). The tracker, its rules (start on entering `hold`, end on
   leaving, `cutShort`) and its tests are shared, so both hosts count a showing the same way.
2. **The report queue** (`components/overlay/live/overlay-airing-report.ts`): a pure reducer plus a transport port.
   Items go out as they happen, batched to at most 16 per request, `fetch` with `keepalive`. A failure retries with
   backoff (2, 4, 8, 16, 30 s) while the page lives; that is a retry, not a timer read (Stage A decisions 8, 9). At
   most 64 items held; past that the oldest go, and the server's end-of-session close estimates what is missing.
3. **The route:** `POST /api/v1/public/fixtures/{id}/overlay/airings`, body `overlay-airing.v1` (§7.1), key in
   `Authorization: Bearer`, **never a query** (decision 3). Answers `private, no-store`. Rate bucket per key.
4. **Session resolution** (`server/sponsors/phone-airings.ts`, an adapter in front of `recordAirings`): the key must
   read the fixture, and the server must know _which_ scope matched (a `phoneKeyScopeFor` beside
   `phoneKeyReadsFixture`, same constant-time compare). The session is the fixture's one session that is **armed or
   going live (`provisioning`, `warming`), `live` or `ending`**, or ended within the skew window, **and was paired
   through that scope's code** (the controller's call, after the builder check). Pre-live states are accepted on
   purpose: a card shown during GOING LIVE must keep its start, or rule 5 would later refuse its end as `no_start`;
   the time before `live_at` is removed by the trim (item 6), not by refusing the start. Anything else is refused
   `no_session` and counted: a page with no phone broadcasting, a page left open after the match, a copied URL on
   another device while nobody streams.
5. **Writing:** the adapter turns each item into a `RelayAiring` and calls `recordAirings` inside a transaction holding
   the session row's lock, exactly as the heartbeat does. Rules 0-5 apply unchanged: one writer of airing semantics,
   two callers. **Adapter pattern;** `recordAirings` stays the deep module. Rows carry a new `writer` column
   (`compositor` default, `phone`) so a report can tell them apart.
6. **The trim** (decision 1, "server trims"; how and where is the controller's call). The page's times are stored as
   reported, and the server trims them in **one place**: the credited view of §6.5, which intersects the airing's
   window with the session's `[live_at, coalesce(ended_at, now())]`. A start during GOING LIVE is credited from
   `live_at`; a session that never went live (`live_at` null) credits 0; a card wholly outside the window credits 0 and
   counts as no showing. No row is moved or deleted, so a trim can never race a late end or a late proof, and the raw
   times stay for forensics. Reason for trimming at read rather than writing clipped times: `live_at` is not known
   when a pre-live start lands, so a write-time trim needs a second writer at go-live or at the session's end, and the
   proof's credit (§6.2) has to be combined with it anyway; one SQL definition does both.

### 6.2 Web: the proof (decision 2)

1. **The route:** `POST /api/v1/capture/codes/{code}/sponsor-proofs`, `Bearer tok`, through `capturePhoneRoute` like
   `records`. Body `capture-sponsor-proof.v1` (§7.2). Rate: 240 an hour per code, its own bucket.
2. **Checks, in order, before anything is stored:** the tok is current for the code (401); the `sid` is a session
   paired through that code (404 `no_session`, never another code's: 404, not 403, so nothing is learned); the session
   is not terminal past `PROOF_LATE_MS` = 30 min after `ended_at` (410 `too_late`); the moment id passes
   `isFrameMomentId` (400); the image decodes as base64 to at most 64 KiB (413), starts with the JPEG SOI (415), and its
   SOF says at most 640 × 360 (422). The tok and the image are never logged.
3. **Storage reuses the compositor's frame store.** Same bucket, same `airingFramePath`, same tombstones and sweep.
   `sponsor_airing_frames` gains `kind` (`compositor`, `phone`), `captured_at`, `in_video_at_capture`, `on_air_ms` and
   `in_video_ms` (null for compositor rows). **A conflict rule per kind.** Today's write replaces on conflict (the
   compositor's last frame stands), and that stays exactly as it is for `kind = 'compositor'`: its upsert gains
   `where sponsor_airing_frames.kind = 'compositor'`, so it can never overwrite a phone row. For `kind = 'phone'`
   **first proof stands, a new rule** (the controller's call): `on conflict do nothing`, and a second proof for the
   same `(session, moment)` is answered 200 `resent` and stored nowhere, so a re-send after a lost answer is harmless
   and a second phone cannot overwrite the first.
4. **The verdict is computed when read**, never stored, so a late proof needs no rewrite. Its one source is the
   credited view (§6.5); `lib/sponsor-airtime.ts` holds no second copy of the rule, and TypeScript reads the view's
   `verdict` and `credited_ms` columns. The rule, as the view states it:
   - `in_video_ms = 0` → **not in video**; credited = 0, image or not (decision 2: the span is removed, which fixes the
     over-count when the phone took a stale score out of the video after 60 s);
   - an image and `in_video_ms > 0` → **proven**; credited = min(trimmed span, `in_video_ms`);
   - anything else (no proof, or a proof whose capture failed) → **unproven**; credited = the trimmed span, or
     min(trimmed span, `in_video_ms`) when a proof without an image carries its times.
     Compositor rows keep today's meaning: proven by their frame, credited as today.
5. **Retention:** a proof lives exactly as long as its session row, like compositor frames (cascade, tombstone, daily
   sweep); a proof no airing claims goes 24 h after its session ends.
6. **Who sees it: the organiser and the sponsor** (owner's ruling, decision 5). The sponsor's token report,
   `/r/sponsor/[token]` (`sponsorReport`, `report.ts:326-331`), shows **each airing's proof whatever its kind**: its
   join stays kind-free, and a phone proof gets the same one-hour signed URL and the same lifetime as a compositor
   frame. Each showing carries its label: proven, unproven or not in video. **A not-in-video proof is shown labelled
   "not in video", never as proof of airtime**, and it adds nothing to the totals (§6.5). The organiser sees the same
   showings and images in an org-authenticated view; the hub has no showings list yet, so where it sits is left to the
   builder (§13).
7. **No backfill:** existing rows get `writer = 'compositor'` by default and nothing else (decision 3).

### 6.3 The title channel (contract change, web first)

`overlay-health.ts` gains two events, `cardOn(momentId)` and `cardOff(momentId)`, and two words:
`seazn-overlay:card-on:<momentId>` and `seazn-overlay:card-off:<momentId>`. The title is one value, so writes are queued
in the reducer and each is held for at least one animation frame before the next replaces it; the phone treats the
words as **events with state-like recovery**: a `card-on` closes any open card first, so a lost `card-off` costs
nothing, and a lost `card-on` costs that card its proof (it stays unproven, the page's report is unaffected). A card
word counts as hearing the page (it resets `SILENT_MS`), and alive keeps its count. `TitleSignal.MAX_LENGTH` rises
from 64 to 128 (moment ids are at most 80, `RelayAiring`); a moment id with anything outside `[A-Za-z0-9:._-]` is no
signal. Nothing else enters the title: no card name, no sponsor, no URL.

### 6.4 Phone: capture and upload (all native, AGENTS §2)

**Who owns it: native, and it is not a fourth exception.** The trigger (the page's title), the score layer (the GL
thread), the credential (`pairing.token`) and the session (`sid`) are all native's already. JavaScript never asks for a
proof, never sees one, and the snapshot carries nothing of it. It is native talking to the web on its own, like the
beat (P2), not a request with an answer across the bridge, so §2's "only three such calls" is untouched.

Modules (codebase-design vocabulary):

1. **`ProofPolicy`** (core, pure; a transition table like `OverlayPolicy`). Inputs: `CardOn(momentId)`,
   `CardOff(momentId)`, `Frame(nowMs, drawnIntoEncoder)`, `Picture(ticket, bytes?)`, `Tick(nowMs)`, `Sent`/`Refused`,
   the session phase. Outputs: "capture on the next frame", "post this proof", record lines. It holds at most one open
   card. It keeps `on_air_ms` (monotonic, card-on to card-off) and `in_video_ms` (the sum of camera-frame intervals in
   which the quad was drawn into at least one encoder output that was streaming). A card with no `card-off` closes at
   60 s. Its interface is small and its body deep: everything about timing lives here and is tested without a device.
2. **`ScoreLayerReader`** (a port in core; `OverlayProofReader` the Android adapter; a fake in core tests). One method:
   `read(ticket)`; one callback: `picture(ticket, ScoreLayerPicture?)`. **Ports and adapters:** core never names GL.
3. **`OverlayProofReader`** (android, `overlay/`): owns the 320 × 180 `ImageReader` and its EGL surface. On the GL
   thread, after `latchedOverlay()` and only on a frame the policy asked for: make the proof surface current, clear to
   (0,0,0,0), `layer.draw()`, swap, restore the encoder's surface. On the reader's thread: copy the RGBA plane,
   composite over a flat grey ground (JPEG has no alpha), encode JPEG quality 80, no EXIF (`Bitmap.compress` writes
   none). Measured target: under 1 ms on the GL thread per capture, 0 on every other frame; the policy's frame facts are
   one boolean add per frame.
4. **Upload:** `HttpRequests.sponsorProof` and `Bodies.sponsorProof` (one parser for the answer, Kotlin, as for every
   server answer, AGENTS §4). A bounded **in-memory** queue of 16 proofs (about 1 MiB), one in flight, never on disk
   (a file is something a backup could read; a lost proof only means unproven). Sent while live and not degraded, or
   after the broadcast while paired; held while degraded so a 64 KiB post never competes with a struggling uplink.
   Retries on `OverlayPolicy.BACKOFF_MS`; dropped with a record line on 4xx other than 429, at unpair, or 30 min after
   the broadcast's end.
5. **Front camera:** nothing to do. The quad uses the overlay's own transform, never the camera matrix, so the score is
   never mirrored in the encoder, and the proof draws the same texture the same way (device check 1).
6. **Heat:** one small draw and one JPEG per card on air. No animation cut, no frame skipped, ladder unchanged (AGENTS
   §8; Stage A decision 7). A capture not finished within 500 ms is dropped (unproven), never retried on the GL thread.
7. **Record lines** (through the record contract): `sponsor-proof {result: captured|sent|resent|refused|dropped|
no-picture, status?}`. No URL, tok or image.

### 6.5 Web: one credited figure for every reader (the controller's calls, after the builder check)

**One source: an SQL view, `sponsor_airings_credited`.** Picked over stored credited columns. A credited figure
depends on three rows that land in any order: the airing (start, end, the session-end close), the session's window
(`live_at` lands after a pre-live start) and the phone's proof (often first, sometimes 30 min late). Stored columns
would need every one of those writers to recompute them, and a missed writer is a silent over-count. A view has no
write order to get wrong, and a late proof changes the totals on the next read with no rewrite. The view is
`security_invoker`, so the org's RLS on its base tables still applies; it left-joins on primary keys, so its cost is
one join per airing row. TypeScript reads the view; there is no TypeScript copy of the rule.

Per airing it gives `credited_ms`, `verdict` (`compositor`, `proven`, `unproven`, `not_in_video`) and
`counts_as_shown` (`credited_ms > 0`):

- compositor rows (`writer = 'compositor'`): today's figure, `greatest(ended_at - started_at, 0)`, untrimmed, counted
  as today, so no compositor total moves;
- phone rows: the trim of §6.1.6, then the verdict of §6.2.4. A not-in-video showing is 0 time and **0 shows**; a
  showing trimmed to nothing is 0 and 0 too.

**Every aggregate that moves onto the view** (all others are untouched):

| Reader                                                          | Today                                                                        | With the view                                                                                                        |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `sponsorOverview` (`report.ts:103-112`), the hub's Overview tab | `count(*)` and `sum(ended_at - started_at)` as "Times shown" and "On screen" | `count(*) filter (where counts_as_shown)` and `sum(credited_ms)`                                                     |
| `sponsorReport` totals (`report.ts:315-318`), the token report  | the same two sums for one sponsor                                            | the same change                                                                                                      |
| `sponsorReport` showings (`report.ts:326-331`)                  | every row, its raw `on_ms`, any frame                                        | every row with `credited_ms` and the verdict; frames of any kind; not-in-video rows labelled, never counted (§6.2.6) |
| `assignmentsFor` `aired` (`assign.ts:118`)                      | `exists` any airing for the moment                                           | `exists` a credited row with `counts_as_shown`                                                                       |
| `deleteUndoneUnaired` (`assign.ts:186`)                         | keeps an undone assignment with any airing                                   | keeps it only with a credited row with `counts_as_shown`                                                             |

**Rotation** (builder check, item 2). An undone assignment is kept only when it "aired". A phone row counts as aired
only when its credited time is greater than 0: a row trimmed away, or proven not in video, does not keep the
assignment, so a card that viewers never saw gives its rotation place back. A phone row whose proof has not arrived
reads unproven with its trimmed span, so it keeps the assignment while the match is live; if a late proof then says not
in video, the next rotation pass deletes the assignment as it would any unaired one.

**Two comments that state the old rule are in scope**, and change with the code:

- `assign.ts:250` (`SponsorWrites`): "airtime is `sponsor_airings`, written only from the compositor's heartbeat … so
  the phone advancing the rotation records none" becomes: airtime is written by the compositor's heartbeat and by the
  phone page's airing report (`phone-airings.ts`); the overlay read path itself still writes none, and "aired" means a
  credited showing (`sponsor_airings_credited`).
- `overlay-access.ts:12`: "None of them records airtime … so the phone's page records no airing (owner decision 5)"
  becomes: no door records airtime; the phone's page reports airings on a separate route with the same key, and that
  route, not the read doors, writes them. Stage A decision 5 is cited as superseded by this design's decision 1.

Both files keep their behaviour for the read doors; only the statements and the `aired` reads change.

### 6.6 Constraints from the overlay team's plan (cricket and foundation, `e1f1df3a2b`)

Facts about their plan, not owner rulings:

- **Key on the shown id.** Every airing, title word and proof is keyed on the momentId the page shows
  (`lib/sponsor-moment-id.ts`, e.g. `43:sponsor.over_end`), never on a seq the phone or server derives. Under their R56
  a scorer's correction keeps the root event's seq (`rootSeq`), so a momentId can stay on air across a correction. A
  `card-on`/`card-off` pair with one momentId is one airing and one `sponsor_airings` row, never two (rule 4 and
  `ProofPolicy` both treat a repeated `card-on` for the open id as the same card).
- **A fallback is not a hide.** A card that stays up through a read fallback (`nextFaces`) is visible, so it emits no
  `card-off` and no report `end`. Only a real pull or an expiry ends it, and a pull ends the airing `cutShort`.
- **Title channel.** They never edit `overlay-health.ts`; the two card words and the 128 cap are this design's to add.
  Their T2 host tests must pin the new cap once it merges.
- **`live/` overlap.** Their T2 edits `use-overlay-live.ts`, `overlay-live-transport.ts` and `overlay-token-keeper.ts`;
  this design touches `use-overlay-live.ts` (the phone sink's wiring). Ordering note: whichever lands first, the other
  rebases.

## 7. Contracts

### 7.1 `overlay-airing.v1` (web only; the page and the server, not vendored into capture)

`POST /api/v1/public/fixtures/{id}/overlay/airings`, `Authorization: Bearer <phone key>`, JSON
`{ "items": RelayAiring[1..16] }`, each item exactly `RelayAiring`'s shape (strict). Answer 200
`{ written, refused, why[] }` (the `AiringsRecorded` shape). Refusals in the capture envelope `{code, message}`:
401 `unauthorized`, 404 `no_session`, 413 `too_large` (body over 16 KiB), 422 `invalid`, 429 `rate_limited`.

### 7.2 `capture-sponsor-proof.v1` (web first, vendored into capture by `pnpm contracts:vendor`, pinned)

`POST /api/v1/capture/codes/{code}/sponsor-proofs`, `Authorization: Bearer <tok>`, JSON, strict:

| Field              | Type                                               | Meaning                                                  |
| ------------------ | -------------------------------------------------- | -------------------------------------------------------- |
| `sid`              | uuid                                               | The broadcast the phone held                             |
| `momentId`         | string ≤ 80, `isFrameMomentId`                     | The card's moment, from the title word                   |
| `capturedAt`       | ISO datetime                                       | Phone wall clock at the captured frame; 10 min skew rule |
| `inVideoAtCapture` | boolean                                            | That frame's quad went into a streaming encoder output   |
| `onAirMs`          | int ≥ 0, ≤ 60 000                                  | card-on to card-off, monotonic                           |
| `inVideoMs`        | int ≥ 0, ≤ `onAirMs`                               | of which the quad was in the encoder                     |
| `image`            | base64 JPEG ≤ 64 KiB decoded, ≤ 640 × 360, or null | The score layer; null when the capture failed            |

Answer 201 `{ "result": "stored" }`, 200 `{ "result": "resent" }`; refusals 400 `invalid_moment`, 401, 404
`no_session`, 410 `too_late`, 413, 415, 422 `invalid`, 429 (with `Retry-After`). A proof with `image: null` still
carries the times, so "not in video" is never lost to a failed capture.

### 7.3 Title words (the page's health contract, web `overlay-health.ts` and capture `TitleSignal`)

Adds `seazn-overlay:card-on:<id>` and `seazn-overlay:card-off:<id>`; `MAX_LENGTH` 128. Both repos' tests list every word
by hand.

## 8. Failure modes

| Case                                 | What happens                                                                                                                                                                                         |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No proof ever arrives                | The airing stands, **unproven**, credited the trimmed span (decision 2)                                                                                                                              |
| A late proof                         | Accepted until 30 min after the session's end; the verdict is computed at read, so the report changes on its next visit                                                                              |
| A duplicate proof                    | 200 `resent`, the first stands. A duplicate page item: `recordAirings` rule 4 (re-send neither written nor refused)                                                                                  |
| A rejected upload                    | 4xx except 429: dropped with a record line, airing unproven. 429/5xx: retried with backoff                                                                                                           |
| Phone with no network                | Captures still happen (they need none); held in memory up to 16, sent when the network returns, lost at process death (unproven)                                                                     |
| A page reporting with no phone       | No armed, going-live, live or ending session paired through its key's code: `no_session`, nothing written. A copied URL during a live match can write a span but never a proof, so it reads unproven |
| A card shown during GOING LIVE       | Start and end both written (pre-live states accepted); credited from `live_at`; a session that never goes live credits 0 time and 0 shows                                                            |
| A showing credited 0                 | Not counted in "Times shown" or "On screen", and does not keep an undone assignment in the rotation (§6.5)                                                                                           |
| The page reloads mid-card            | Its tracker starts again: a second `start` for the moment is a re-send; the phone's `card-on` for an already open id is ignored                                                                      |
| The page dies mid-card               | The phone closes the card at 60 s; the server's `closeOpenAirings` estimates the end at the session's close, as today                                                                                |
| Score removed after 60 s stale       | `inVideoMs` stops growing; a card wholly inside the removal is **not in video**, credited 0                                                                                                          |
| Capture fails (reader error, 500 ms) | Proof sent with `image: null` and its times: **unproven** (or not in video when `inVideoMs = 0`); its times still bound the credit                                                                   |
| Process death or unpair mid-card     | No proof; unproven                                                                                                                                                                                   |
| The compositor path                  | Unchanged, its own writer through the heartbeat; `writer = 'compositor'`. A session is composed or passthrough, never both, and `(session, moment)` is unique if that ever changes                   |

## 9. Privacy

**What the picture is.** The proof is a 320 × 180 copy of one texture: the overlay layer the score page draws into, on
the private virtual display, the same texture the encoder blends over the camera. It is the web's score page and
nothing else. It holds what that page shows the public on the stream already: team and player names as the organiser
entered them, the score, and the sponsor's card. It holds **no camera pixel**, so no face, no bystander, no child, no
place. No EXIF, no location, no device id; the request carries the session id and moment id only.

**What it can never contain** (decision 4): the phone's screen; the status bar or notifications; other apps, the
keyboard, or system dialogs; this app's own UI (the viewfinder, the controls, the scoring panel, a toast).

**Why, structurally, not by convention:**

1. **The source is not a screen.** The page's window lives on a `VirtualDisplay` created with flags 0: not public, no
   presentation flag, no system decorations. Android puts no status bar, notification shade, IME, toast or other app's
   window on a private display; only this app's `Presentation` window is on it. That window is not focusable and not
   touchable, so no keyboard is ever raised for it.
2. **The page can draw only itself.** Stage A's host rules hold: https on the build's Seazn host only, no navigation
   away, no dialogs (every `WebChromeClient` dialog refused), no second window, no JavaScript bridge.
3. **The guarantee is the type** (corrected after the builder check). The app does read composed camera frames
   elsewhere, on purpose: `OverlayProcessor` implements `takeSnapshot` (`OverlayProcessor.kt:309`, `:396`),
   `OverlayRenderer.kt:509` calls `glReadPixels`, and Take photo uses it (`GalleryPhoto.kt:26`). So the guard is not
   "no snapshot anywhere". It is that a proof can be built only from the overlay texture: `ScoreLayerPicture` has a
   private constructor; its only factory is inside `OverlayProofReader`, whose only input is an `OverlayLayer`. The
   reader never holds the camera's `SurfaceTexture`, a `SurfaceOutput`, the viewfinder slot or the renderer. Its
   surface is its own `ImageReader`, never in `surfaceOutputs`, so StreamPack's render loop cannot draw the camera
   into it. Its draw clears to transparent and runs the quad program, whose only sampler is the overlay's external
   texture on unit 1. The upload's only body type is `ScoreLayerPicture`, so a photo's `Bitmap` cannot be sent there.
4. **A build-failing source test, scoped to the proof's own files.** It reads the proof reader's files and the proof
   type and fails if they name `takeSnapshot`, `snapshot(`, `glReadPixels`, `PixelCopy`, `MediaProjection`,
   `SurfaceOutput`, the camera's `SurfaceTexture` or the renderer, or if `ScoreLayerPicture`'s constructor is anything
   but private. It also fails if the manifest gains `FOREGROUND_SERVICE_MEDIA_PROJECTION`: the app has no screen
   capture API, and nothing in this design adds one. It does not police Take photo, which is not a proof.
5. **Nowhere to leak afterwards.** Memory only, never disk; never in a record line, log, snapshot or the JS layer; read
   back only by the organiser and, through the report link the organiser creates and can revoke, the sponsor, each
   through a one-hour signed URL (decision 5).

### 9.1 Privacy notice: draft entry (copy for the owner to approve, not approved)

The privacy page (`apps/web/src/app/legal/privacy/page.tsx`, pinned by `privacy-sponsors.test.tsx`) describes
proof-of-play stills as a still "of the stream" that "can show players". That stays true for the compositor and is
wrong for the phone. **Draft** for a second list item. The owner approves it at plan review (decision 6), and the plan
carries that approval as a step before anything ships; the test is extended to pin it and read its durations from
their declarations as the existing entry does:

> **Sponsor proof pictures from the Seazn Club phone app:** when a match is streamed from the Seazn Club Android app
> and a sponsor's card appears on air, the app makes one small picture of the score graphics alone: the scoreboard and
> the sponsor's card, as drawn by our own score page. It contains no camera picture, so it shows no people and no
> place, and it never contains the phone's screen, its notifications, other apps or the app's own controls. It is kept
> in private storage with the record of that showing and is shown to the organisation that streamed the match, and to
> that sponsor through a private report link that the organisation creates and can revoke; each view uses a web
> address that expires within an hour. It is deleted when the organisation's account is deleted, and a picture whose
> showing was never recorded is deleted within two days after the stream ends.

## 10. Testing

**Domain (no device, every push).** Web: the credited view against a real database, over a table from §6.1-6.2 and
§6.5 written by hand (pre-live start trimmed to `live_at`, never live → 0, wholly outside → 0 time and 0 shows, not in
video → 0 and 0, proven capped at `in_video_ms`, unproven, compositor rows unchanged); every aggregate in §6.5's table
before and after on compositor-only data (the same numbers); `aired` and `deleteUndoneUnaired` with a phone row of
credit 0 (assignment deleted) and of credit > 0 (kept); the token report showing a phone proof with a signed URL, and a not-in-video one labelled and uncounted; the
phone-airings adapter (session resolution: `provisioning`, `warming`, `live`, `ending`, ended inside and outside the
window, no session, another code's session; a start during GOING LIVE then its end both written); the compositor
frame upsert still replacing and the phone insert never replacing; the proof route's refusals in §6.2.2's order; the strategy sink (the compositor's
lines byte-identical before and after); `overlay-health` card words, queueing and the length bound. Capture core:
`ProofPolicy` transitions (on, off, on-without-off, off-without-on, 60 s close, frame accounting, the degraded hold,
drop rules); `TitleSignal` new words, length 128, bad characters; `Bodies.sponsorProof` against the vendored fixtures;
a fake `ScoreLayerReader` that answers, answers null, and never answers. The JS fake engine is unchanged, because
nothing crosses the bridge, and a test says so (the snapshot has no proof field).

**Mutation.** Each guard once: the scope check in session resolution, the pre-live states accepted, first-proof-stands
and the compositor-only replace, `inVideoMs = 0` → credited 0 and shown 0, the trim's both bounds, `aired` needing
credit > 0, the not-in-video label on the token report, the 30 min late bound, the title character set, each name in the proof
files' source test and the private constructor.

**The four questions (AGENTS §10).** (1) A second call: two `card-on`s, two proofs, a page reload re-sending its
items, two phones on one court code, a scorer's correction under a card on air (one row, §6.6), a read fallback
under a card (no `card-off`). (2) An empty input: no `sid` held, a null image, a title word with an empty id,
no live session. (3) After an interruption: background before air, reconnect during a card, process death with a
queued proof, session ended with proofs in flight. (4) Another mode or orientation: a court code's next match (a new
`sid`, the old card closed), either landscape side, the front camera; a proof is language-free.

**Device checks** (the owner's hands where marked; Android, at least two models):

1. A card's proof matches what YouTube showed: same card, same way round, with the back and the **front** camera.
2. **A notification arriving** during the card (owner sends a message to the phone): absent from the proof.
3. **The keyboard up** in another app over the stream (owner's hands): absent from the proof.
4. **The app's own toast** (Take photo's confirmation) during the card: absent from the proof; and the viewfinder,
   controls and the Remote scoring panel open at capture time: absent.
5. A 60 s stale removal with a card on air: the report reads not in video, credited 0.
6. Airplane mode for two cards, then back: both proofs arrive and read proven.
7. Title coalescing: a carousel of back-to-back cards for 10 minutes; every showing has its proof.
8. GL thread cost and heat: encoder at 29 fps or more through a full match with the busiest sponsor setting, capture
   time per card recorded; no animation changed.

## 11. Out of scope

iOS; any change to the compositor path or its writer; the sponsor report UI beyond the proven / unproven / not-in-video
label, the credited time and the image; a proof for the scoreboard itself (only sponsor cards); backfill of earlier
sessions.

**Follow-ups, after airtime:** moving the phone key out of the URL query (decision 7). Stage A's read sends it as
`?key=` (`overlayPollPath`) and `overlayUrl` carries it; this design's new route already takes it in a header.

## 12. Owner questions

None open: answered by decisions 5 and 7; the privacy copy is approved at plan review (decision 6).

## 13. Left to the builder

Rate numbers; the batch and queue sizes; where the organiser's showings view sits (§6.2.6); the JPEG quality and the flat ground's
grey; the record kinds' names; how the title queue holds a word (one frame or a fixed few ms); the proof reader's
`ImageReader` format if a phone refuses RGBA_8888 (then PBO, §4); what `isStreaming()` reads during a reconnect, which
decides whether reconnect time counts against `inVideoMs` (device-checked, item 6).

## 14. Rules to amend with this design

- Capture AGENTS §7: the phone may read back **only the score layer** for a sponsor proof, in native, never a camera
  pixel; the proof is a credential-free image but goes only to its route.
- Capture AGENTS §2: native owns the sponsor proof upload, as it owns the beat; it is not a bridge call.
- Stage A spec: decision 5 and §6.1 item 3-4 (the organiser is told no proof is recorded) are superseded; §7's host mode
  gains "reports sponsor airings at `host=phone`".
- Web: `sponsor_airings.writer`; `sponsor_airing_frames.kind` and the proof columns; the `sponsor_airings_credited`
  view, in one migration. The comments at `assign.ts:250` and `overlay-access.ts:12` (§6.5). The privacy page, once
  the owner approves §9.1's copy.
