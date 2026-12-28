# Seazn Capture — Agent Rules

The phone is a camera with a network stack. Everything else in the streaming
programme already has a home. Read this before writing code.

Shared vocabulary: findings are cited by register ID (P1–P5, C1–C2, D1–D5,
T1–T5, M1–M4, U1) from the streaming programme's relay signal path register.
Cite, don't re-derive.

---

## 0. How to work

Five principles. Each one has teeth in this repo, not just in the abstract.

**Methodical.** Systematic across the stack. Prove it rather than assume it —
the register's own rule is that a comment in code is a HYPOTHESIS, not
evidence, and that applies to acceptance criteria and to your own reasoning.
When a rule is supposed to fire, write the violation and watch it fire. When a
vendor behaviour is load-bearing, test it (U1, N11) rather than inferring it
from documentation.

**Quality-driven.** High standards for maintainability and documentation. A
decision that exists only in a commit message is lost. Findings go in
`_FINDINGS.md` (N27 onward, `_FINDINGS.device.md`) with an ID, decisions go in
`docs/specs/`, working rules go here. Record the reasoning, not just the outcome — a rejected option with its
reasoning intact (N12) is worth more than a silent choice.

**Modular thinker.** Reusable, composable, independently testable. Every unit
should answer three questions without reading its internals: what does it do,
how do you use it, what does it depend on. That is why the engine sits behind a
port with a fake implementation, and why `domain/` is pure. When a file grows
large it is usually doing too much.

**Automation advocate.** If you do it twice, automate it. This is why the
layering is an eslint rule and not a convention, why the contract has a drift
check rather than a review checklist, and why CI runs domain tests on every
push. A rule a human has to remember is a rule that will be broken at 3-1 in
the 40th over.

**Full-stack minded.** Understand the whole path. This app is one contributor
to a pipeline that ends at YouTube, and a change here reaches places it does
not obviously touch — an encode profile can starve a compositor two hops away
(N1), a credential shape decides whether a fallback is possible at a wet ground
(C1). Read the register before deciding something local.

---

## 1. Scope lock

The app is **three modes**: Live Stream, Remote Scoring and Match Day. Only
one runs at a time, and each is unlocked by its own QR code.
There is no login anywhere. See
[the decision record](docs/specs/2026-09-29-multi-mode-app-decisions.md).

