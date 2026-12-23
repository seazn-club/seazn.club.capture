# S2-8 — Remote Scoring, field hockey and ice hockey: design

Status: **approved by the owner, 2026-12-22** ("yes").

The owner asked for the remaining sports' scoring pads (2026-12-22: "implement remaining scoring screen for sports in
mobile app?"), confirmed the full set, put field hockey first ("Field hockey first") and added ice hockey to the same
design ("and Ice hockey"). Carrom and generic follow, each with a design of its own.

This design argues from the S2 design (`2026-11-01-s2-remote-scoring-design.md`) and the football design
(`2026-11-07-s2-5-football-design.md`), whose rulings hold here unless a line says otherwise. Rulings continue at 280.
Facts were read from `@seazn-club/seazn-engine` 12.1.0 as installed and from seazn.club `origin/main` on 2026-12-22;
nothing here has been run on a phone or on staging yet.

## 1. Intent

A volunteer at a hockey pitch or a rink scores one match on their own phone: scan the match's scoring link, check it is
the right match, start it, run the clock, and record goals, cards or penalties, and the shoot-out. The pad counts
suspensions down and says how many players each team has. The console, the scorebug, the hall TV and the browser pad see
the same match.

Today a code for either sport shows "Not on the phone yet" and sends the scorer to the browser. The owner wants every
sport the engine has on the phone.

**Success:** a full field hockey match and a full ice hockey match on staging, each scored on the owner's phone from the
start to the organiser's final, with the console agreeing event for event (§9).

## 2. Goals, non-goals, anti-goals

**Goals**

- Both sports in every format the organiser can set, read from the fixture's config, never from a format's name:
  quarters, periods or halves, any length, sudden-death or fixed overtime, shoot-out or none, the youth and recreational
  penalty lists, and a class the organiser added.
- One clock shared with every screen, on the ledger's own `hockey.clock` and `icehockey.clock` events. The web's two pads
  already share theirs (`skins/period-shared.ts` `buildClock`, `shared: true`), so no web change is planned.
- Goals, suspensions, early release, set pieces, shots, period ends and shoot-out attempts, with players when there is a
  team sheet and the team alone when there is none.
- One implementation of what the two sports share, and one of the clock all three timed sports share (§7).

**Non-goals**

- **No line changes and no goalkeeper changes** (ruling 285).
- **No "injured, no replacement"** (`core.lineup.retirement`). It is the console's.
- **No forfeit, settle or abandon.** The organiser's, as in every sport (AGENTS §1). The pad names one when it arrives.
- **No timer for a field hockey shoot-out attempt** (the 8 s). The umpire times it.
- **No engine or web change.** A gap the build finds is raised before phone work depends on it.

**Anti-goals**

- A suspension the phone ends by itself. It draws the countdown and writes nothing when it reaches zero: the engine
  releases a stamped suspension at the next stamped event or period end.
- A hockey rule written on the phone: period names, class lists, a class's minutes, strength, whose attempt is next and the official score are all the
  engine's. The one exception is a period's length, which the engine keeps private (§6.1).
- `if hockey` in a shared file. A shared part takes facts; each sport supplies them.
- A football pad that behaves differently after its clock moves to a shared file.

## 3. Approaches

|       | Approach                                                                                                                                                                                                                                                       | Trade-off                                                                                                                                          |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A** | **Picked by the owner, 2026-12-22 ("A").** One shared hockey core, two pads. The clock moves out of football's files into a shared one; goals, suspensions and the shoot-out are written once for the pair; each sport has its own small module set and screen | One place to fix a clock or a suspension bug. Ice hockey costs little after field hockey. Football's clock is touched, so football is tested again |
| B     | Two pads, each copied from football                                                                                                                                                                                                                            | Football stays untouched, but every clock or suspension fix is made three times                                                                    |
| —     | One hockey screen that switches by sport                                                                                                                                                                                                                       | Ruled out before the choice: S2 ruling 38 is one pad per sport                                                                                     |

## 4. Rulings (S2-8)

All _the controller's_ unless marked, open to the owner's correction. Rulings 281 to 286 were put to the owner in the
message that offered A and B, and the answer was "A" with no correction.

