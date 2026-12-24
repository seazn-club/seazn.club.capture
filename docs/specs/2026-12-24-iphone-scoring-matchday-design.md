# iPhone: Remote Scoring and Match Day — design

Date: 2026-12-24. Status: built 2026-12-24 on
`feat/iphone-scoring-matchday` under the owner's "if all ok, then start the Build"; awaiting the owner's
read. Pushed as draft PR #105, CI green on `4ef9e21b`.

Owner's words (2026-12-24): "Design iPhone App for Scoring and MatchDay alone, say LiveStreaming
but coming soon, also relvant setting hide it for now"; "Apply rec"; "I don't have iPHone for nw";
"Want to have similar exp from Andriod". Every decision marked **(controller)** is the controller's
recommendation applied under "Apply rec", not a ruling the owner made item by item. The owner may
overturn any of them.

## 1. Intent

Ship the same app on iPhone with the two modes that are pure JavaScript, Remote Scoring and Match
Day, working in full. Live Stream is named on Home as coming, and does nothing. Nothing of Live
Stream is built for iOS here: no capture engine, no viewfinder, no background work.

Why the split is cheap: Remote Scoring and Match Day never touch native capture (AGENTS §2). Their
state is a fold of the web's ledger; their ports are plain `fetch`, a file queue, the secure store
and Realtime. The capture engine is Android only (`modules/capture-engine/expo-module.config.json`),
and JS already has `absentCaptureEngine.ts` for a build with no native module.

## 2. Goals, non-goals, anti-goals

Goals

- **The iPhone app is the Android app** (owner: "similar exp from Andriod"): the same Home, tile
  order, pads, Match Day list, holds, words and theme. No iOS-style redesign, tab bar or native
  navigation chrome. The only differences are the ones in §5.6.
- An iPhone scans a scoring code or a day code and scores, with every sport's pad.
- A tapped `https://<host>/app/score#…` or `/app/day#…` link opens the app on iPhone.
- Home shows three tiles in the same order; Live Stream reads "Coming soon" and cannot be pressed.
- Settings on iPhone shows nothing that belongs to Live Stream.
- Android is unchanged, but for two deliberate additions, both in §5.5a's rows marked "Added": a visible way out on
  the sheets over the pad that had none, and Close on Home's settled panels, which closed only by the dim or Back
  **(controller, 2026-12-24)**.
- The build is fit for App Store review, reached through TestFlight first **(controller)**.

Non-goals

- Live Stream on iOS in any part: engine, preview, a microphone permission, background modes, the
  screen-lock warning of AGENTS §9.
- iPad (`supportsTablet` stays false). Push alerts (still deferred, AGENTS §1).
- A second pad, queue or sync. No sport is redrawn for iOS.
- A record that outlives the process on iOS (§5.2, backlog).

Anti-goals

- A `Platform.OS` check inside a screen, component or domain file.
- A stream code that pairs, or appears to pair, on an iPhone.
- A fourth mode, or an iOS-only screen.
- Any Android test, string or layout changing as a side effect.
- A claim that the scanner works made from the Simulator (§7).

## 3. Constraints found in the repo

1. **The scanner is a stub on iOS.** `modules/code-scanner/ios/CodeScannerModule.swift` resolves
   `{outcome: 'unavailable', reason: 'failed'}`. Both modes are unlocked by a QR, so this is the main
   native work.
2. **`expo-camera` is never installed** (AGENTS §11).
3. **Screens reach native only through ports** (AGENTS §3). What an iPhone cannot do must arrive as
   a port fact.
