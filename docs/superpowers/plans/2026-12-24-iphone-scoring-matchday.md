# iPhone: Remote Scoring and Match Day — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to
> implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app offers Remote Scoring and Match Day in full where there is no capture engine
(iPhone), names Live Stream as coming soon, and hides Live Stream's settings.

**Architecture:** One read-only fact in `Ports`, `capabilities.liveStream`, derived from the engine
wired for the process. `builtModes(capabilities)` replaces the `BUILT_MODES` constant and wakes the
existing coming-soon path; Settings and the stream routes read the same fact. iOS gets a VisionKit
scanner behind the existing scanner port.

**Tech Stack:** Expo SDK 58, React Native 0.88, TypeScript strict, vitest (react-native-web in
jsdom), Expo Modules API (Swift).

**Spec:** `docs/specs/2026-12-24-iphone-scoring-matchday-design.md`

## Global Constraints

- Android's behaviour, screens, strings and existing tests' meaning do not change.
- No `Platform.OS` in `src/ui`, `src/domain` or `app/`. The capability is never read from it.
- No new dependency. `expo-camera` is never installed.
- Exactly one new string key, `scanner.denied`, in en, es, fr, nl. en: "Allow camera access in
  your iPhone's Settings to scan a code."
- Test ports default to `liveStream: true`.
- House rules in `AGENTS.md` hold: no barrels, `type` in domain, tokens only, no snapshot tests, no
  expected value derived from the code under test, mutate each guard once.
- Verify locally with scoped typecheck and the touched test files only; lint, Prettier and the
  full suite run once at the end of each task (`pnpm check`).
- Every command is run as `cd /Users/ashokhein/github/seazn.club.capture-iphone && …` in the same
  call. Test counts are read from `pnpm vitest run <files> --reporter=json --outputFile=<scratch>`.
- Nothing is pushed. Commits are local, on `feat/iphone-scoring-matchday`.

## Review Focus

1. A stream code saved by an earlier run with `liveStream: true` (a dev build that wired the fake,
   then did not): Home must not show a Continue card that opens a dead viewfinder. Task 1 tests it.
2. A stream link arriving while Home's coming-soon panel is already open (a second call): one
   panel, nothing saved. Task 1.
3. `/stream` or `/stream/settings` reached directly (a stale route after relaunch): lands Home, no
   loop with the reopen gate. Task 2.
4. Settings in landscape on a 640 × 360 window with the section hidden: one column, nothing clipped,
   Licences reachable. Task 2.
5. A scan started twice, and a permission denied then granted in iOS Settings and the app
   foregrounded: the next scan opens. Task 4 (Swift, uncompiled: recorded as device-unproven).

---

### Task 1: The capability, built modes, and Home

**Files:**