| #   | Ruling                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 280 | **The owner's.** Approach A (§3); field hockey is built first, then ice hockey, in one design.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 281 | The layout is the football pad's (rulings 105 and 130 to 138, the owner's): clock hero on top, two team columns, tools row. Under the clock, one line says the players each team has ("11 v 10").                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 282 | **Goal, field hockey:** kind, then player. The kind is required (the engine refuses a goal without one, `GOAL_KIND_REQUIRED`): Field goal, Penalty corner, Penalty stroke, Own goal. No assists. **Goal, ice hockey:** player, then up to two assists. The kind is optional: a row of toggles on the player step, none chosen by default (Power play, Short-handed, Penalty shot); Own goal is a row in the player list. Both sports have an Empty net toggle on the player step.                                                                                                                                    |
| 283 | **Suspensions count down by themselves**, from the class's minutes or the minutes the official gave. A permanent one shows no time. In ice hockey a goal against ends the running minor with the least time left, by the engine's rule.                                                                                                                                                                                                                                                                                                                                                                              |
| 284 | **End of period is a 3 s hold**, as football's (ruling 160, the owner's), and its button names what it ends. It is a period-end hold of the same kind, not a new kind of hold.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 285 | **Line changes are not recorded.** They are unlimited and do not affect the score. So every player step lists the whole team sheet, starters first, then the bench, since anyone may be on. _Cost:_ if the goalkeeper changes in a match, the engine credits saves and goals against to the one who started.                                                                                                                                                                                                                                                                                                         |
| 286 | **More** holds: Penalty stroke (field hockey) or Penalty shot (ice hockey), Shot, End suspension early, Correct clock, Match details.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 287 | **Clock direction is the viewers'.** Field hockey counts up from 0:00 in each period; ice hockey counts down the time left. This is the scorebug's and the hall TV's rule (`lib/sport-clock.ts` `clockDirectionOf`). The web's own ice hockey pad counts up, so the phone will read differently from the browser pad and the same as the scorebug. Stamps are always seconds elapsed, whatever the face shows.                                                                                                                                                                                                       |
| 288 | The clock never stops, and a period never ends, by itself. A field hockey clock past its length goes on counting; an ice hockey clock stays at 0:00 while the stamp goes on. A period clock stops only by Pause or by the period's end.                                                                                                                                                                                                                                                                                                                                                                              |
| 289 | **Corner on the field hockey column** records a penalty corner awarded: one tap, no sheet, no outcome (`hockey.set_piece {by, kind: 'pc'}`). It is common and quick. A corner's goal is recorded by Goal, kind Penalty corner. More offers no corner in field hockey, only strokes, because every set piece event counts as one more awarded and nothing amends an earlier one. _Cost:_ the engine's own corner conversion figure (not shown in the table) stays at 0 for phone-scored matches; corners awarded and corner goals are both right. The ice hockey column has no third button, and Goal takes the room. |
| 290 | The Shot and Penalty stroke / Penalty shot sheets offer **Scored**, as the web does, and picking it shows one line: "This adds no goal. Tap Goal too." The engine counts goals from goal events alone, but it gives a side a save percentage only when every goal it conceded also has a scored shot, and counts a stroke as converted only from this outcome. _Cost:_ a scorer who ignores the line has a goal missing, and Undo or Goal puts it right.                                                                                                                                                             |
| 291 | Suspension reason is asked last and _No reason_ is first in the list, as football's card. Minutes are not asked in the main path: the confirm step shows the class's minutes with − and +, inside the engine's bounds.                                                                                                                                                                                                                                                                                                                                                                                               |
| 292 | Who serves a penalty (`servedBy`) is asked only in ice hockey, and only for a bench minor or when the scorer answered _Don't know_ or picked a goalkeeper. Otherwise the player serves it, and nothing is sent.                                                                                                                                                                                                                                                                                                                                                                                                      |
| 293 | A second green card to the same player shows the engine's hint (`summary.detail.escalate`) on the player's row: "Already has a green card". It blocks nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 294 | **A suspension given in a break is served from the start of the next period.** When the current period's clock has not been started and nothing else stands in that period, the phone stamps the suspension at 0:00 of it. Without a stamp the engine never ends it: a minor given in the interval would show 5 v 4 to the end of the match. In the shoot-out it is stamped at 0 of that phase, which the engine reads as served at once (amended below). When a scorer is not using the clock (events stand in the period, and no clock), it is sent with no time and stays until ended from More.                  |

Ruling 294, amended 2026-12-23 (ruling R24): in the shoot-out "served at once" covers only a class that leaves the team
short. A misconduct's mark stays until the match is decided or the scorer ends it from More.