4. **A "coming soon" path already exists and is dormant.** `BUILT_MODES` in
   `src/domain/mode/scanOutcome.ts` lists all three modes; `HomeScreen`'s `ModeTiles` passes
   `available={BUILT_MODES.includes(mode)}` to `Tile`; a code for an unbuilt mode gives the
   `comingSoon` outcome and the panel "This is a Live Stream code" / "Live Stream is coming soon."
   (`panel.comingSoon.*`). `home.tile.comingSoon` = "Coming soon" is in all four dictionaries but
   no source file uses it: `Tile` draws `hint ?? t(MODE_HINT[mode])` whatever `available` is
   (`Tile.tsx`), so an unavailable Live Stream tile would today say "Scan the stream code from the
   match page", and two tests assert "Coming soon" is absent (`HomeScreen.scoringTile.test.tsx`,
   `HomeScreen.test.tsx`). The design revives the path and fixes the tile (§5.2a).
5. **The app's Settings puts three things inside the Live Stream section**: its rows, the refused
   save line and the Licences row (`AppSettingsScreen.tsx`, `StreamSection`). In landscape the
   screen is two halves, General left and that section right. `LicencesRow` also draws the libsrt
   source link outside the `LICENCES` list.
6. **The battery row is already Android only.** With no native record file (iOS), Share record is
   the JS ring alone, which lives in memory for the process (AGENTS §6).
7. **App links vary by environment host, not by variant**: `appLinkFilters(EXPO_PUBLIC_SEAZN_ENV)`
   in `app.config.ts`.
8. **Apple review, Guideline 2.1**, rejects visible features that do not work, and needs a way into
   an app that opens only by scanning a code (§5.7).
9. **The root stack and Live Stream's stack already set `gestureEnabled: false`**
   (`app/_layout.tsx`, `app/stream/_layout.tsx`), so iOS's edge-swipe back is off everywhere.
10. **The scanner port has three `unavailable` reasons**, `noPlayServices`, `installing`, `failed`;
    `failed` reads "The code scanner didn't open. Try again." None is true of a denied camera
    permission, where trying again never helps.
11. **Builds are local; EAS only for a production release** (AGENTS §11). There is no `ios/` project,
    no iOS job in `release.yml`, no iOS block in `eas.json`'s `production` profile.
12. **This Mac has no Xcode** (command line tools only), and the owner has no iPhone for now.
13. The checkout this was written in, `spike/browserstack-rack`, holds uncommitted spike code in
    `useIncomingLink.ts` and `nativePorts.ts`. The build starts from `main`.

## 4. Approaches

**A. One app, one capability fact (chosen, controller).** A read-only fact in `Ports`,
`capabilities: { liveStream: boolean }`. `BUILT_MODES` stops being a constant and becomes a pure
function of it, which wakes the existing coming-soon path (§3 item 4); Settings reads the same fact.
Trade-off: one more port field, and each place that offers Live Stream must be gated (§5.2). Gain:
one binary shape, testable on the laptop with the fake, no new copy, and turning Live Stream on for
iOS later is flipping the fact where the engine arrives.

**B. `Platform.OS` checks where needed.** Fewest lines. Rejected: breaks the port rule, cannot be
tested in jsdom without mocking the platform, scatters the decision.

**C. A build-time flag, `FEATURES.liveStream`.** Rejected: a flag is per build, not per platform,
and states a product choice where the truth is a device capability.

**D. A separate iOS app or variant.** Rejected: a second Home and Settings to keep in step.

## 5. Design

### 5.1 The capability fact

- `Capabilities = { readonly liveStream: boolean }`, a type in `src/domain/mode/` (pure).
- `createNativePorts` sets `liveStream` to "the engine wired for this process is not the absent
  one". A development build that wires the fake engine therefore reads `true`, on either platform,
  which is what a developer wants from the fake. It is never read from `Platform.OS`.
- `builtModes(capabilities)` replaces the `BUILT_MODES` constant: all three when `liveStream`,
  else scoring and Match Day. `scanOutcome` and `ModeTiles` take it.
- Test ports default to `liveStream: true`, so existing tests keep their meaning.
- The fact never ticks, so it may sit in `Ports` (AGENTS §8).

### 5.2 Where Live Stream is offered, and what each does when `liveStream` is false