- Create: `src/domain/mode/capabilities.ts`, `src/domain/mode/capabilities.test.ts`
- Modify: `src/domain/mode/scanOutcome.ts` (+ its test), `src/hooks/engineWiring.ts` (+ test),
  `src/hooks/usePorts.ts` (`ProcessPorts`), `src/hooks/nativePorts.ts`, the test ports factory
  (find it from `usePorts`' test helpers), `src/hooks/useHome.ts`, `src/ui/screens/HomeScreen.tsx`,
  `src/ui/components/Tile.tsx` (+ tests)
- Test: `src/ui/screens/HomeScreen.iphone.test.tsx` (new file; `HomeScreen.test.tsx` is past the
  line limit, do not grow it)

**Interfaces — Produces:**

```ts
// src/domain/mode/capabilities.ts
export type Capabilities = { readonly liveStream: boolean };
export const ALL_CAPABILITIES: Capabilities; // { liveStream: true }
export function builtModes(capabilities: Capabilities): readonly Mode[];
// ['stream','scoring','matchday'] when liveStream, else ['scoring','matchday']

// src/domain/mode/scanOutcome.ts — BUILT_MODES is deleted
export function scanOutcome(tapped: Mode, recognition: Recognition, built: readonly Mode[]): ScanOutcome;

// src/hooks/engineWiring.ts — WiredEngine gains
readonly liveStream: boolean; // false only for the absent engine; true for native and the fake

// ProcessPorts gains
readonly capabilities: Capabilities;
```

- [ ] Domain tests first: `builtModes` for both values; `scanOutcome` with `built` lacking
      `stream`: a stream code and a court code → `comingSoon` with `mode: 'stream'`, whatever tile
      was tapped; a scoring code and a day code unchanged; an expired stream code → `expired`;
      foreign → `foreign`. Watch them fail, implement, pass.
- [ ] `chooseEngine` test: absent → `liveStream: false`; native → true; dev + fake flag with no
      native → true. Implement; `createNativePorts` sets `capabilities: { liveStream:
wired.liveStream }`.
- [ ] `Tile`: when `available` is false the last line is `t('home.tile.comingSoon')`, in place of
      `hint ?? t(MODE_HINT[mode])`. Test in four languages from the dictionaries.
- [ ] `HomeScreen`/`useHome`: `ModeTiles` gets `available` from `builtModes(capabilities)`;
      `useHome` passes the same list to `scanOutcome`. No other Home change.
- [ ] `HomeScreen.iphone.test.tsx`, ports with `liveStream: false`: the Live Stream tile is a
      disabled button reading "Coming soon" and a press opens no scanner; a stream scan from the
      Scoring tile shows the panel "This is a Live Stream code" / "Live Stream is coming soon."
      and the mode store has no `code.stream` and the engine got no `pair`; a parked stream link
      does the same; a second parked link while the panel is open leaves one panel; with a stream
      code already in the store (Review Focus 1) Home shows no Continue card. If the last one
      needs a guard, put it where Home's view is derived, from `builtModes`, and say so in the
      report. The same file asserts, with `liveStream: true`, that the tile is enabled and
      "Coming soon" is absent.
- [ ] Mutate each new guard once (the `Tile` hint, `available`, the `built` argument); each must
      fail a test. Restore from a `cp` backup.
- [ ] `pnpm check`; commit `feat(iphone): a capability decides whether Live Stream is offered`.

### Task 2: Settings, licences, the stream routes, and the `denied` reason

**Files:**

- Modify: `src/ui/screens/AppSettingsScreen.tsx` (+ new `AppSettingsScreen.iphone.test.tsx`),
  `src/ui/licences.ts`, `src/ui/components/LicencesRow.tsx` (+ tests), `app/stream/_layout.tsx`
  or the reopen gate (builder's choice, one place), `modules/code-scanner/src/CodeScannerPort.ts`,
  `fakeCodeScanner.ts`, `toScanResult.ts` (+ tests), `src/hooks/useHome.ts` (`SCANNER_MESSAGE`),
  `src/i18n/{en,es,fr,nl}.json`, any fit test that sweeps status strings

**Interfaces — Consumes:** `usePorts().capabilities` (Task 1). **Produces:**

```ts
export type ScanUnavailableReason = 'noPlayServices' | 'installing' | 'failed' | 'denied';
// licences.ts: each entry gains `readonly captureOnly: boolean`; libsrt and StreamPack are true
export function licencesFor(capabilities: Capabilities): typeof LICENCES;
```

- [ ] Settings with `liveStream: false`: no Live Stream heading, none of its rows, no
      refused-save line, no Send record row (even with `recordSend`), Licences as the last row of
      General, one scrolling column in portrait and in landscape (no `app-settings-halves`). With
      `true`: today's screen, unchanged, both layouts. Tests first.
- [ ] Licences: with `liveStream: false` the list is React Native and Expo only and the libsrt
      source link is not drawn.
- [ ] `app/stream/*` with `liveStream: false` redirects to Home; test that it settles on `/` and
      does not navigate again (Review Focus 3).
- [ ] `denied`: the word in the port, the fake and `toScanResult`; `scanner.denied` in four
      languages (en as in Global Constraints; es/fr/nl in the house voice); Home's status line
      shows it. Add the key to whatever fit or sweep test lists scanner strings.
- [ ] Review Focus 4 as a test at 640 × 360.
- [ ] Mutate each guard once. `pnpm check`. Commit
      `feat(iphone): Settings and the stream routes follow the capability`.

### Task 3: A way back on every Remote Scoring and Match Day screen

**Files:** found by the audit; expected under `src/ui/screens/` and `src/ui/components/`.

- [ ] Audit: list every screen, sheet and overlay reachable in Remote Scoring, Match Day and Home
      (code panel, other-mode sheet), and for each the on-screen control that leaves it, with
      `file:line`. Write the table into the spec as §5.5a.
- [ ] For each with none: add one in the app's own style (the existing header's back or the
      sheet's existing close pattern), with a test that pressing it leaves. If the audit finds
      none missing, the task is the table and nothing else.
- [ ] `pnpm check`. Commit `feat(iphone): every scoring and Match Day screen has a way back`.

### Task 4: The iOS scanner and iOS config (uncompiled)

**Files:**

- Modify: `modules/code-scanner/ios/CodeScannerModule.swift`, `CodeScanner.podspec` if VisionKit
  needs naming, `app.config.ts` (+ its test), `app.json` only if a static key is needed

**Interfaces — Produces:**

```ts
// app.config.ts
export function associatedDomains(env: string | undefined): string[];
// `applinks:${host}` for each of seaznHosts(env), same order
```

- [ ] `app.config.ts`: `ios.associatedDomains` from `associatedDomains(EXPO_PUBLIC_SEAZN_ENV)`;
      `ios.infoPlist.NSCameraUsageDescription` = "Scan a Seazn code to score a match."; no
      microphone key. Tests beside the existing `appLinkFilters` tests, hosts copied from them.
- [ ] Swift, per spec §5.3: `DataScannerViewController`, QR only, full-screen modal with Cancel;
      `scanned` with the payload string, `cancelled`, `unavailable` `failed` (not supported or
      start threw) or `denied` (authorisation denied or restricted; `notDetermined` asks first);
      a second `scan` while one is up resolves `cancelled`; all UI on the main actor; `prepare`
      stays a no-op. The result dictionaries match what `toScanResult.ts` reads.
- [ ] No Xcode on this machine: the Swift is not compiled. Say so in the commit body and add a
      line to `_FINDINGS.device.md` under a new ID: iOS scanner written, uncompiled, device-unproven.
- [ ] `pnpm check`. Commit `feat(iphone): a VisionKit scanner and iOS link config (uncompiled)`.

### Task 5: The house rules

**Files:** `AGENTS.md`

- [ ] §1: where there is no capture engine (iPhone today) the app offers Remote Scoring and Match
      Day, and Live Stream's tile reads "Coming soon" (owner, 2026-12-24). §3: `capabilities` in
      `Ports`, `builtModes`. §6: the app's Settings without the Live Stream section; the `denied`
      line. §9: the iOS bullets describe a Live Stream not yet built. §11: iOS scanner is VisionKit.
      Mark controller's calls as the controller's, as the spec does. Cite the spec; do not restate it.
- [ ] `pnpm prettier --check AGENTS.md docs/specs/2026-12-24-iphone-scoring-matchday-design.md`.
      Commit `docs(iphone): the rules for a phone with no capture engine`.

## Not in this plan

`release.yml` and `eas.json` iOS wiring, the Simulator and BrowserStack rounds, the web's
association file and review demo codes, the mockup. Each needs Xcode, an Apple membership or
another repo. Also `docs/release.md` and AGENTS §11's TestFlight text (spec §9), unwritten because the
release wiring they describe is unbuilt.