## 5. How a scorer meets it

1. **Start.** Match details with the format read from the config, then Start match. Neither sport asks who starts with
   the ball: the engine has no event for it. The clock waits at the period's start; the scorer taps Start.
2. **Goal.** Tap Goal in the team's column, then the steps of ruling 282. The time is the clock's when Goal was tapped,
   not when the sheet closed.
3. **Card or penalty.** Tap it in the offending team's column, pick the class, the player, then the reason and minutes.
   The player's mark appears in the column and counts down.
4. **End of period.** Hold 3 s. The next period waits at its start, stopped. After the last period the engine decides:
   finished, overtime, or shoot-out.
5. **Overtime.** The clock runs again. In sudden death the first goal ends the match.
6. **Shoot-out.** The columns change to Scored and Missed (§6.5).
7. **Undo, History, the queue, sync, Realtime, the finished card and Home's card:** the kit's, unchanged.

## 6. The screen

`HockeyPadScreen` and `IceHockeyPadScreen`, portrait, each drawing the football pad's parts: `PadContent`, `ClockBar`,
`TeamColumn`, `KickRow`, `StepSheetView`, `ClockCorrectSheet`.

```
┌─────────────────────────────┐
│ ‹        2 – 1      ⓘ  ↺    │
│        08:42                │   field hockey: up
│        3rd quarter  [Pause] │   ice hockey: time left
│          11 v 10            │
├──────────────┬──────────────┤
│ RIVERSIDE    │ HARBOUR      │
│              │ ▮ #7   3:10  │   suspensions
│  [ GOAL 2 ]  │  [ GOAL 1 ]  │
│  [ Card   ]  │  [ Card   ]  │   ice hockey: Penalty
│  [ Corner ]  │  [ Corner ]  │   field hockey only
├──────────────┴──────────────┤
│ Goal · Riverside · #10 8:02 │  Undo
│ [Hold 3 s · End Q3]  [More] │
└─────────────────────────────┘
```

### 6.1 Clock and strength

The period's name comes from the engine's phase: Q1 to Q4, H1 and H2, P1 and on, OT, OT1 and on. The phone has words for
these and falls back to the phase itself for one it does not know. Between periods the bar shows the period to come,
stopped at its start.

The strength line is the engine's own (`summary(state).detail.strength`), read with every suspension whose countdown has
reached zero taken out of the state first. Without that, the line would say "11 v 10" until the next event, since the
engine releases lazily. In ice hockey overtime the engine's rule is different (the other team gains a skater), and this
way the phone needs no knowledge of it. The line is empty when the engine gives none.

Ice hockey's face and its Correct need each period's length. The engine's own table (`phaseLengths`) is private, so the
phone mirrors it, `periodSeconds` rule included, as football's `periodLengths` does. A test holds the mirror to the
engine by the expiry it gives a suspension that crosses each period's end.

### 6.2 Suspension marks

One mark per running suspension, in the offender's column: class colour or short word, shirt number (or the name with no
number, or nothing for a team penalty), and the time left. The soonest to end is first. A column shows at most two marks,
then "+1". Tapping a mark does nothing.

- Field hockey: green, yellow and red card shapes. Yellow and red use the pad's `cardCaution` and `cardDismissal`. Green
  needs one new token, `cardAdvisory`, for the pads' card icons and nothing else, under the same exception as red
  (AGENTS §5). Its value is the web's `--sport-advisory`, `#16a34a`.
- Ice hockey: the class in a short word ("2 min", "5 min", "Misc."); no colours, as on the web.
- Time left is measured against the clock's live reading. The engine carries what is left into the next period. Until
  that period begins the mark shows the class alone, as the web does; from its start the time left shows again. A
  suspension with no time (ruling 294) shows the class alone throughout.
- At zero the mark goes. Nothing is sent.

### 6.3 Sheets

`StepSheet`s, with Back and Cancel, the 250 ms bounce guard, and the pad armed again on close, as football's. Player rows
read `#9 Okafor`. A sheet's answers go with the tap that opened it.