| Place                                | Today                                     | With `liveStream: false`                                                                                                                  |
| ------------------------------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Home, Live Stream tile               | Opens the scanner                         | `available={false}`: not pressable, hint line "Coming soon" (§5.2a)                                                                       |
| Scan of a stream or court code       | Pairs                                     | Existing `comingSoon` panel; nothing saved, nothing sent to native                                                                        |
| Open in app, `/app/stream#…`         | Parks the link for Home                   | Home handles it as a scan result, so the same panel; `link-opened` still recorded, token never                                            |
| Scan of an expired stream code       | "Expired"                                 | Unchanged: it is expired, and saying so is true **(controller)**                                                                          |
| Home, Continue card for a stream     | Shown when a code is saved                | Never shown: no stream code can be saved                                                                                                  |
| Reopen gate, remote Go live          | Moves to Live Stream                      | Inert: the absent engine never arms                                                                                                       |
| `app/stream/*` routes                | Live Stream                               | Redirect to Home                                                                                                                          |
| Settings, Live Stream section        | Rows, refused-save line, Licences         | Rows and refused-save line not rendered, nor the heading                                                                                  |
| Settings, Licences row               | Inside the Live Stream section            | Rendered at the end of General **(controller)**                                                                                           |
| Licences list (`src/ui/licences.ts`) | Four entries                              | libsrt and StreamPack are tagged capture-only and left out, and the libsrt source link with them: iOS does not ship them **(controller)** |
| Settings, battery row                | Android only                              | Already absent                                                                                                                            |
| Settings, Send record to Seazn       | Needs the stream code's upload credential | Not rendered: no credential can exist                                                                                                     |
| Settings, Share record               | Native's file merged with the JS ring     | Kept, ring only **(controller)**                                                                                                          |

So iPhone Settings is one section, General: Language, Share record, Licences. With the Live Stream
section hidden the screen is one full-width scrolling column in both orientations, never two halves
with an empty one **(controller)**. On Android nothing moves: Licences stays where it is, and
landscape keeps its two halves.

### 5.2a The tile's hint line

`Tile` draws `t('home.tile.comingSoon')` as its last line when `available` is false, in place of the
mode's scan hint. The purpose line stays ("Film a match to YouTube."), in `ink3` as today, and the
lime edge goes, as today. Decided in `Tile`, since an unavailable tile with a "scan this" hint is
wrong for any mode. The two tests that assert "Coming soon" is absent keep asserting it for
`liveStream: true`.

Share record on iPhone holds only what this run of the app logged; iOS killing the app empties it.
Accepted for now **(controller)**; a record file written from JS for scoring is backlog, not here.

### 5.2b Update, with no App Store record

A match that needs a newer app offers Update and "Score in the browser". Update opened Google Play on every platform,
which on an iPhone opens a page that updates nothing. `Ports` carries `storePage`: the Play page on Android, null on iOS
until the app has an App Store record **(controller, 2026-12-24)**. Where it is null, the pad's update banner and the
outdated state's card draw no Update, and "Score in the browser" is the primary (N82).

### 5.3 The iOS scanner

- `CodeScannerModule.swift` presents VisionKit's `DataScannerViewController` (what the stub's own
  comment names), QR only, full-screen modal with a Cancel button, one result then dismiss. Same
  port and result shapes as Android (`toScanResult.ts`); JS does not change.