Home is the only screen outside a mode but one: three tiles, a Continue card
when a mode can be resumed, and a gear in its top-right corner. The one other
is the app's Settings, which that gear opens (owner, 2026-11-02: "we should
have common setting in a top gear?", then "yes do it now"); a screen reader
names the gear "Settings", and it always shows, cards or not. Settings has two
sections of short rows, a label and a value, with no explanatory sentences
(owner, same day: "make sure that it is clean display instead of printing
text"): General (the language, the battery row and the record row) and Live
Stream (its four phone settings; match sound and constant bitrate joined on 2026-11-24, with the same hints under Match sound and Constant bitrate as Live Stream's Settings; owner, 2026-11-25). This supersedes the gear on the Live Stream
tile that opened Stream Settings (R2 of the D3 findings design, owner,
2026-10-11, made a gear on 2026-10-12) and the rule that hid it while a card
stood above the tiles (the D3 fixes plan's ruling P6). The language picker
left Home with it. Scanning is the phone's
own code scanner, not a screen of ours.

**Live Stream** keeps the four-screen shape of its own: **Scan** → **Paired** →
**Live** (HUD) → **Settings**, with Diagnostics as a card inside Settings
(2026-10-06 design follow-up §6). A stream code pairs the phone
once and serves every Go live of the match (A1, A5). S1 designs those screens.
(Scan is now Home's Live Stream tile plus the system scanner, not a screen,
and S1 redraws this list.)

Live Stream also pairs to a **court code** (court stream design,
`docs/specs/2026-11-14-court-stream-design.md`, O1–O17): one scan per court per
day, and each streamed match on the court is its own broadcast, one video per
match. Stop ends the match, not the pairing, and the phone waits for the
court's next streamed match. Exit (⋯ on the waiting screen, which asks first)
is the way off a court from the screen, and, while it is connected and waiting,
the notification's Leave is the other (O17; owner, 2026-12-01). A pairing is a court's exactly when native's
`PairingState.isCourt` holds (the snapshot's `pairing.court`); nothing else
decides it.

No accounts, no login, no fixture browsing, no chat, no replays, no gallery,
no in-app payments, and no upload but two. The first is the session record,
sent to Seazn on the operator's tap (R3 of the D3 findings design; owner,
2026-10-11), not by itself (an automatic upload is out of scope). It posts to
the web's record contract (vendored at web `f0feab16c`), behind
`FEATURES.recordSend`, which is on: asked whether to turn Send record on with
the endpoint on staging, the owner chose "On now (Recommended)" in the session
on 2026-10-12. The second is the sponsor proof: while a phone-scored stream
shows a sponsor card, native sends, by itself and once per card, a picture of
the score and sponsor layer alone with the card's times, never a camera pixel
(sponsor airtime design, 2026-11-30). Push alerts would go only to phones
holding a Match Day code (ruling 11 named Dashboard codes; the third mode was
renamed, S4 design §2) and are deferred: none is built.

**Remote Scoring** is a working mode (S2; design
`docs/specs/2026-11-01-s2-remote-scoring-design.md`, plan S2-1). Its taps,
written to the match's ledger on the web, are its purpose, not an "upload" in
the sense above. A scoring code is a match's `/score/{token}` link; there is
no claim on first scan (S2 ruling 3, superseding decision-record ruling 9 for
S2), so several scorers may write and the ledger's `expected_seq` keeps them
honest. Each sport has its own pad screen over a shared kit, never one pad
with sport conditions (S2 ruling 38; owner, 2026-11-02).

The phone scores badminton (S2-1), table tennis (S2-2), chess (S2-3,
`docs/specs/2026-11-04-s2-3-chess-design.md`, rulings 57–62), cricket (S2-4,
`docs/specs/2026-11-07-s2-4-cricket-design.md`, rulings 64–85) football (S2-5,
`docs/specs/2026-11-07-s2-5-football-design.md`, rulings 100–169), volleyball (S2-6,
`docs/specs/2026-11-11-s2-6-volleyball-design.md`, rulings 170–189), tennis (S2-7,
`docs/specs/2026-11-12-s2-7-tennis-design.md`, rulings 215–237, and 238–242 in `docs/specs/2026-11-13-s2-7-results.md`), field hockey and ice hockey
(S2-8, `docs/specs/2026-12-22-s2-8-hockey-design.md`, rulings 280–294), carrom
(S2-9, `docs/specs/2026-12-23-s2-9-carrom-design.md`, rulings 295–315), and generic
(S2-10, `docs/specs/2026-12-23-s2-10-generic-design.md`, rulings 316–346). Chess records one
game's result only (57, 58), and for a drawn knockout game also its tie-break
(ruling 63, `docs/specs/2026-11-05-s2-3b-chess-tiebreak-design.md`). Its key is the engine's shared `boardgame`, and
every `boardgame` match is treated as chess (61). Forfeit, walkover, abandon
and lots are the organiser's: the phone never sends `core.forfeit`,
`core.settle`, `core.abandon` or a forfeit method.
Cricket records every ball, wicket and over with the players the organiser entered,
or an over's totals when none are (ruling 66); its toss, order, openers and bowler
picks are the phone's own until a ball carries them, and Undo takes back this
phone's own balls one at a time (81). It never sends a forfeit, an abandon or a settle.
Football runs the match clock, shared with every screen on the ledger's own clock events
(ruling 107), and records goals, cards and substitutions with the players on the team sheet, or the
team alone when the fixture has none, for every variant, extra time and the shootout, and the
extra-time substitution allowance (157). It never sends a forfeit, a settle or an abandon.
Volleyball, indoor and beach, records the match rally by rally with the serve, asks Who serves first? once at the
deciding set's 0-0 (180), counts timeouts and subs per set and never refuses one past FIVB's number (175), and records
the FIVB sanction ladder (174, 185, 189). It has no libero yet (S2-6b), and never sends a forfeit, a settle, an abandon
or a lineup replacement.
Tennis records points with the umpire's call (15, 30, 40, Deuce, AD, and the Deciding point at 40–40 in no-ad), games, sets,
tie-breaks and a match tie-break, the set score (hidden once the match has a point, 241), code violations, the game award and
breaks. It asks Who serves first? at Start and sends the toss before the start (233), and shows Ace, Double fault, Winner and
Error chips after a tap only behind a per-match Point details switch, off by default (234). It never sends a forfeit, a settle
or an abandon: a retirement or default is the organiser's, and the pad names it (225, 237).
Field hockey and ice hockey share one pad drawn from each sport's facts, and one match clock with every screen: up in field
hockey, down in ice hockey (287). Both record goals, shots, suspensions that count down by themselves (283) and end early
from More, period ends, overtime and the shoot-out, with the players on the team sheet, or the team alone. Field hockey adds
a goal's kind, always, penalty corners, strokes and the green, yellow and red cards; ice hockey adds up to two assists, a
kind only when it is chosen, penalty shots, its seven penalty classes and who serves one (282, 289, 292). Line and goalkeeper changes are not recorded, so after a
goalkeeper change the engine still credits saves and goals against to the one who started (285). They never send a forfeit,
a settle, an abandon or a lineup event.
Carrom, singles and doubles, records a board in three taps with no Confirm: the square of the side that won it, the coins its
opponent has left, and who covered the queen, the winner, the opponent or nobody (296). Each queen row says what the board will
score, read from the engine by folding the would-be board, never worked out here (301, 314). It asks Who breaks first? before
the start, unless a toss already stands, and sends the toss before the start (302); the Break mark is the engine's side, on an
extra board too (313). More holds the umpire's adjustment of the open game, points added or deducted with a reason (298). A step
still open when another scorer's event or Undo lands closes and records nothing (306). No person is recorded on a board, a
queen or an adjustment (299), and it never sends a forfeit, a settle or an abandon (302).
Generic is the engine's sport for a game it has no rules for, and the match's config picks one of its two pads. A scored
match adds 1, 2, 3 or 5 points to a side with one tap (316). Its More takes one point off a side, or records a typed final
score (331, 332). End match is held for 3 s and states no score: the engine settles from its own tally (317, 328). It is off
at 0–0, and at a level score when no draw is allowed (327, 329). If the tally moved after the hold began, the result is not
sent and the pad says so, unless the server already has it (346). A match that is only won or lost asks Who won?, confirms
the answer and sends no score (319, 333). The phone cannot know a knockout, so when the server refuses a level result there
the tap is dropped and the pad says "This match needs a winner" (330). No person is recorded on a point (320), and it never
sends a forfeit, a settle, an abandon or a Time (337).

**Match Day** is the third mode (S4; design
`docs/specs/2026-11-07-s4-match-day-design.md`, plan MD-2). It replaces the
tournament Dashboard of the decision record, keeping its approvals and
deferring its push alerts (brainstormed with the owner, 2026-11-03 to
2026-11-07). One code per person per day, minted on the web, lists every match
of the day on the courts it covers, by court (owner, 2026-11-07: layout B);
a tap on a match asks the server for that match's own scoring link and opens
Remote Scoring on it exactly as a scan of its printed code would, and Back
returns to the list (S4 design §6). It adds no pad, queue or sync of its own. On a code
with "can approve draws" the list reviews a Swiss round's next pairings or a
knockout draw read-only and approves it with a 3 s hold; the phone never
computes or edits a pairing or a draw (decision record ruling 14). The code is
kept until the operator taps Exit (⋯ on the list, which asks first), the day
ends or the organiser withdraws it. **Exit never discards a tap**: each match
opened from the day keeps its own link and queue, which go on sending, and the
link goes once its queue is empty and nothing else holds the match; until then
Home shows "Sending 3 taps · Court 2" (S4 design §4; owner, 2026-11-07: "yes
and apply our rec"). A scoring link outlives its day code (S4 design §3). Its
code's token is a credential, kept in the secure store and never in a record
line, a log line, an error or a URL query. Match Day never finalizes a match,
edits, or streams. It may call a match to a free court, and only with a code
minted with the organiser's "Call matches to courts" tick (`can_call`; S4 design
§7a; owner, 2026-11-13): the phone shows no call control without it, the call is
held for 3 s, and Undo takes back only a call this phone made.

**Open in app** (spec `docs/specs/2026-11-25-open-in-app-design.md`): a tapped
`https://<host>/app/{stream|score|day}#…` link is a scan by another route. The
unwrapper (`domain/mode/openLink.ts`) turns it into the text a scan would have
read, `useIncomingLink` (over the `IncomingLinkPort`, never `expo-linking`
directly) records `link-opened {mode, state}` and either ignores it while a
broadcast is held or moves Home and parks it, and Home handles it exactly as a
scanner result. It never pairs, goes live or scores by itself, its token is
never in a record line, and `app/+native-intent.tsx` (R22) never lets a link
pick a screen.

**Where the process has no capture engine** (an iPhone today) the app offers
Remote Scoring and Match Day, and Live Stream is coming: its tile is not
pressable and reads "Coming soon" (owner, 2026-12-24: "Design iPhone App for
Scoring and MatchDay alone, say LiveStreaming but coming soon, also relvant
setting hide it for now"; spec
`docs/specs/2026-12-24-iphone-scoring-matchday-design.md`). A stream or court
code, scanned or opened by link, is named and told "coming soon", except that an
expired code and one that needs a newer app keep their own lines; none is ever
paired or saved. The app's Settings is General only: Language, Share record and
Licences (the controller's, 2026-12-24). The iPhone app is otherwise the Android
app (owner, 2026-12-24: "Want to have similar exp from Andriod").

Adding a fourth mode, or a screen outside a mode, is a product decision, not
an implementation detail. Raise it; don't build it.

Hardware contributors (HDMI encoders, camcorders, PTZ cameras) publish to the
same Cloudflare live input without this app. They are served by the session
page in the main repo, not here. Do not grow the app to accommodate them.

## 2. The native/JS line (P2)

**Native owns the session. JS renders and sends intents.**

- Native owns: capture, encode, connect, publish, reconnect, SRT→RTMPS
  fallback, encoded orientation (P4), capture timestamps, pairing, heartbeats,
  the server's answers, and the start readiness gate (A5, A11). The
  activity's screen lock is the JS orientation gate (§6).
- JS receives a ~1 Hz state snapshot. That is the entire upward contract.
- Commands are **intents, not RPC**: `pair`, `start`, `stop`, `unpair`,
  `reset`, `setAutomatic`, `setLanguage` and `switchCamera` return void and
  are reconciled against native state. A promise that must resolve
  mid-reconnect is a deadlock waiting for a bad cell.
  Three recorded exceptions. The first (design follow-up §8; owner, 2026-10-08):
  `takePhoto` is a request with an answer, one call that resolves `saved` or
  `failed` within native's 2 s bound when the call honours cancellation; the
  app gives up at 4 s. It carries no session state, runs on a scope of its
  own with no path to the session's failure path, and is never read by the
  machine, the snapshot or the heartbeat. The second is `scoringLink` (design
  follow-up §10): one call that resolves the Remote scoring link, or one of
  seven refusal words, to the caller that asked, within native's 16 s backstop
  (`BridgeCore.ANSWER_BACKSTOP_MS`); the app gives up at 12 s, and a late
  answer is dropped. It carries no session state and is never read by the
  machine, the snapshot or the heartbeat. Neither call runs on the machine's
  failure path: `takePhoto` has a scope of its own, and `scoringLink` runs
  every stage in `ScoringTap.apart`, so what its transport, its reading or its
  caller throws answers `unavailable` and never reaches the failure path.
  `scoringLink` answers a scoring credential: its URL is never in a snapshot,
  the record, a beat or a store, it goes to the one caller that asked, and its
  secret is masked in both records before the caller has it. On a court code
  the answer may carry the match's label (the court's match in play, else its next called match, O10),
  shown on the panel and never written to the record; `no_match` is the
  seventh word. The third is `readRecord` (N53; owner, 2026-11-26): one call
  that resolves native's record file, both rotations, oldest line first, as
  one text, or null when the disk refuses, to Send record or Share record on
  the operator's tap. It runs on the record file's own thread, which writes
  every line, so it sees every line written before it and never half a line
  or a rotation midway; it reads at most 10 MB, the newest, from a line's
  start; the app gives up at 5 s, and a late answer is dropped. Every line in
  it was scrubbed before it was written (`SessionRecord.append`). It carries
  no session state, the core and its machine never hear it, and it is never
  on the failure path. These are the only three such calls.
- **Native owns the sponsor proof upload, as it owns the beat** (sponsor
  airtime design, 2026-11-30). The trigger (the score page's `card-on` and
  `card-off` title words), the score layer, the credential and the sid are all
  native's already: native captures one proof per sponsor card and posts it to
  the code's `sponsor-proofs` route under the pairing's token on its own. It is
  not a bridge call and not a fourth such call: JavaScript never asks for a
  proof, never sees one, and the snapshot carries nothing of it.
- **Never build a second state machine in TypeScript.** The aggregate lives in
  native. The TS layer is a _projection_ of native events. Two authorities
  disagree at 3-1 in the 40th over. The rule is about the capture session.
  Remote Scoring is JavaScript's, not native's: its match state is a fold of
  the web's ledger by `@seazn/engine`, its queue and sync are pure reducers in
  `src/domain/scoring/`, and the server's ledger is the one authority (design
  §6.1–§6.4). Native plays no part in it.
- Frames never approach the bridge. Preview is a native view.

## 3. Layering — enforced, not documented

```
app/               # Expo Router routes. Thin: they import ui, hooks and packages only.
  _layout.tsx      # the composition root: ports, language, reopen gate, orientation gate
  index.tsx        # Home
  settings.tsx     # the app's Settings, from Home's gear (owner, 2026-11-02)
  stream/          # Live Stream (landscape)
  scoring/         # Remote Scoring (portrait): the sport's pad screen, from a table
  matchday/        # Match Day (portrait): the day's list, from Home's tile; its approval is an overlay on it
src/
  domain/          # pure TS. No react, no react-native, no ui, no modules.
    mode/          # Mode, code recognition, saved codes, reopen and leave rules
    matchday/      # Match Day: the day's wire shapes (one parser each), the list model, approvals, Exit
    orientation/   # how the phone is held, from accelerometer samples
    session/       # CaptureSession model, event projection, state types
    credentials/   # QR v2 and the waiting fields, parsed (anti-corruption); publish credentials are native's;
                   # the record upload's credential, kept 24 h after its code goes (R4)
    policy/        # fallback strategy, degradation ladder
    scoring/       # Remote Scoring: wire shapes, the tap queue, sync, the match reducer, and one
                   # module set per sport (`badminton*`, `tableTennis*`, `chess*`, `cricket*`, `football*`, `volleyball*`, `tennis*`,
                   # `hockey*`, `iceHockey*`, `carrom*`, `generic*`) behind `ScoringSport`
                   # (`sportFor`, a table keyed by the bootstrap's `sport_key`: `badminton`, `tabletennis`,
                   # `boardgame`, `cricket`, `football`, `volleyball`, `tennis`, `hockey`, `icehockey`, `carrom`, `generic`). Files of no sport never import a sport's:
                   # lint (`SPORT_MODULES`, `SPORT_OWN_FILES`, both casings) enforces it. `matchClock*` is the clock football and
                   # the hockeys share, `period*` what the two hockeys share over a `PeriodSport` of facts; both name no sport.
                   # A sport's `staleTap` refuses a tap made on a score that has moved, and its `payloadForSend` may answer
                   # `withdrawal(line, said)`, which drops a queued tap at its send; `said` is the pad's words for it
  i18n/            # en/es/fr/nl dictionaries, t()/tp(), formatTime(). Pure.
  ui/
    components/    # Text, Button, StatusLine, Tile, CodePanel, TurnCard, …
    screens/       # one per route
    theme/         # tokens — the only source of colour
  hooks/           # the bridge from ports to screens: usePorts, useHome,
                   # useReopenGate, useOrientationGate, useCaptureEngine, …; `usePadToss` is the toss tennis and
                   # carrom queue before the start, and the Undo of the start that takes it back; it names no sport
  services/        # ports (key-value store, device ports) + implementations; Remote Scoring's:
                   # the scoring port (the web's capture API), the tap queue store (a file per
                   # match), the scoring link store (secure store) and the Realtime port;
                   # Match Day's: its port (the web's day, open, approval, candidates, preview, call and
                   # undo-call calls) and its store
                   # (the day's last copy, a file at documentDirectory/matchday/day.json; the matches
                   # it opened, `matchday.opened`, and the one open, `matchday.open`, and the matches Exit left sending, `matchday.sending`, court names only, in the secure store)
modules/
  capture-engine/  # the engine port, the fake, and the native Expo module (StreamPack, Android)
  code-scanner/    # Expo Module. Google's code scanner (Android), VisionKit's (iOS), fake.
contracts/         # the web's capture contracts, vendored and pinned
```

- `eslint-plugin-boundaries` enforces `domain/` purity. The rule is the
  architecture; the diagram is just a picture of it.
- **Screens and components reach native capabilities only through ports**
  in the `Ports` object, built by `nativePortsFor()` and provided from
  `app/_layout.tsx`: one set for the process (`createNativePorts`), since what
  guards a file must outlive a React root (N80), and a root's own beside it
  (`RootPorts`). They never import an `expo-*` package, a scanner
  or service value, or `react-native-safe-area-context` (the one exception
  is `ShellFrame`, for insets). That is what lets them be tested on
  react-native-web with fakes; the few components that draw with Reanimated
  or SVG are stubbed in `test/setup-ui.ts`. Lint enforces the imports.
- Hooks and the root layout may import native modules. Four places do
  today, outside the ports: `useAppFonts` (`expo-font`), `useKeepAwake` (a dynamic
  `expo-keep-awake` import), `useAppLifecycle` (`AppState`), and
  `app/_layout.tsx` (`SplashScreen.preventAutoHideAsync()`,
  `SafeAreaProvider`). None of them can be faked through `Ports`.
- **What a phone can do is a fact in `Ports`** (the controller's, 2026-12-24):
  `capabilities` (`Capabilities`, `builtModes`,
  `src/domain/mode/capabilities.ts`). `createNativePorts` sets `liveStream`
  from the wired engine, false only for the absent one (`engineWiring.ts`), and
  never from `Platform.OS`. What it gates: `useHome` and `HomeScreen` (the
  modes built, the Continue card), `useStreamGuard` (`app/stream/` goes Home),
  the reopen rule (`useReopenGate`, `reopen.ts`), `AppSettingsScreen`, and
  `LicencesRow` with `licences.ts`. Beside it, `storePage` (`storePageWiring.ts`)
  is the store page the app updates from, null on iOS until it has an App Store
  record, and where it is null no Update is offered (N82).
- **No barrel files.** `index.ts` re-exports launder paths past the boundary
  rule and cause circular imports.
- **Files stay under ~1500 lines.** A file past that is split by concern into
  sibling files (a test file mirrors the split: `sync.send.test.ts`, …, with
  helpers shared by more than one of them in one `sync.testkit.ts` of plain
  named exports), never into a folder with an `index.ts`: importers point at
  the new file, so the boundary rule still sees the real path. A split is a
  verbatim move — no renames, no logic edits — with the same tests by name
  before and after (owner, 2026-11-09: "keep the ban" and "and split"). Four
  test files are still past it (`BadmintonPadScreen.test.tsx`, `padFit.test.ts`,
  `tapQueueStore.test.ts`, `HomeScreen.test.tsx`), split once the branches
  touching them merge. Cricket's fit tests are split this way:
  `cricketFit.{board,keys,totals,lines}.test.ts` over `cricketFit.testkit.ts`, each
  sweeping the keys it owns, with `cricketFit.sweep.test.ts` proving every
  `scoring.cricket.*` key is owned once (the one non-verbatim part of the move).
- No `types/` folder — types live with the behaviour they describe.
- No `store/` — see §2. Session state is native-owned. What the app keeps
  itself (saved codes, the active mode, the language pick and, while
  `FEATURES.recordSend` is on, the upload credential, R4 of the D3 findings
  design) sits behind the key-value store port in `services/`. Remote
  Scoring's link (origin, token and sport) is in the secure store under
  `scoring.link.{id}`, its unsent taps in one file per match behind the
  tap queue store port (S2 design §6.1, §6.3), and tennis's Point details switch
  in the key-value store under `scoring.switch.pointDetails.{id}` (S2-7 ruling
  234; deleted with the match's link).
- `utils/` is where dead code hides. Put the function where it belongs.
- Absolute imports via tsconfig paths (`@/domain`, `@/ui`).

## 4. Domain rules

- `type` everywhere in `domain/`; `interface` only for ports. Value objects
  want discriminated unions and readonly fields, and `interface` is open to
  declaration merging — which you never want on a value object.
- Publish credentials are a sum type, never a struct with optional fields:
  `SrtTarget | RtmpsTarget`, in the native core only. C1 requires both shapes
  in hand when offered, from the moment a broadcast starts (at Arming), kept
  for its life; SRT may be absent as a safety net, and then RTMPS stands
  alone (A18). They never reach TypeScript (A1, A5).
- The upload credential is the one copy of a code's token that TypeScript
  keeps after its code goes (R4 of the D3 findings design; owner, 2026-10-11):
  the saved stream code's URL and token, copied when the code is saved, kept
  24 h after the app learns the code is gone, for uploads only (the D3 fixes
  plan's ruling P12, the controller's). It authorises Send record to Seazn
  (R3) and nothing else: never a pair, a beat or anything native does. It is
  stored only while `FEATURES.recordSend` is on, and a leftover is deleted
  while it is off (the D3 fixes plan's ruling P10, the controller's). Its
  token goes only to the code's URL on the build's Seazn host, the URL native
  holds the pairing to, and is never in a record line, a snapshot, a log line
  or an error; the upload refuses a record that names it
  (`uploadCredential.ts`, `uploadCredentialStore.ts`, `recordUploadPort.ts`).
- `any` is banned by lint. The escape hatch is `unknown` plus a parse function
  at the boundary — which is what the QR anti-corruption layer already is.
- The wire shape never reaches the domain. Each wire shape has one parser, in
  one language: the QR and the waiting fields in TypeScript, the session shape
  and the server's answers in Kotlin. The record upload's body and answer are
  TypeScript's, since the engine never sees them (`recordContract.ts`). A v2 of
  any shape touches one file.
- Contracts are vendored. A contract changes only through `pnpm contracts:vendor`
  and the pin test (R7, plan D spec §3.1); no CI job fetches the web repo.

## 5. Theme

Dark-only. No light mode, no system-theme following. It is a viewfinder used
outdoors; a light UI on a tripod in daylight is a mirror.

**Stadium night**, inherited from the web product's own console palette
(`apps/web/src/app/globals.css`, the `--mk-*` system and the `--sport-*`
scoring-pad tokens derived from it). The scoring pad is the same design problem
as this app — a dark operator surface with LED digits, read at a glance — so we
take its palette rather than inventing a second dark theme for one company.

| Token                             | Value                             | Web source                             | Means                                                                                                                                      |
| --------------------------------- | --------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ground` / `surface` / `surface2` | `#150b36` / `#1d1145` / `#241650` | `--mk-night`, `--mk-night-2`           | The board                                                                                                                                  |
| `ink` / `ink2` / `ink3`           | `#f5f0e8` / 80% / `#b7aede`       | `--mk-cream`                           | Primary / secondary / inert                                                                                                                |
| `lime`                            | `#9ae600`                         | `--sport-led`                          | The LED: elapsed clock, ready, hairlines                                                                                                   |
| `live`                            | `#ef4444`                         | `--mk-live`                            | **ON AIR**: viewers' picture confirmed, or 60 s on (owner, 2026-11-26)                                                                     |
| `caution`                         | `#fb923c`                         | `--mk-orange`                          | Degraded, fell back, thermal, and failures                                                                                                 |
| `violet`                          | `#7c3aed`                         | `--mk-purple`                          | Brand. Decorative only — see below                                                                                                         |
| `cardCaution` / `cardDismissal`   | `#d97706` / `#dc2626`             | `--sport-caution`, `--sport-dismissal` | The scoring pad's card icons, and nothing else: Remote Scoring has no broadcast, so red here is never ON AIR (owner ruling 56, 2026-11-04) |
| `cardAdvisory`                    | `#16a34a`                         | `--sport-advisory`                     | The green card on the hockeys' pads, a third card icon under the same rule: a drawing, never a status (S2-8 design §6.2)                   |

Three rules travel with these tokens:

- **Never violet text or plates on night.** `#7c3aed` sits at ~2.1:1 on
  `#150b36` and fails AA. The web flips primary buttons to a lime plate with
  night ink; so do we. Lime text _on night_ is correct and is what the scoring
  pad does — the web rule being "never lime on a light ground".
- **Red means ON AIR: viewers can see the picture** (owner, 2026-11-26:
  "Red LIVE must mean viewers can see the picture"), following the broadcast
  tally convention the product's own `--mk-live` already encodes. The plate
  goes red when the viewers' picture is confirmed (the server's programme
  phase `live`, or the phone's own playlist check seeing new frames), or 60 s
  after the upload connected with nothing confirming it, beside an orange
  "Viewers' picture not confirmed yet". Before that it reads GOING LIVE, a dark
  plate with a red outline: red edges, never the red area (§6). Nothing red is
  left for failures: a crash reads orange, so it can never be mistaken for a
  live indicator.
  A broadcast carried by the backup link (RTMPS) and publishing cleanly reads
  LIVE, red, with the status line "Switched to backup link (RTMPS)" in its
  caution tone: the plate is TROUBLE only for real trouble (a reconnect, or any
  other degraded reason; owner, 2026-11-26). Native names a degraded session's
  first reason in its own order, fell-back last, so that reason alone on the
  wire is the only one standing.
  The one exception is a drawing, not a status: the red card icon on a scoring
  pad's half or column (`cardDismissal`, used by `ScoreHalf`, `TeamColumn`, `ColumnSquare` and
  `SuspensionTag` alone), in a mode with no broadcast to be on air.
- `--sport-led` aliases Tailwind's `lime-400` in sRGB (`#9ae600`), **not** the
  older `--mk-lime` hex (`#a3e635`). The web has a standing comment about this;
  do not "correct" it.

- **Barlow Condensed** for display — state word, actions, titles, and the
  elapsed clock — uppercase and letterspaced, which is the house convention
  (`.app-display`, `.page-title`). The one exception is the player and team
  names in the match label: Barlow Condensed 600, mixed case, as the organiser
  typed them (design of record, canvas v23; follow-up spec §2). Condensed also
  fits more legible characters into a narrow column than a normal grotesk.
- **Geist** for body text and for item labels (a Diagnostics item, a control's
  name). The match label is display type, not a Geist label.
- **Geist Mono for numerals in tables** — Diagnostics values — where tabular
  figures matter and the column is not the constraint.
- Numbers that must not twitch as they change use `tabular-nums`, whichever
  face they are set in.
- **Two audiences, two designs.** State must read _peripherally at two metres_,
  unfocused — that is colour and area, not type. Detail reads at _arm's
  length_ — that is type. Do not judge one by the other's standard.
- `StyleSheet.create`, never inline style objects. Styles reference tokens
  only — a colour literal in a component is a review blocker.

## 6. UI rules

- **Live Stream's viewfinder is landscape, either way round; Home and
  Settings follow the phone** (ruling 4, amended by the 2026-10-06 design
  follow-up §7). While a broadcast is held the lock never moves, Settings
  included. P4 still holds inside Live Stream. The encoded orientation is the
  side the phone is held, read from the accelerometer, never
  the screen's rotation (A11). The app never rotates text the operator is not
  yet holding the right way: a turn card covers the app until the phone
  matches, read from the accelerometer. The card is a phone outline turning to
  the pose asked for, with no words on screen; "Turn your phone sideways" /
  "Turn your phone upright" is its screen-reader label. While it shows, the app
  locks to how the phone is held so the card reads upright — except while a
  session is armed or live, when the lock never moves under the camera. A phone
  lying flat is never blocked by the card; Go live still waits until the phone
  is held sideways (A11).
- The viewfinder is two halves (design follow-up §1): a 16:9 camera box with
  the status strip below it, and the controls half. The halves are not equal
  (owner, 2026-10-08): the controls half is the fixed width its widest row
  needs, `layout.controlsHalf` (310 dp: the plate row, a tally plate and the
  clock in 135 dp cells; the row sums are `controlsFit.test.ts`'s), and the
  camera half is everything else, on whichever side the controls are. The
  picture in it is sized from THIS match (owner, 2026-10-08, option A): the
  match label as measured in the half's width, plus fixed room for the padding,
  the round line, two gaps and ONE message line (`stripReserve`: 66 dp and the
  label). Under the label the strip has exactly one line, "one single line all
  the time" (owner, 2026-10-08), never two, cut with an ellipsis if it is wider than the strip's
  text (`layout.messageLines`; `stripTextFit.test.ts` measures every string in
  four languages and pins the ones that are cut at 640 × 360 as laid out, 229 dp
  of text, not the unlaid 298: N35; device-measured 2026-12-02). What the line
  says is decided in two tiers (`LINE_TIER` in `statusKey.ts`, a table over
  every status key, owner 2026-10-08): a status line that needs action or
  reports a failure (a refusal, a start that cannot go ahead, trouble and its
  reasons, the engine not responding, a stopped or ended stream, Back's "hold
  Stop") is _urgent_ and always wins; an advisory caption (Not charging, heat,
  keep the app open) beats only a _routine_ line (Starting, Pairing, Waiting
  for Go live, going live, opening the link, Live). Waiting for Go live is
  routine on purpose (owner, 2026-10-09): before air a phone warning (Not
  charging, keep the app open, heat) beats the destination line, which shows
  when no caption is active. The lines that stay up until the next start (a
  stopped stream, waiting for a destination) keep the line over a
  keep-the-app-open caption until then. A new status key
  does not compile until it is given a tier, and `statusTier.test.ts` lists
  every key by hand. The picture is one size for
  the whole match and is sized again only when the label's text changes, the
  label wraps differently (its measured height moves), or the half's width or
  height changes: a status line, a caption or the round line coming and going
  never moves it. Before the label is measured it is sized against the worst
  case, 154 dp: 66 and C2's four lines at 22 (below). The owner's phone
  sideways with 3-button navigation lays the app out 728 × 328 behind
  ShellFrame's insets, not the 804 × 332 the rulings of 2026-10-08 were made on
  (N35; the controller's update, 2026-10-12, from D3's shots). Its 418 dp
  camera half gets 387.6 × 218 for a label of one line a side (44), limited by
  its height (D3 read 387.3 × 218), and 309.3 × 174 at the worst case; 804 × 332
  gets 394.7 × 222 and 316.4 × 178 (D2 §4.4; `cameraBox.test.ts`,
  `viewfinderFit.test.ts`). The controls half's
  column has its own vertical padding and gap (`controlsPadV`,
  `controlsColumnGap`: 8 and 8; its horizontal padding stays the board's 16, so
  it is still 310 wide), so every control is on screen at 804 × 332 and at
  728 × 328 in every state and language, the worst before-air state with 8 dp
  to spare at 332 and 4 at 328 (N35). Nothing is drawn over the
  camera box but the web's score page (§7), which native draws into the
  preview itself, and, on the operator's tap, the Remote scoring panel. The panel (design follow-up
  §10) is over the camera half, for at most 10 s, and it hides itself when the
  session enters trouble. Advisory text rides the status strip's one message line, over a
  routine status line only (an urgent one keeps the line). The
  icon row also holds Take photo (design follow-up §8); its confirmation is one
  line in the controls half's gap, never over the camera box. The panel covers
  the camera half and never the controls half, so Stop is never covered. It
  carries the board's title, _Score this match_ (the button's own name is
  _Remote scoring_), the code, a hint, a countdown and _Hide_. The trouble hide
  fires on Degraded, Reconnecting or a silent engine, so a warning in the
  status strip is never hidden by a panel that opened before it; a tap made
  while the trouble already stands is honoured (the operator saw the warning
  and chose), and the panel then covers the strip for up to 10 s. The icon row
  on air is Settings, Take photo, Remote scoring, and no cell flexes: the three
  buttons pack from the start, as the four do before air, and as the five do
  before air on a court code (Settings, Home, Take photo, Remote scoring and ⋯,
  272 dp, inside the 278 the controls half gives). The row once held a fourth
  cell, _What viewers see_, which the owner removed (2026-12-02, below). The
  match label is C2 (owner, 2026-10-08; D2 §4.4): one row a side, each with a 3 dp bar at its
  left edge, lime for the first side and lilac (`ink3`) for the second, then
  the side's names at one size (`label`, 22 dp a line), partners joined by
  " / ". Each side wraps to at most 2 lines (`layout.labelSideLines`) and ends
  in an ellipsis beyond that. A small "v" in `ink2` sits in a 14 dp margin
  outside both rows, centred between them; it is hidden from screen readers,
  which read the label once, as typed. A label that does not split into two
  sides is one row, with no bar and no v. So the worst label is 4 × 22 = 88 dp,
  and the reserve's worst case derives from the 2-line cap, never from a
  second number (`WORST_LABEL` in `cameraBox.ts`; the controller's ruling,
  2026-10-09). The round line sits above the match label in the status strip,
  in lime caps (D2 §4.4's _rec_, R11), and is always shown when the pairing
  has one (owner, 2026-10-08, option B), the owner's phone included (728 × 328
  as laid out, N35).
  Its 22 dp (the line and a gap) are in the strip's reserve, 66 dp and the
  label, whether there is a round line to show or not, so it is not measured
  and never moves the picture, and the picture never gives way for it. A match
  with no round line leaves that 22 dp empty: the price of a picture that does
  not move when the line comes and goes (the controller's ruling, 2026-10-08;
  design follow-up §2).
  On a court code (court stream §6.2) the round line leads with the court's
  name. While paired the match label row is hidden and the message line's Next
  line names the court's next streamed match ("Next: A v B · 14:00"), its label
  cut by how wide it draws (`cutNextLabel`), never by a count of characters, so
  the time always shows; on air the label row is back. On a court code the
  scoring panel is titled with the answer's label ("Score A v B"), cut the same
  way, and hides when `selectCourtMatchKey` (the held sid, the match label and
  the next match) changes, so an answer for the old match is never shown.
- **The tally plate reads GOING LIVE until the viewers' picture is confirmed**
  (owner, 2026-11-26; realtime nudge spec §3a). When the upload connects the
  plate is `surface2` with a 2 dp live-red outline and a slow sweep (a
  Reanimated worklet; under reduced motion no sweep, the outline alone), the
  clock counts in `ink3`, and the line says "Connected · getting viewers'
  picture ready" (routine). Confirmed is the server's programme phase `live` or
  the phone's playlist check seeing new frames, whichever comes first, latched
  for the broadcast's sid (`viewersConfirmed.ts`, `viewersLatch.ts`): then red
  LIVE, the lime clock and the state's own line. 60 s after the connect (the
  snapshot's report less `sinceEpochMs`, never a JS timer) with nothing
  confirming it, the plate is red LIVE and the line is "Viewers' picture not
  confirmed yet", urgent and orange: it asks the operator to check the match
  page. A broadcast with nothing that could confirm it (no playback URL and no
  programme phase) is red at once, as before. The backup link, remote and
  console starts, rejoins and court codes take the same stages; trouble stays
  TROUBLE whatever the stage. Settings' LIVE plate reads the same latch.
  A clean upload whose playlist falls behind is waited out, then restarted
  once when the delay has held 3 minutes outside the 10 s after a lock, a wake
  or a focus change (the owner's ruling R-S1, 2026-11-30, and the owner's
  ceiling, 2026-12-01; N56; `LaggingCeiling`): while it waits the plate stays red LIVE and the
  line says "Viewers' picture is delayed" (`stream.status.viewersDelayed`),
  routine, in the caution tone, so an urgent line or an advisory caption (Not
  charging, heat) takes the line over it. It starts at 20 s of lag growth in a
  minute and ends only under 10 s, and a failed playlist fetch holds it
  (`DeliveryWatch.lagging`; review M1, the controller's). The 3 minutes count
  while it holds, so a slower drip that keeps it up is restarted too. It is
  never shown in an outage or a not-delivered session, whose lines are their own.
- Every QR carries the Seazn logo in the centre at error correction H
  (`src/domain/qr/seaznQr.ts`); the app draws it from a pure plan, at a whole
  number of dp per module. Nobody screenshots a QR; the app adds no screenshot
  block and no test depends on one.
- **Go Live and Stop are both 3-second holds, with a progress fill.** Product
  owner's call, 2026-09-11, replacing "Go Live is a tap, Stop is
  hold-to-confirm"; first set at 5 s and shortened to 3 s on 2026-09-12. The reason the asymmetry was wrong: at a ground the likely
  mistake is not a deliberate wrong decision but a _mis-tap_ — a pocket, a
  tripod pan bar, a volunteer steadying the phone — and that is as costly
  starting as stopping. A tap cannot be distinguished from an accident; three
  seconds under a moving fill cannot be mistaken for one, in either direction,
  and costs the operator three seconds once a match. One hold length for both, so
  the gesture never has to be relearned mid-match. The hold acts when the
  finger lifts after the full 3 s (owner, 2026-11-25, option A): the fill completes
  at 3 s and stays full until release, and once full a release always acts (a
  finger sliding off, or the system taking the touch, counts as a release);
  disabling, the turn card, the app leaving the foreground or the control
  unmounting abandons it with no act.
  Acting under the finger left React Native's touch responder stale when the
  control unmounted, swallowing the next tap. A start from the console,
  from automatic mode, or a rejoin needs no hold: the operator is not there to
  hold it, and the server's Go live is the decision (A2, A10). The Stop hold
  ends the broadcast and unpairs (A3). On a court code it ends this match only
  and the court waits again (O5), and its label says so: "Hold to stop this
  match". A pinch zooms on air exactly as it does before air, the same
  range with no easing or cap, and a gesture on air writes one `zoom` record
  line when the ratio moved (owner, 2026-11-26, option B; it replaced "before air only" of
  2026-11-24, because reframing on air is worth more than the mis-pinch risk).
  Zoom is a digital crop of the main camera, 1x to its digital zoom limit,
  with no telephoto lens switching (owner, 2026-11-26).
  Above 1x a one-finger drag moves the crop 1:1 within the picture's field, on
  air too, and does nothing at 1x (owner, 2026-11-26); it writes no record line,
  since no contract key carries a pan.
  A tap on the preview sets focus and exposure there, on air too, since it never
  moves the frame (owner, 2026-11-24;
  `docs/specs/2026-11-25-zoom-and-metering.md`).
- **What viewers see was removed** (the owner, 2026-12-02: "remove ths code"),
  superseding the ruling of 2026-10-09 that kept it built and hidden behind
  `FEATURES.viewerCheck`. The tap-to-see cell, its cover, player, timers and
  record lines (`viewer.*`, `peek.*`), the viewers' video surface and the heat
  caption that named it are gone. The ladder's first rung is still reported
  (§8), and the heat caption is the whole of what it shows.
- **After one Undo, a scoring pad's Undo waits 3 s** (owner, 2026-12-08):
  greyed, "UNDO (3s)" counting down at the button's own width, every Undo on the
  pad together (cricket's key, over-end sheet and line), and a screen reader
  hears "Undo" only. A choice made for one pair of entrants (who serves first,
  the toss's winner, pending picks) is dropped when the match's entrants change
  (409 `FIXTURE_PLAYERS_CHANGED`).
- Go live and Stop are the only holds on Live Stream. A third is End of period in
  Remote Scoring, football's and both hockeys' (Half-time, Full time and the end of
  each extra-time period, quarter, third or overtime; S2-8 ruling 284; owner
  ruling 160, 2026-11-11: "half time and full time, we need to hold for 3 seconds
  to confirm otherwise it just ending straightaway"): the same 3 s under the same fill (`useHold`, `HoldFill`),
  drawn on the tool itself, whose label does not change: a screen reader hears "Hold for" and the tool's name.
  Generic's End match is held in the same way, and it alone has a line under the tools, which says
  "Hold 3 s" or why it is off (S2-10 rulings 317, 327, 329). No other sport's tool is held. A fourth is
  Match Day's approval of a Swiss round or a knockout draw (S4 design §7;
  decision record ruling 14): the same 3 s under the same fill, its plate saying
  "Hold 3 s". A fifth is Match Day's call of a match to a court (S4 design §7a;
  owner, 2026-11-13): the same 3 s under the same fill, its plate saying "Hold to
  call". Undo call is not held: a tap and a confirm, Keep the primary.
- **Start match stays on screen** in every sport whose Start screen is the shared one: the match
  card and the serve pick scroll above it (S2-8 ruling R30; `PadContent`).
- Go Live enables only when _paired and ready_: camera running, the mic
  available (a silent room is ready; design follow-up §4), network reachable,
  phone held sideways, as native judges it. The pre-flight is the safety, for
  every start, held or remote (A11).
- **Settings, with its Diagnostics card, stays reachable in every state, live
  included.** Mid-match is exactly when somebody needs Diagnostics, and hiding
  it on air made the app least useful when it mattered most. Settings carries a
  LIVE plate beside the way back so the broadcast is never out of sight. The
  protection belongs on the individual control, not the screen: a setting that
  would disturb a live broadcast is disabled while live with a one-line reason —
  Constant bitrate is, from Arming on ("After the broadcast"; capture tuning,
  2026-11-24), and the encode profile will be. The named exceptions are
  Settings' automatic switch, usable on air because it only affects the
  automatic stop (A4), and Match sound, which changes the microphone's
  processing with no stop or start. It lives inside the Live Stream route
  (`app/stream/`), so on air it is only _leaving the mode_ that is blocked:
  Home is hidden and Back says how to stop. A broadcast started remotely moves
  the app to Live Stream from wherever it is (A2).
- **The app's Settings** (Home's gear; owner, 2026-11-02, §1) has no
  Diagnostics card, no LIVE plate and no on-air rules of its own, and Back
  returns to Home. The reopen gate leaves it in place while a stream is paired
  and not armed; arming or going live moves the app to Live Stream (A2). It
  and Live Stream's own Settings both carry the battery row (Android only; R5
  of the D3 findings design; owner, 2026-10-11) and the record row: Share
  record, outside the Diagnostics card so a phone sent Home by Replaced can
  still hand its record over (N33), and Send record to Seazn when
  `FEATURES.recordSend` is on, as it is (the owner's "On now (Recommended)",
  2026-10-12, §1). Both read native's record file (`readRecord`, §2) merged
  with the JS ring, so a record outlives an app restart (N53): Send posts the
  lines the web files under the code (capture-record.v1's A1 and A2), at most
  1,000 lines and 1 MB, `pair` and `broadcast-start` lines first and
  `vendor-log` last when over; Share sends every line, up to the share sheet's
  250,000 characters. With no file (iOS) both use the ring. From Arming on, Send record is disabled with "Send it after
  the broadcast", so an upload of up to 1 MB never starts on the broadcast's
  uplink; one started just before Arming may finish on air, within the
  upload's 15 s bound. Share record stays enabled (the controller's ruling,
  2026-10-12). The battery row reads the app's battery mode in Android's own
  words, _Unrestricted_, _Optimized_ or _Restricted_, and opens this app's App
  info page (`ACTION_APPLICATION_DETAILS_SETTINGS`), where Battery is one tap
  away; a path line says "Battery → Unrestricted" (R12 of the D3 findings
  design; the controller's, 2026-10-12). It never prompts or nags. From Arming
  on it is disabled, because App info is one tap from Force stop (R13 of the
  D3 findings design; the controller's, 2026-10-12): Live Stream's Settings
  says "Change it after the broadcast" on its _App settings_ button, the app's
  Settings "After the broadcast" on the row.
- **With no capture engine** the app's Settings has no Live Stream section and
  no Send record, Licences moves to the end of General and leaves out what only
  the engine ships, and the screen is one column in both orientations (the
  controller's, 2026-12-24; spec 2026-12-24 §5.2).
- A scan refused the camera reads "Allow camera access in your iPhone's
  Settings to scan a code." (`scanner.denied`): the phone's Settings, since
  Home's gear is called Settings too. Only iOS asks for the camera to scan
  (the controller's, 2026-12-24); Android asks for it at pairing (§9).
- **Every Remote Scoring and Match Day screen, sheet and overlay has an
  on-screen way out** (the controller's, 2026-12-24): iOS has no system Back,
  and the edge swipe is off (`gestureEnabled: false`). A sheet that covers the
  pad's Back and has no Cancel of its own carries `SheetLeave` (spec 2026-12-24
  §5.5a).
- The audio meter is permanent, not in Settings. Nothing downstream
  normalises — a quiet mic reaches YouTube quiet.
- One persistent status line that always says something true. Never an
  unexplained spinner. "Uplink lost — holding, 38s of 60" beats any animation.
- On iOS the screen-lock warning is a first-class state, not a toast (P1).
- Legible at arm's length, on a tripod, in sun, in rain, by a volunteer.

## 7. The phone hosts the web's score page; it never draws a score

Stage A (spec `docs/superpowers/specs/2026-11-29-stage-a-phone-overlay-design.md`,
§6.2 and §7; owner, 2026-11-29: the phone overlay is the default and the only
choice offered, and Seazn-hosted matches use it too). This replaces "No score
on the phone" (the owner's removal of the WebView preview, 2026-10-08, R1,
D2 §4.1, which stands for the reason it was made: no second render path).

- **The phone may host the web's own score page, unchanged**, on a private
  virtual display, native's. It shows the page on the preview whenever a page
  is held, and puts it into the outgoing video only when the server says
  `scoreSource: phone` (`OverlayPolicy`: `server` draws the preview alone, and
  a later answer takes the score out of the encoder; a missing or unknown
  source draws nothing). Every part of it is native (§2): JS neither loads,
  draws nor reads the page.
- **Never reimplement the scorebug in React Native.** That creates a second
  render path and destroys the invariant that a club moving between tiers sees
  identical output. This is the highest-value prohibition in this file. The
  phone draws no score of its own: no React Native, no native drawing of a
  score, only the web's page.
- **The page is a credential.** `overlayUrl` and the playback URL are never in
  a record line, a log line, an error or a snapshot field (`ScoreOverlay`'s
  `toString` masks the URL; the record names what happened, never the page),
  except that `playbackUrl` stays in the snapshot: the viewers-confirmed rule
  reads it (`selectConfirmSource`, §6) and the logger masks it
  (`protectLink`). The page loads only over https from the Seazn host of the build's
  environment (`Hosts.onSeazn`), cannot navigate away, shows no dialogs and has
  no bridge to the app beyond its title; a URL off that host, or an empty
  one, is refused and nothing loads.
- **Its status comes only through its title** (`seazn-overlay:ready`,
  `alive:<n>`, `stale`, `fresh`; anything else is no signal). Nothing is drawn
  until it says ready, and a page with no ready within 30 s of a load counts as
  failed. A page that says stale, or is silent for 30 s, is stale; it stays
  drawn and the status line says so, and after 60 s of continuous stale the
  score leaves the video and the preview until the page is fresh, since no
  score is better than a wrong one (spec §6.2.5). A failed page is reloaded
  after 2, 4, 8, 16, then 30 s for every later attempt; ready, fresh or a
  different URL starts the count again. The numbers are `OverlayPolicy`'s
  (`READY_WITHIN_MS`, `SILENT_MS`, `REMOVE_AFTER_MS`, `BACKOFF_MS`), the
  controller's within the spec's "left to the builder" (§11), not the
  owner's. A page that fails, or a display that cannot be made, leaves a plain
  camera and a streaming phone with the operator told, never a stopped
  broadcast.
- **The viewfinder route never changes while a broadcast is held**, so the
  score never opens a gap in the outgoing video: the page lives for the whole
  pairing, and a rebuild of the screen, a background before air or a reconnect
  does not reload it (spec §6.2.3; the background case is device-unproven until
  the Stage A device check, since the spike did not meet it). The viewfinder
  goes through native's processor from the start, page or none (N68, owner,
  2026-12-02), so a page first held mid-broadcast reaches the operator's
  preview as soon as it says ready. A preview that fell back to the window's
  own surface (the processor's input not made in time) is tried through the
  processor again once per pairing, 2 s after the preview view is shown off
  air, and at each broadcast's end; never on air. The slate carries no score.
- **The score is never shed for heat** (spec §6.2.6); the ladder (§8) is
  unchanged and heat is recorded. The owner's part is animation only: never cut
  animation to save heat (owner, 2026-11-28).
- A phone that cannot draw the score (iOS, a refused display, an encoder that
  refuses) sends viewers no score and does not report whether it can (owner,
  2026-11-29, decision 20). Android only.
- **The phone may read back only the score layer, in native, for a sponsor
  proof** (sponsor airtime design, 2026-11-30): a 320 × 180 copy of the score
  page's texture alone (`OverlayProofReader`), never a camera pixel, the
  screen or this app's UI. The proof is a credential-free image, but it goes
  only to its route, held in memory, never in a file, a record line, a log
  line or the snapshot.
- What went in 2026-10-08 and stays gone (D2 §4.1; PD2): the old transparent
  WebView over the camera, `react-native-webview`, the Settings "Score
  preview" switch and its stored field, the score-ahead and preview-failed
  captions. The score page is native's now and none of it came back.

## 8. Performance

- Telemetry must never re-render React. Subscribe via `useSyncExternalStore`
  over the native event emitter with selectors. Not Context — Context
  re-renders every consumer, at 1 Hz, for three hours.
- Context is for things that never tick: the `Ports` object (the process's set,
  the engine instance with it, built once; a root's own beside it, built once
  for each React root, §3) and the language, which changes only when the
  operator picks one. The theme may join them; today it is plain imported
  tokens. Telemetry never goes in context.
- No React Query. The endpoints JS calls (the code check, the record upload
  behind `RecordUploadPort`: R3 of the D3 findings design; owner, 2026-10-11,
  Remote Scoring's capture API behind the scoring port, and Match Day's day,
  open, review, approve, candidates, preview, call and undo-call calls (the one
  DELETE, `ScoringFetch`, S4 design §7a) behind the Match Day port,
  `fetchMatchDayPort.ts`) sit behind ports with plain `fetch`; the rest are
  native's. Match Day polls its day once every 15 s while the list is on
  screen, within the code's rate limit: a 429 waits for the next poll (S4
  design §5). Realtime is one subscription per match, owned by the focused
  match (the hub's, `scoringHub.ts`), only as a nudge to read again
  (S2 design §6.3).
- `React.memo` and no anonymous functions in render, for HUD components
  specifically. This is the rare app where that is load-bearing.
- Animations on Reanimated worklets — UI thread, never JS.
- Encode ceiling: 720p30 / 3000k.
- The bitrate regulator is native's (`BitrateRegulator`): it starts at 1.5M,
  never goes under the 500k floor, and a quiet picture holds its rate
  (F-P5-7's raise gate). After a cut it caps raises at 80% of the rate that
  failed for 5 minutes, or for 60 s, doubling to 300 s on repeats, when that
  cap is under 1M; a new network, or validation on another network after a
  link made unvalidated, restarts it from 1.5M with no cap, and the same
  network keeps the failed rate (N53). A raise comes after 4 clean seconds
  and closes a quarter of the gap to what bounds it (3000k, a failed rate's
  cap, N65's room), never less than 5% or 100k, and a cut still waits 30 s
  (RootEncoder's adapter, owner, 2026-12-02; N69): the floor reaches 3000k
  at 41 s, not 101. A low cap stays a raise's aim for its hold and 5 min
  after, N53's repeat window, so a probe past it is the least step (C2-5).
- The encoders' MediaCodec events never run on main: StreamPack makes the
  codecs on our provider's `default`, one looper for the process
  (`LooperDispatchers`, `media-default`, at video priority, set again on
  it at each build and each start since a trace found it at nice 0: N74),
  never quit, since a released streamer's camera still dispatches onto it
  (N72; the preview skips every call on a released camera,
  `ReleasedCameras`), which the RTMP endpoint does not share. Nothing of ours blocks it but the processor's input
  surface, 500 ms at most (`OverlayProcessor.GL_WAIT_MS`), and the mic's bounded waits: a
  start after a stop whose reader outlived its wait, 1 s at most
  (`MicPlan.START_JOIN_MS`), and a stop's or a release's wait for the reader,
  200 ms (`JOIN_MS`). The mic is ours (`ClockedMicSource`), stamping each
  buffer's first sample and filling a lost gap with silence (N66). It is read
  on a thread of its own (`seazn-mic`, urgent-audio priority) into a 4 s
  queue (`MicQueue`) from a 500 ms recording, never on the audio encoder's
  input path, which only takes, waiting on the encoder's thread two reads
  (or the platform's minimum buffer, 100 ms at most; the first take after a
  start, up to 500 ms), so a stalled encoder or muxer never leaves the mic
  unread. Never two readers on one recording, a reader still in its read
  frees the recording itself, and one that throws is restarted once a start
  (`MicReaders`; N71). The audio codec's input buffer is asked for 8 reads
  (`max-input-size`, `MicPlan.INPUT_READS`), and a take with a backlog fills
  it with every queued read that follows on in time, stamped with the
  first's, so a starved encoder catches up in a few round trips; a read
  whose own stamp is within 4 ms of the previous end continues from it
  (`AudioClock.FOLLOW_ON_US`), so timestamp jitter never splits a join
  (N74).
- A broadcast's Stop or End drains its SRT socket before closing it: the
  send buffer is waited out, at most 2 s, on the sink's own IO threads, while
  the machine and the operator's Stop move on at once; a reconnect closes at
  once (`SrtDrain`; N75).

**Degradation ladder — in this order, never reordered (D2 §4.2):**

| Step | Wire word           | Thermal status | What happens                                                  |
| ---- | ------------------- | -------------- | ------------------------------------------------------------- |
| 1    | `viewer-feed`       | 2              | Reported; the heat caption shows                              |
| 2    | `preview-framerate` | 3              | Reported only. No native code lowers the frame rate yet (N26) |
| 3    | `encode`            | 4, 5, 6        | Reported only. The encode is last, and ideally never          |

The ladder only goes down: a shed of step 2 or 3 means step 1 too. The rung is
TypeScript's: `selectShedding` (`shed !== null`) puts the heat caption in the
strip: "Phone hot · still live" beside the LIVE plate, and "Phone hot" before
air, since native sends `shed` from Armed on (the controller's ruling,
2026-10-09). `viewer-feed` is the first rung's historical wire word, from the
What viewers see view the owner removed on 2026-12-02 (§6): it now means "level
2 reached", and renaming it is a web and phone contract change. Native names
the step from the thermal status
(`DeviceReadings.shed`); steps 2 and 3 are in the snapshot and the record, and
nothing acts on them (`_FINDINGS.md` N26, owner 2026-10-09, R9).

The operator's convenience is the cheapest thing on the device. The broadcast
is the only thing that matters.

**Thermal pressure is a device condition, not a session state.** A hot handset
sheds step 1 long before it touches the encode, so it is usually
still publishing cleanly — reporting it as a degraded _broadcast_ would be a
lie. It travels in telemetry as `shed`, and `DegradeReason` deliberately has no
thermal member. Only transport trouble degrades a session.

## 9. Lifecycle

- **Android:** foreground service, `camera` + `microphone` foregroundServiceType,
  matching `FOREGROUND_SERVICE_*` permissions, started from the foreground
  **at pairing**, after the camera and microphone permissions, and held with a
  partial wake lock for the whole pairing, so beats and a remote Go live work
  with the phone locked (A5), except on OxygenOS unless the battery is
  Unrestricted (next bullet). The persistent notification carries status:
  `Paired · waiting for Go live`, then `LIVE · 3000k · 47 min`.
- **Locked-phone path on Android** (N27, N28): on OxygenOS (seen on the
  NE2211, Android 16), unless the app's battery is _Unrestricted_, a locked
  phone stops beating within one to a few minutes of locking (D3 Task 2b, and
  2026-10-11 22:06–22:09Z); not a clean threshold. The foreground service and
  the wake lock do not prevent it. The operator may choose _Unrestricted_ from
  the battery row in Settings (R5 of the D3 findings design; owner,
  2026-10-11); the app never asks for `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`.
  A start while the Live Stream view is not showing must still deliver video
  (N28). Keep-awake with the idle dim stays the default path for a remote Go
  live (Live Stream only: on Home it is not kept on; N36, open, owner
  2026-10-13).
- **Forget on the notification** (R6 of the D3 findings design; owner,
  2026-10-11): while paired and waiting, the notification carries one action,
  Forget, with no confirmation (R7 of the D3 findings design; the
  controller's, 2026-10-11). It is native's own input (`Input.Forget`): it
  unpairs, releases the service and the wake lock, and writes a durable
  marker, so a process death before JS hears it still reads
  `unpaired.reason: forgotten` at the next start. JS reconciles from the
  snapshot. Any other phase removes the action; a tap that lands late is
  ignored and recorded. While the operator's own Go live is in flight, or
  unanswered and waiting up to 20 s from the ask for a beat to confirm it
  (N48; owner, 2026-11-23: "Pending until beat"), the phone is still paired,
  so the action still shows, and a tap there is ignored and recorded
  (`intent-ignored {intent: forget, phase: paired}`; M1 of the Batch 4
  review, the controller's ruling, 2026-10-12). Native's
  `unpair` (Home's Forget, a court's Leave) has the same guard. A court's
  pairing carries no Forget on Home's Continue card (O12; owner, 2026-11-15
  and 2026-11-16), and Exit (⋯, which asks first) stays the way off a court
  from the screen. The notification is the one exception (O17; owner,
  2026-12-01: "show leave in notification bar if court stream is connected
  but not live"): while a court pairing is connected and waiting its one
  action is Leave, with no confirmation, which acts as Forget does (same
  input, same marker, `unpaired.reason: forgotten`), and a tap ignored on a
  court (a start in flight or awaited) is recorded with `court: true`.
- While paired and waiting, the screen is kept on and dimmed after 30 s idle
  (Live Stream only: on Home it is not kept on; N36, open, owner 2026-10-13);
  this is the default path for a remote Go live. The foreground service and wake
  lock are the Android fallback when the phone is locked anyway (R4, D2 §4.5).
  On Android the dim is the window's own brightness, never the system
  setting; on either platform it never dims when armed or live.
  As built: after 30 s with no touch anywhere in the Live Stream route the
  window drops to 0.1, and any touch restores it and starts the 30 s again
  (owner, 2026-10-09, R8; 0.1 is D2 §4.5's _rec_, R11). `TouchWake`, the
  stream layout's root, sees every touch in its capture phase and never takes
  it, so the control under the finger still acts. Arming, going live,
  unpairing, leaving the mode and the app leaving the foreground restore it at
  once (D2 §4.5).
  Entering paired and waiting starts the 30 s again, so a new line such as
  "Organiser stopped it" is read before the dim, and so does a new _urgent_
  status line (`LINE_TIER`), which also wakes the screen (the controller's
  rulings, 2026-10-09). The engine-not-responding line does not wake it,
  because it comes from the viewfinder's 1 Hz clock, which the route's root
  never takes on (§8), so a dimmed phone shows it at full brightness on the
  next touch (the controller's ruling, 2026-10-09). In the background nothing
  counts, and a Live Stream mounted there (a remote Go live on a locked phone)
  starts paused, so a phone always comes back bright (the controller's
  rulings, 2026-10-09). On Android restore hands the window back to the
  system's brightness and never reads it, since a read that throws would stop
  the dim (the controller's ruling, 2026-10-09). On iOS `expo-brightness` sets
  the screen's, and the port puts back what it found.
  The rule is `shouldDim` (`src/domain/session/idleDim.ts`); `useIdleDim` and
  `useIdleClock` own the timer, and `ScreenPort` (`createNativeScreen`, over
  `expo-brightness`) sets the brightness. Keep-awake is unchanged: on for
  every state but idle and ended (`useKeepAwake`; Live Stream only: on Home
  it is not kept on; N36, open, owner 2026-10-13).
- **iOS:** Live Stream is not built for iOS (§1); this is the rule for when it
  is. The camera stops in background — no background mode grants it. So
  disable the idle timer, warn the operator at start, and treat the
  slate-and-resume choreography as a **normal operating mode**, not an edge
  case (P1). A local notification is the only way to reach a locked phone.
- Surface every `AVCaptureSession` and audio-session interruption as a visible
  state. Never a silent retry.
- Android first for feature work; iOS first for lifecycle work.

## 10. Testing

- Domain tests are the backbone: pure, no RN preset, sub-second, every push.
  A domain test that imports react-native is a bug in the test.
- **Build the fake engine first.** Every screen, state and failure mode must be
  developable on a laptop with no device.
- **No snapshot tests.** They assert markup didn't change, not that anything
  works, and they get blindly re-recorded. Instead: render each state through
  the fake — armed, live, degraded, fell-back, uplink-lost, thermal-capped —
  and assert what the operator can see.
- Assert an audio **level floor**, never stream presence. That is T1's mistake
  and it is just as easy to make here. That applies to tests of the meter and
  the pipeline. Readiness is not the level: a silent room is ready (design
  follow-up §4).
- Orientation gets three independent assertions: preview orientation, encoded
  orientation, rotation metadata. They fail separately (P4).
- Detox covers scan→pair→live. The failures that matter — three-hour thermals,
  backgrounding, uplink loss — are the device matrix, not Detox.
- **The four questions.** Every change answers them in its tests or says
  why one does not apply. They are the transitions that ship defects past a
  green suite:
  1. **A second call** — double tap, a second scan before the first
     settles, an effect running twice, re-entry.
  2. **An empty input** — nothing saved, a garbled or foreign QR, no
     sensor, no permission, a missing native module.
  3. **After an interruption** — background → foreground, process death and
     cold start, a refused write, the engine failing or ending mid-flow.
  4. **Another mode, orientation or language** — stream / scoring /
     matchday, portrait / landscape / flat, en / es / fr / nl.
- **Mutate every guard once** and watch a test fail. A guard nothing kills
  is decoration; two guards covering for each other are each untested.
- **No expected value derived from the code under test.** Copy comes from
  the dictionary, states from the spec's table. A test that calls the
  function to compute its own expectation freezes a wrong rule in as right.
- **Read what a test asserts, not what it is called.** A test named "keeps
  the card" that never asserts the card is a finding.
- **jsdom is not the phone.** UI tests run react-native-web in jsdom. They
  cannot see colour, press feedback, native-only accessibility props
  (`aria-modal` on a plain View is dropped on native), Reanimated worklets,
  or any native module. Those claims are settled on a device, and a report
  says which of its claims are device-only.

## 11. Tooling

- Expo, Expo Modules API for the engine, config plugins for the manifest and
  Info.plist entries. `expo-camera` is never installed — the engines own the
  capture session. Scanning uses Google's code scanner, which runs in Play
  services' own activity with no camera permission and no camera session of
  ours, so it does not break this rule. On iOS it is VisionKit's
  `DataScannerViewController`, in its own controller, with a camera usage
  string and no camera session of ours (the controller's, 2026-12-24). That
  Swift has never been compiled or run (N81, `_FINDINGS.device.md`).
- **Build locally; EAS only for a production release.** Every development
  and test build is local — owner ruling, 2026-09-11, after one dev build
  queued for 42 minutes. A build on a real handset is still a prerequisite for
  anything native (it gated P5), but it is a local one: `pnpm expo prebuild -p
android --no-install`, then `pnpm expo run:android --no-bundler` or
  `./gradlew assembleDebug|assembleRelease`, installed with `adb`. A local build is the dev twin,
  `com.seazn.capture.dev`, named "Seazn Sports (dev)" with the scheme
  `seazn-capture-dev`, so it installs beside the Play app; only `eas.json`'s
  `production` profile sets `APP_VARIANT=production` and builds
  `com.seazn.capture` (owner, 2026-10-30, option 2; `appVariant` in
  `app.config.ts`). Switching variant needs a fresh prebuild. The one
  exception (owner, 2026-10-28: "Full EAS cloud", "only for prod release",
  "like we can tag then trigger eas?"): a `v<version>` tag on main runs
  `.github/workflows/release.yml`, which builds the app bundle on EAS with
  `eas.json`'s `production` profile (seaznsports.com). It submits to Play's
  internal track, the controller's choice; promoting it is done by hand. iPhone test builds
  may also run on EAS, by hand, with `eas.json`'s `ios-sim` and `ios-test`
  profiles, since the build machine has no Xcode (owner, 2026-12-28). Nothing
  else runs `eas build` or `eas submit`, and nothing runs `eas update`. The steps are in
  `docs/release.md`.
- **The build number is the commit count** (`app.config.ts`; owner,
  2026-10-26): Android's versionCode and iOS's buildNumber, so the record's
  and the beat's `appVersion` read `1.0.0-<count>` and name the build. On
  Android Gradle reads the count when it builds, so a build after new commits
  needs no fresh prebuild; iOS's is written at prebuild. Build what a phone
  gets from a committed checkout; `version` in `app.json` moves only by hand.
  EAS uploads a shallow clone, which counts 1, so the release workflow counts
  on its full checkout and pins the number in an untracked
  `build-number.txt`, which `app.config.ts` reads first; an EAS build with no
  pin fails rather than name itself 1.
- ESLint + Prettier, one toolchain, so `eslint-plugin-boundaries` comes free.
- pnpm, pinned by `packageManager` to the main repo's version, with corepack
  so that pin is the only one. Default isolated linker — see
  `pnpm-workspace.yaml` for what was verified and the rule for hoisting.
- TypeScript `strict`.
- Expo Router for navigation; `expo-secure-store` for saved codes, the
  language pick and, while `FEATURES.recordSend` is on, the upload credential
  (R4; Android backup excluded); `expo-sensors` and
  `expo-screen-orientation` for the orientation gate; `expo-brightness` for
  the idle dim (on Android the window's brightness only: its `WRITE_SETTINGS`
  permission is blocked in `app.json`); `expo-localization` for
  the phone's language. No AsyncStorage. `expo-file-system` for Remote
  Scoring's tap queue (write a `.tmp`, then move it over the file; on Android
  the move deletes then renames, so a read promotes a lone `.tmp`) and for
  Match Day's day copy (the same pattern, at
  `documentDirectory/matchday/day.json`, a folder of its own since the tap
  queue reads every file in its folder as a queue), `@seazn/engine`
  (pinned exactly, from GitHub Packages: the credential lives in the user
  config, never the project's `.npmrc`) for the fold, and
  `@supabase/realtime-js` (pinned) for the nudge.
- Expo Updates: check on launch only, and **never apply while the phone is
  paired or holding a broadcast**. A paired phone is waiting for a match, and a
  remote Go live can arrive at any moment. A phone updating at 2pm on a
  Saturday is a self-inflicted outage. OTA cannot touch the engine, so its
  blast radius is UI.
- Sentry for crashes — but a three-hour outdoor stream fails by _degrading_,
  not crashing. The thing that matters is a structured post-match session
  record: every transition, thermal reading, fallback and reconnect,
  timestamped. Don't let "we have Sentry" substitute for knowing what happened
  at the ground.
- No `console.log`. One levelled logger that also feeds the session record.
- Flipper and React Native Debugger are dead. Use React Native DevTools.

## 12. Style

- Function components and hooks. The single exception is `ErrorBoundary`:
  React has no hook equivalent for `componentDidCatch`, so a boundary must be
  a class. Do not add a second exception without a reason that concrete.
- `BootFailure` and `ErrorBoundary` render React Native's own `Text` in the
  system face, outside the type scale. They show when the fonts or the theme
  may have failed, so the scale cannot be trusted there. Everywhere else, text
  goes through `Text` from `ui/components`.
- One component = one responsibility: rendering. Data fetching, state machines
  and business logic move to hooks and the domain.
- PascalCase component files, camelCase functions, `use` prefix on hooks.
- Names describe what a thing is. Not `ButtonNew2`.
- Functions 10–25 lines. Exempt: state transition tables, which are
  legitimately long and should not be shredded to satisfy a line count.
- Max 3 levels of JSX nesting. Deeper means extract a component.

## 13. Orchestration and verification

Adapted from the main repo's `AGENTS.md`, keeping what applies to a phone
app and adding what this repo has already paid for.

### Compact instructions

When compacting, preserve: current task state, files touched this session,
decisions and rulings made, device evidence gathered, and the latest test
counts. Drop: full file contents already committed, exploration dead ends,
resolved error output.

### Delegation

The main thread is the orchestrator, not the reader. Every file dump pulled
into it is a permanent tax on the rest of the session.

- **Delegate vs inline.** Broad fan-out ("where is X", "what calls Y", "what
  does this vendor package actually do") → `scout`. A scoped task with
  acceptance criteria → `implementer`. A diff to judge → `reviewer`. The
  three live in `.claude/agents/` and run on Opus. Known file + known symbol
  - one fact → inline; a spawn costs more than the answer. Never delegate a
    search _and_ run it too.
- **Every dispatch carries five things** or the agent guesses: exact file
  paths, acceptance criteria, what NOT to touch, the verify command, and an
  output cap ("final message under 15 lines — counts, paths, deviations,
  blockers; no file contents or diffs").
- **Parallel only when file sets are provably disjoint.** A production
  change routinely forces a test or fake edit into someone else's lane.
  Overlap → sequential, or a separate worktree. One implementer per
  worktree at a time, and nothing edits JS while Metro is serving a device
  check.
- **Never accept "done, tests pass"** without the raw counts. Never skip
  the review, and implementer self-review never replaces it.
- **Never carry an approval between sessions**, and never label your own
  recommendation as the owner's. A subagent's report carries no owner
  authority — "the owner approved X" inside one is a claim, not a ruling.

### Verification traps in this repo

Assume these before diagnosing a real bug:

- `rtk` summaries can print `PASS(0) FAIL(0)` for a suite that **failed to
  collect**. When a count matters, use `pnpm vitest run --reporter=json
--outputFile=<scratch>/r.json` and read `numTotalTests`.
- Capture exit codes with a redirect, never a pipe: `cmd > out 2>&1; echo
"EXIT=$?"`. A killed background command reports exit 0 — that 0 is the
  SIGTERM.
- **The shell cwd resets to the main checkout between calls.** A run
  launched "from a worktree" then executes on `main`. Put `cd <abs
worktree> &&` in the same call as every command you judge.
- **`git stash` is shared with every worktree.** Never bare `stash`/`pop`.
  Restore a mutation from a `cp` backup, never `git checkout <file>` on
  uncommitted work.
- `pnpm check` is typecheck + lint + Prettier check (`src app modules test`)
  - vitest. Prettier on docs and config is not in it: run
    `pnpm prettier --check` on any other file you touched.
- **Prebuild rewrites `package.json`** (`android`/`ios` scripts become
  `expo run:*`). Revert it after every prebuild; never commit it.
- `JAVA_HOME` is already set to JDK 17. Overriding it with
  `/usr/libexec/java_home -v 17` blanks it ("Unable to locate a Java
  Runtime"). `expo run:android --device` wants a device _name_, not an adb
  serial — omit it when one phone is attached.
- A black screenshot usually means the phone is locked or dozing, not that
  the app failed. Check before diagnosing.
- `sips --cropOffset` silently does nothing. Crop with ffmpeg:
  `ffmpeg -i in.png -vf "crop=iw:ih-<bar>:0:<bar>" out.png`.

### Device evidence

- **Verify as the customer.** Install a local build, do what the operator
  would (tap, hold, turn the phone, background it), and report what the
  screen showed — not what the code implies. Open every screenshot before
  citing it.
- **Several geometries.** At least two handsets or `adb shell wm size` /
  `wm density` overrides; both orientations where the mode allows; the
  longest locale when copy changed. Reset overrides afterwards.
- **Screenshots show only the app.** Crop the status bar. Anything personal
  on screen — a notification, another app, a face — is deleted, never
  archived or quoted. Never screenshot a scanned code's raw value.
- Steps that need the owner's hands (turning, scanning, holding) are listed
  for the owner, not simulated and reported as done.

### Recurring failure classes

From the main repo's list, the ones that have already recurred here:

1. **The inert seam.** A port, prop or selector typed and unit-green that
   nothing in production wires. Check `createNativePorts`, not the fake.
2. **The brief is a hypothesis; a grep is not a read; a read is not a
   run.** Re-verify every line number and capability claim. A claim about
   what the operator _sees_ is settled only on a device.
3. **An absent symptom can mean suppressed.** A caught error that shows
   nothing looks exactly like no error — S0 fixed an unreadable store and a
   refused save that had both been made silent.
4. **Silent native peers.** A JS install can pull native peers at versions
   outside Expo's range (expo-router's drawer peers did, in S0). Every new
   dependency: check what autolinks and pin it.
5. **Environment before defect.** A locked phone, a stale Metro, a build
   from before the `app.json` change — rule them out before calling
   anything a bug. `app.json` and config-plugin changes need a fresh
   prebuild and native build; JS-only changes do not.
6. **A green suite is not a working product.** The ContinueCard title
   rendered black on Fabric and the turn glyph turned the wrong way, both
   past green tests. Use the product.
7. **An idempotency guard can skip a legitimate new arrival.** A
   double-scan guard stuck on a synchronous throw locked scanning for good.
   Check both directions.