| Sheet                 | Steps                                                                                                                                             | Sends                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Goal, field hockey    | Kind → Who scored? (the team's players, _Don't know_; Empty net toggle). Own goal: the **other** team's players                                   | `hockey.goal {by, kind, person?, emptyNet?, at?}`                            |
| Goal, ice hockey      | Who scored? (players, _Own goal_, _Don't know_; toggles for kind and Empty net) → First assist (_No assist_) → Second assist (_No second assist_) | `icehockey.goal {by, person?, assists?, kind?, emptyNet?, at?}`              |
| Card / Penalty        | Class → player (_Don't know_; for a bench minor the step is _Who serves it?_) → reason, with the minutes shown and adjustable                     | `*.suspension.start {by, class, person?, servedBy?, reason?, minutes?, at?}` |
| End suspension early  | One row per running suspension that is not permanent                                                                                              | `*.suspension.end {by, class, person?, at?}`                                 |
| Stroke / Penalty shot | Team → outcome (Scored, Saved, Missed, Post) → taker                                                                                              | `*.set_piece {by, kind, outcome?, person?, at?}`                             |
| Shot                  | Team → outcome (Scored, Saved, Missed, Blocked) → player                                                                                          | `*.shot {by, outcome, person?, at?}`                                         |
| Correct clock         | The kit's. Ice hockey is entered as time left and sent as time elapsed                                                                            | `*.clock {at, running}`                                                      |

- **Own goal:** `by` is the team whose player struck it, and the engine credits the other. The scorer taps Goal in the
  column of the team that **gets** the goal, as in football, so the phone sends the other team as `by` with
  `kind: 'og'`, and no assists.
- **Classes** are listed in the ladder's order (green, yellow, red; minor, bench minor, double minor, major, misconduct,
  game misconduct, match), not in the config's order: the database sorts config keys by length, which once put red first
  on the web's sheet. A class the organiser added comes last, under its own key.
- `minutes` is sent only when the scorer changed it.
- A player sent off (a red card, a game misconduct or a match penalty) is in no list for the rest of the match, as in
  football; Undo of the card brings them back. The engine would still take their goal, so this is the phone's. The one
  exception is ice hockey's own penalty step: one hit can cost a major and a game misconduct, given in either order, so a
  player sent off can still be penalised there, though never serve a penalty (ruling R33).
- Two running suspensions can share a team, class and player. The engine ends the first one that fits, and
  one with no player fits any player's. So the phone offers identical ones as one row, and a row whose event would end a
  different suspension is disabled and says which to end first ("End #7's first").

### 6.4 Tools and More

The tools row is End of period and More, as football's. End of period shows while the engine names a next period
(`summary.detail.nextAdvance`) and something stands after the start; it sends `*.period.advance {to, at}`. It always
carries `at`, 0 when the clock was never started. The label names what ends ("End Q3", "Full time", "End overtime").

**Suspensions outside play:** the engine takes one before the first whistle and during the shoot-out. In a break the
column's button works and the time is served from the next period's start (ruling 294). During the shoot-out it is in
More, as football's card is (ruling 156).

### 6.5 Shoot-out

As football's: Scored and Missed under each name, live only in the column the engine says is next
(`summary.detail.shootoutNext`; both columns while it names none, before the first attempt), then _Who took it?_, with a row of ●/○ per team. The sheet has a **Retake** row (a foul
by the defender), sent as `{by, scored: false, void: true}`; a retake keeps its team's turn, and is not drawn as a miss.
Attempts carry no time. The score reads "2 (3)".

The official score is the engine's (`summary.perSide`), never the phone's sum of goals: an ice hockey shoot-out win adds
one goal to the winner. Home's finished card reads the same: "3–2 (3–2)".

### 6.6 No team sheet

As football §6.6. Field hockey's Goal still asks the kind, and then sends. Ice hockey's Goal sends at once. A suspension
asks class and reason and names nobody. Nothing says more about it.

### 6.7 Fit

`hockeyFit.test.ts` and `iceHockeyFit.test.ts`, on the S2 pattern: 320 and 360 dp, four languages, at the least board
height football holds. Held: two 24-character names, "20:00" beside Pause, the longest period word, two marks and "+1" in
one column with both buttons at least 48 dp, every class and reason word, the longest End of period label beside More.

## 7. The app's side

**The clock moves out of football.** `footballClock.ts` holds four things: the shared anchor, reading, correction,
stamping and overtaken rules; the late-Start resync (with `footballResync.ts`); football's match time ("90+2:30"); and
football's substitution stoppage. The first two become `matchClock.ts` and `matchClockResync.ts`, which name no sport and
take what differs as facts:

- the clock event's type and the period event's type;
- the order of phases, from the match's config.

Football's match time and stoppage stay in `footballClock.ts`. The hook side splits the same way (`useFootballClock` over
a shared `useMatchClock`). This is its own commit and its own review, **before** any hockey code: football's existing
tests pass with no expected value changed, only imports moved. A football test that needs a new expectation means the move
is wrong.