- A read → `scanned`; Cancel or swipe down → `cancelled`; a failed start → `unavailable`, `failed`;
  `isSupported` false (a phone older than the A12 chip) → `unavailable`, `noPlayServices`, whose line
  is the true one there (the controller's ruling, 2026-12-24; N81).
- Camera permission denied or restricted → `unavailable` with a new reason, `denied`
  **(controller)**: one word added to `ScanUnavailableReason`, the fake, `toScanResult` and
  `SCANNER_MESSAGE`, and one string, `scanner.denied`, in four languages: "Allow camera access in
  your iPhone's Settings to scan a code." It names the phone's Settings because Home's gear is called
  Settings too. Android never sends it. The line does not open Settings itself: that
  would be a new control on Home, raised only if the device round shows operators stuck.
- `NSCameraUsageDescription`: "Scan a Seazn code to score a match." Set by config. No microphone
  string.
- Minimum iOS is whatever Expo SDK 58 requires, at or above VisionKit's iOS 16.
- The app going to the background with the sheet up ends the scan as `cancelled` and takes the sheet
  down **(controller)**. The sheet is inside our own app, so a link tapped elsewhere would otherwise
  wait behind the camera until it is dropped (10 s, `pendingLink.ts`).
- A second `scan` while one is presented resolves `cancelled`, never two sheets.
- `expo-camera` is not added. VisionKit runs its own capture session in its own controller; ours
  has none on iOS, so AGENTS §11 holds as it does for Play services' scanner.

### 5.4 Open in app on iOS

- Associated domains, `applinks:<host>` for each of `seaznHosts(EXPO_PUBLIC_SEAZN_ENV)`, by config,
  from the same host list as `appLinkFilters`.
- The web serves `apple-app-site-association` for `/app/*` on each host, naming the app as
  `<TeamID>.<bundle id>`: `com.seazn.capture` on the production host, `com.seazn.capture.dev` on
  staging **(controller)**. The Team ID comes from the Apple membership (§5.8). Web-repo task, §8.
- `useIncomingLink` and `+native-intent.tsx` are unchanged.

### 5.5 Back, with no system Back

Android operators lean on the system Back. iOS has none, and the edge-swipe back is already off on
every screen (§3), so a 3 s hold or a tap near the left edge is never taken by the system. That
leaves one job: every Remote Scoring and Match Day screen, sheet and overlay is audited for a
visible way out, and one is added where it is missing, in the app's own style and on both
platforms' code path (it is harmless on Android). Home's code panel and other-mode sheet are in
the audit too.

### 5.5a The audit

Every surface reachable in Remote Scoring, Match Day, Home and the app's Settings, and its on-screen way out, read from
the code on 2026-12-24. Live Stream is left out (§5.2). Paths are under `src/ui/`. "Added" marks what had none, or
only the dim, which nothing on screen names. Three were sheets over the pad's top bar that Android could still leave by
Back, to Home; the others are Home's settled panels, whose Close Android shows too. Carrom's and generic's pads
(S2-9, S2-10) were read after the rebase onto them: their surfaces are in the rows below and in the every-sport rows,
and only their reconnect question lacked a way out, which it now has.

| Surface                                                                                                      | Opens from                           | On-screen way out (label key)                                              | file:line                                                        | Had it? |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------ | -------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------- |
| Pad, every sport (card, update banner, Start screen, cricket setup and toss)                                 | Scan, link, Home card, Match Day row | Top bar back (`stream.home`, `matchday.backTo`)                            | `components/PadContent.tsx:172`                                  | Yes     |
| Match not a pad (loading, dead link, offline, unsupported)                                                   | Same                                 | Top bar back                                                               | `screens/ScoringStateScreen.tsx:52`                              | Yes     |
| Cricket setup, bowler step                                                                                   | Order step                           | Back (`scoring.cricket.setup.back`), and the top bar                       | `screens/CricketSetup.tsx:172`                                   | Yes     |
| Step sheets (cards, sanctions, subs, More, serving, breaks, goals, shots)                                    | Pad tools                            | Cancel (`scoring.sheet.cancel`), dim                                       | `components/StepSheet.tsx:98`                                    | Yes     |
| Cricket step sheets                                                                                          | Keys, More                           | Cancel, dim                                                                | `screens/CricketSheets.tsx:59`                                   | Yes     |
| Cricket over-end sheet                                                                                       | An over's last ball                  | Home or Back to court (`stream.home`, `matchday.backTo`)                   | `screens/CricketSheets.tsx:59`                                   | Added   |
| Cricket Players                                                                                              | Board tap, over-end sheet            | Close (`panel.close`), dim                                                 | `screens/CricketPlayersSheet.tsx:57`                             | Yes     |
| Cricket typed numbers                                                                                        | More                                 | Cancel, dim                                                                | `screens/CricketEntrySheet.tsx:63`                               | Yes     |
| Set score                                                                                                    | Tool                                 | Cancel, dim                                                                | `components/ScoreEntrySheet.tsx:76`                              | Yes     |
| Correct clock                                                                                                | More                                 | Cancel, dim                                                                | `components/ClockCorrectSheet.tsx:60`                            | Yes     |
| Chess How                                                                                                    | Half tap                             | Cancel, dim                                                                | `components/HowSheet.tsx:52`                                     | Yes     |
| Chess tie-break, every step                                                                                  | A drawn knockout game                | Cancel, dim                                                                | `components/TieBreakSheet.tsx:67`                                | Yes     |
| Carrom coins and an adjustment's points                                                                      | Won board, More                      | Cancel, dim                                                                | `components/NumberKeysSheet.tsx:54`                              | Yes     |
| Carrom steps (queen, More, why)                                                                              | The number keys, More                | Cancel, dim                                                                | `components/StepSheet.tsx:98`                                    | Yes     |
| Generic More and the win or loss confirm                                                                     | More, a choice                       | Cancel, dim                                                                | `components/StepSheet.tsx:98`                                    | Yes     |
| Generic typed final score                                                                                    | More                                 | Cancel, dim                                                                | `components/ScoreEntrySheet.tsx:76`                              | Yes     |
| Match details, with cricket's scorecard                                                                      | Info icon                            | Close (`panel.close`), dim                                                 | `components/MatchDetailsSheet.tsx:33`                            | Yes     |
| History                                                                                                      | History icon, send badge             | Back arrow (`panel.close`)                                                 | `components/HistoryCover.tsx:58`                                 | Yes     |
| Reconnect question, every sport                                                                              | Data returns                         | Home or Back to court; the question stands                                 | `components/AskSheet.tsx:45`                                     | Added   |
| Discard confirm                                                                                              | Reconnect question                   | Keep (`scoring.ask.confirm.keep`), dim, to the question                    | `components/DismissSheet.tsx:43`                                 | Yes     |
| Badminton ending prompt                                                                                      | A disqualification                   | Home or Back to court; the prompt stands                                   | `components/EndingPrompt.tsx:41`                                 | Added   |
| Dismiss question on a match not a pad                                                                        | Its card                             | Keep (`home.scoring.confirm.keep`), dim                                    | `components/DismissSheet.tsx:43`                                 | Yes     |
| Match Day list, loading, offline                                                                             | Home tile or card                    | Header back (`stream.home`)                                                | `screens/MatchDayScreen.tsx:132`                                 | Yes     |
| Exit question                                                                                                | ⋯ on the list                        | Stay (`matchday.exit.stay`), dim                                           | `components/ExitMatchDaySheet.tsx:41`                            | Yes     |
| Approval review                                                                                              | Banner                               | Header back (`mode.matchday`)                                              | `screens/ApprovalScreen.tsx:63`                                  | Yes     |
| Court's day                                                                                                  | Court card head                      | Header back (`mode.matchday`)                                              | `screens/CourtDayScreen.tsx:58`                                  | Yes     |
| Call screen, every step                                                                                      | Call on a free court                 | Header back (`mode.matchday`)                                              | `screens/CallScreen.tsx:66`                                      | Yes     |
| Undo call question                                                                                           | A called match                       | Keep (`matchday.call.keep`), dim; off while the request is out, as Back is | `components/UndoCallSheet.tsx:70`                                | Yes     |
| Code panel, settled (expired, foreign, newer version, a Seazn page, a refused code, no connection, unpaired) | A scan                               | Close (`panel.close`), dim                                                 | `components/CodePanel.tsx:299`                                   | Added   |
| Other-mode sheet                                                                                             | A scan                               | Close (`panel.close`), outlined under Open; dim                            | `components/CodePanel.tsx:299`                                   | Added   |
| A7 sheet                                                                                                     | A scan                               | Cancel (`sheet.unpair.cancel`), dim                                        | `components/CodePanel.tsx:296`                                   | Yes     |
| Coming-soon panel                                                                                            | A scan or a link                     | Close (`panel.close`), dim                                                 | `components/CodePanel.tsx:299`                                   | Added   |
| Not-open sheet                                                                                               | A Match Day scan                     | Close (`panel.close`), dim hides                                           | `components/CodePanel.tsx:299`                                   | Yes     |
| Home's Dismiss question                                                                                      | A card's Dismiss                     | Keep (`home.scoring.confirm.keep`), dim                                    | `components/CodePanel.tsx:294`                                   | Yes     |
| Checking panel                                                                                               | A scan                               | None on either platform: it closes by itself                               | `components/CodePanel.tsx:277`                                   | Same    |
| App Settings                                                                                                 | Home's gear                          | Header back (`stream.home`)                                                | `screens/AppSettingsScreen.tsx:50`                               | Yes     |
| Language list, licences list                                                                                 | Their rows                           | The same row again                                                         | `components/LanguageRow.tsx:41`, `components/LicencesRow.tsx:22` | Yes     |

Home has nothing to leave, and its cards are not overlays. The turn card leaves by turning the phone, on both. The
scanner is the system's own screen, with its own Cancel (§5.3).

One difference remains, with a way out in place: in tennis's Violation, Award game, Break and Set score sheets,
Android's Back steps back one step (`hooks/useTennisSheets.ts:268`), while on screen there is only Cancel, which closes
the sheet.

### 5.6 Where iPhone differs from Android, in full

| Thing             | Android               | iPhone                                                                    |
| ----------------- | --------------------- | ------------------------------------------------------------------------- |
| Scanner sheet     | Google's              | Apple's; same result                                                      |
| Camera permission | None asked            | Asked once, at the first scan                                             |
| Back              | System Back           | On-screen only (§5.5)                                                     |
| Live Stream tile  | Works                 | "Coming soon"                                                             |
| Settings          | General + Live Stream | General only, Licences in it                                              |
| Battery row       | Shown                 | Absent                                                                    |
| Share record      | File and ring         | Ring only                                                                 |
| Update button     | Opens Google Play     | Absent; Score in the browser is primary, until an App Store record exists |

### 5.7 Getting through App Review

A reviewer has no tournament and no code. Without a way in, review fails on access before it ever
looks at the tile. **(controller)**:

- A standing demo competition on production with one match whose scoring code does not expire and
  one Match Day code that is re-minted or long-lived. Web and owner task, §8.
- The review notes carry both codes twice: as an open-in-app link to tap on the review device, and
  as a QR image to scan from a second screen, with three lines on what each mode does.
- The notes say Live Stream is an Android feature not yet on iPhone.

### 5.8 Prerequisites, before anything runs on iOS

Owner's hands: an Apple Developer membership under Onryde (gives the Team ID, needed for universal
links even on a development build), the App Store Connect record for `com.seazn.capture`, an App
Store Connect API key as a repository secret, and Xcode installed on this Mac.

### 5.9 Build and release

- Development: local, `pnpm expo prebuild -p ios --no-install` then `pnpm expo run:ios`, the dev
  twin `com.seazn.capture.dev`. `ios/` is generated and not committed (builder confirms
  `.gitignore`).
- Release **(controller)**: the existing `v<version>` tag also builds iOS on EAS with the
  `production` profile and submits to TestFlight; promotion to the App Store is by hand.
  `build-number.txt` pins `buildNumber` as it pins `versionCode`.

### 5.10 Should already work; proven only on iOS

- Tap queue files (`.tmp` then move; the Android delete-then-rename branch must be harmless).
- Secure store. The iOS Keychain can outlive a deleted app, so a saved code may reappear after a
  reinstall. The builder records what happens; nothing is built for it unless it does harm, and
  then it comes back as a finding **(controller)**.
- Realtime nudge, foreground and after a background.
- Orientation gate and turn card: pads and Match Day portrait, Home follows the phone.
- Safe areas: notch, Dynamic Island and home indicator on every pad, smallest iPhone and a Max.
- The 3 s holds against iOS's edge gestures.
- Fonts.

## 6. Copy

One new string, `scanner.denied` (§5.3), in en, es, fr and nl. Everything else exists:
`home.tile.comingSoon` and `panel.comingSoon.*`.