**The pair's core** is `period*.ts` in `src/domain/scoring/`, as `setBased*.ts` is for the set sports: the fold, events,
history, sheets, suspension marks, shoot-out and rules rows. It takes a `PeriodSport` of facts:

- the engine module and its pad rules (`hockeyPadRules`, `icehockeyPadRules`);
- the event types;
- the class ladder and how a class is drawn;
- the clock's direction;
- the column's third button, if any;
- the goal sheet's shape (kind first, or player first);
- the dictionary's prefix.

**Each sport's own files:** `hockey*.ts` and `iceHockey*.ts` (sport facts, types, the `ScoringSport`), a screen, a match
screen and hooks each, a row in `sports.ts` and in `scoringScreens.ts`. The keys are the engine's, `hockey` and
`icehockey`; epochs come from `foldEpochOf`.

**Also:**

- `SPORT_MODULES` and `SPORT_OWN_FILES` gain both sports, both casings. `**/*hockey*` also matches ice hockey's files, so
  a second rule keeps each hockey's files from importing the other's.
- `teamSheetOf` builds the line-ups; it already serves cricket and football.
- Five test files use `hockey` as the sport the phone cannot score. They move to `carrom`.
- `scoring.hockey.*` and `scoring.iceHockey.*` in en, es, fr, nl, in the house voice. English says "Card" for field hockey
  and "Penalty" for ice hockey.
- A fake pad per sport, and one ledger fixture per sport.
- AGENTS.md §1, §3, §5 (the new token) and §6 (period-end holds) are updated in the same PR.
- Files stay under 500 lines where they can, and never pass 1,500.

**Privacy.** No player's name reaches the record, as in every sport.

## 8. Tests

As every sport: fold, events, history, sheets, screens, fit, the four questions, and each guard mutated once. The ones
this design turns on:

1. Football unchanged after the clock's move (§7).
2. Each append judged by the real engine through the fake server, with a whole match replayed through the real hook for
   each sport before its screen is built. Field hockey's has a stroke goal, a yellow card across a quarter's end and a
   shoot-out with a retake. Ice hockey's has a power-play goal that ends a minor, a double minor, overtime at 4 v 3 and a
   shoot-out win.
3. Time left at the edges: exactly zero; paused; corrected backwards; a carry into the next period; a suspension with no time; one given
   in a break; two that end together; a nameless one beside a named one of the same class.
4. Another phone's Pause, Correct and period end arriving while this phone has taps waiting.
5. A youth, a recreational and a two-half config, and a class the phone has no words for.
6. An ice hockey Correct entered as time left is stamped as time elapsed, in a period and in overtime.

## 9. Exit bar

On the owner's phone, against staging, each with build, commit and Pass, Partly or Fail. Both sports in one round (owner,
2026-11-24: fix, then one device round). Fixtures with team sheets and shirt numbers are made first.

1. Field hockey with a shoot-out format, start to the organiser's final: every goal kind, a green, a yellow and a red, a
   corner, an early release, a shoot-out with a retake. The console agrees.
2. Ice hockey the same way: a goal with two assists, a power-play goal that ends a minor, a bench minor, a misconduct,
   overtime, a shoot-out. The console agrees, the winner's extra goal included.
3. The clock beside the scorebug, both sports: same direction, within a second, after a Pause from the browser pad and
   after a Correct from the phone.
4. Flight mode for two minutes of play, the app killed and reopened: nothing lost, the clock right on every screen.
5. A match with no team sheet, each sport, one goal and one suspension.
6. A football half with a Pause, a Correct and a sub: as before the clock's move.
7. The longest names in French and Dutch, at 320 dp wide and at the phone's own size.
8. The fold's time on Hermes for a long ice hockey match.

## 10. Build order

1. The clock's move, football only (§7).
2. The pair's core and field hockey's domain, with its replay.
3. Field hockey's screen.
4. Ice hockey's domain, with its replay, then its screen.
5. Whole-branch review, then the device round (§9).

One branch, `feat/s2-8-hockey`, and one PR.

## 11. Left to the builder

File splits inside §7's names, function names, exact copy, the fakes' shape, how the column divides its height, and the
order of reasons in the list (the engine's order unless a fit says otherwise).