The tile keeps its purpose line, "Film a match to YouTube.", so the operator knows what is coming.
A screen reader hears the tile as a disabled button whose text ends "Coming soon", from the hint
line of §5.2a; no separate label is added unless the device round shows VoiceOver skipping it.

**If Apple rejects the tile**, the fallback is decided now **(controller)**: Home drops the Live
Stream tile when `liveStream` is false, leaving two tiles that share the window; the panel for a
scanned stream code stays. Not built unless review asks.

## 7. Testing

Laptop (no iPhone, no Xcode)

- Domain: `builtModes` and `scanOutcome` for both capabilities and every code kind (stream, court,
  scoring, day, expired, garbled).
- UI through fake ports with `liveStream: false`: the tile is disabled and says "Coming soon" in
  four languages; a stream scan and a stream link each show the panel and save nothing; Settings is
  General only, with Licences, without Send record, the Live Stream heading or the refused-save
  line, one column in portrait and in landscape; the licence list leaves out capture-only entries
  and the libsrt link; `app/stream` redirects; a `denied` scan shows `scanner.denied`. The same with
  `true` shows today's screens.
- The Back audit (§5.5): each screen and sheet has a control that leaves it.
- Fit: the disabled tile in `homeFit`, four languages.
- Mutate each guard once.

Simulator (needs Xcode)

- Everything in §5.10 but the camera. Codes go in by link, which joins the scan path after the read.
  Whether the Simulator opens an `https` app link before the web's association file is live, or
  needs the app's own scheme, is the builder's to find.
- One badminton match and one cricket match scored in full; a Match Day code opened to a match and
  back; Exit with taps still sending; a background and return mid-queue; network off then on.

Real iPhone (BrowserStack, `docs/testing/2026-11-12-browserstack-device-matrix.md`, until the owner
has one)

- The scanner, with BrowserStack's camera image injection: a read, a Cancel, a denied permission.
- Notch and Dynamic Island on two sizes.
- Until this runs, the scanner is recorded as device-unproven, and no report says otherwise.

Android: the suite green, changed only where the screens were (§2), and one device smoke of Home and Settings.

## 8. Outside this repo

- Web: `apple-app-site-association` on each host (§5.4).
- Web and owner: the demo competition and its codes for review (§5.7).
- Web: any "get the app" copy that says Android only.

## 9. Documents to change with the build

AGENTS.md §1 (iPhone offers two modes and names the third), §3 (`Capabilities` in `Ports`), §6 (the
app's Settings on iPhone, Back on iOS), §9 (its iOS bullets describe a Live Stream not built yet),
§11 (iOS local build, TestFlight on the tag). `docs/release.md` for TestFlight and the review notes.

## 10. Left to the builder

- The Swift for presenting and dismissing the scanner.
- Whether a denied camera permission fits an existing `unavailable` reason.
- How `app/stream/*` redirects (a layout guard or the reopen gate).
- How capture-only licence entries are tagged.
- Order. Suggested: capability and its gates with tests (laptop), Back audit, scanner, links,
  Simulator round, BrowserStack round, release wiring.
