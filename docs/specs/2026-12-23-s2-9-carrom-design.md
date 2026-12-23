# S2-9 — Remote Scoring, carrom: design

Status: **approved by the owner, 2026-12-23.** The mockup (`mockups/2026-12-23-carrom-pad.html`) was approved the same
day, with the score button square. §12 holds the owner's answers to this design's five questions; where the mockup and
this text differ, this text holds.

This design argues from the S2 design (`2026-11-01-s2-remote-scoring-design.md`), whose rulings hold here unless a line
says otherwise. Rulings continue at 295. Facts were read on 2026-12-23 from `@seazn-club/seazn-engine` 12.1.0, whose
carrom fold was also run by hand for the cases marked _run_, and from seazn.club `origin/main` (`6125c76a79`). Nothing
here has been run on a phone or on staging. In the citations, `carrom.js` is the engine's `dist/sports/carrom/carrom.js`,
and `skins/` is the website's `apps/web/src/components/v2/scorepad/v3/skins/`.

## 1. Intent

An umpire or volunteer at a carrom table scores one match on their own phone: scan the match's scoring link, check it is
the right match, say who breaks first, then enter each board as it ends. The phone shows the game, the board, whose
break it is, the score and the games won. The console, the scorebug and the browser pad see the same match.

Today a carrom code shows "Not on the phone yet" and sends the scorer to the browser. There, a board starts at one of
two tiles, asks the winner (and with the queen, who covered her), and takes the coins from a − and + stepper (up to nine
taps) and a Confirm. The owner chose three taps instead (ruling 296).

**Success:** a real Club 29 match on staging, scored on the owner's phone from the first break to the organiser's final,
with the console agreeing board for board (§11).

## 2. Goals, non-goals, anti-goals

**Goals**

- Carrom, singles and doubles, in every format the organiser can set, read from the fixture's config and never from a
  format's name.
- A board in three taps, with the queen rows saying what the board will score before it is sent.
- The umpire's adjustment, with a reason.
- What the S2 runtime does for every sport, unchanged: the durable queue, sync, the reconnect question, Realtime,
  History, Undo, the send badge, Home's cards and Update needed.

**Non-goals**

- **No person on anything** (ruling 299): not who broke, who covered the queen, or who caused an adjustment.
- **No strike-by-strike entry.** The engine reserves `carrom.strike` and refuses it.
- **No forfeit, settle or abandon.** The organiser's, as in every sport (AGENTS §1). The pad names one when it arrives.
- **No recording-level control** (ruling 304).
- **No engine or web change.**

**Anti-goals**

- A carrom rule written on the phone: the queen's worth or cap, whose break it is, when a game or the match ends.
- A pad that says a board scores one number and then records another.
- Carrom conditions in a shared part. A shared part takes props; the sport decides.

## 3. Approaches

|       | Approach                                                                                             | Trade-off                                                                                                                                     |
| ----- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **A** | **Chosen (the controller's).** Carrom's own module set behind `ScoringSport`, and its own pad screen | A sport can be read, tested and changed alone. Some fold plumbing has tennis's shape, and uses the same generic helpers                       |
| B     | A "board games" core shared with the later generic sport                                             | Little in common: the generic pad is +2, +3 and +5 keys, with no boards, break or queen. A core for two unlike sports is conditions in hiding |
| C     | Carrom inside table tennis's code                                                                    | Against ruling 38: one pad per sport. Carrom is not set-based in the engine either                                                            |

## 4. Rulings (S2-9)

| #   | Whose            | Ruling                                                                                                                                                                                                                                                                                   |
| --- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 295 | The owner's      | Carrom is the next sport after the hockeys, with its own pad over the shared kit, never another sport's pad with conditions (2026-12-23).                                                                                                                                                |
| 296 | The owner's      | A board is three taps: the half of the side that won it; the coins its opponent has left, on a 0 to 9 keypad; the queen: the winner, the opponent or nobody. Chosen over the website's two tiles and a stepper (2026-12-23).                                                             |
| 297 | The owner's      | The mockup as drawn: Start asks "Who breaks first?" once; the bar; two halves side by side with the name, a Break mark and a **square** button; the last-tap line with Undo; More. The queen rows say what the board will score (2026-12-23).                                            |
| 298 | The owner's      | More holds the umpire's adjustment: add or deduct points for a side, the points, then a reason: due coins, foul, other (2026-12-23).                                                                                                                                                     |
| 299 | The owner's      | Not in this version: who broke or who covered the queen (doubles), and any person on an adjustment (2026-12-23).                                                                                                                                                                         |
| 300 | The controller's | Approach A (§3): modules `carrom*`, a row in `sports.ts` and in `scoringScreens.ts`, its own screens, and the lint lists extended.                                                                                                                                                       |
| 301 | The controller's | No carrom rule on the phone. A preview folds the would-be event through the engine and reads the result (§7.2).                                                                                                                                                                          |
| 302 | The controller's | The phone sends `carrom.toss`, `core.start`, `carrom.board.summary`, `carrom.game.adjust` and Undo's `core.void`, and nothing else.                                                                                                                                                      |
| 303 | The controller's | Undo is every pad's: this phone's own last event, the 3 s wait after each Undo, and 45 s once the match is decided (ruling 311). Undo of the start takes this phone's toss with it, as tennis's does.                                                                                    |
| 304 | The controller's | Nothing is hidden by recording level. S2 ruling 4 (the owner's: band 3 always, every sport) stands (ruling 315), and the phone could not learn a level anyway (§7.3).                                                                                                                    |
| 305 | The controller's | The points of an adjustment are picked on the coins' keypad, one key for each value the engine takes: 1 to the game's target to add, 1 to the side's score to deduct. It scrolls.                                                                                                        |
| 306 | The controller's | A sheet belongs to the board it opened on. If another scorer's event or Undo changes the match while it is open, it closes with "Not recorded — the match has moved on."                                                                                                                 |
| 307 | The controller's | Nobody covered the queen is sent by leaving `queenTo` out, as the website does. The engine reads that exactly as `null`.                                                                                                                                                                 |
| 308 | The controller's | en, es, fr and nl in the house voice, using the website's carrom words (`pad.carrom.*`): _tablero, reina, fichas_; _plateau, reine, pions_; _bord, queen, schijven_.                                                                                                                     |
| 309 | The controller's | A queen row's note sits at the right of the name, as the mockup draws it: an opt-in side note on `StepSheet`'s row, off for every other sport, with a test that their rows do not change. A fourth declared generic change (§8).                                                         |
| 310 | The controller's | A match the organiser abandoned is headed "Abandoned", read from a standing `core.abandon` in the ledger as the hockeys' `calledOff` is, never "Match drawn", also where the division shares the points and the engine's outcome is a draw. The pad treats it as ended by the organiser. |
| 311 | The owner's      | Undo stays open 45 s once the match is over, the same as every sport, not until the organiser takes the result (2026-12-23, §12 question 1).                                                                                                                                             |
| 312 | The owner's      | Match over shows the kit's "Result recorded" card, headed "Meena Arora won 2–0", in the bar's place. There is no "Match over" bar (2026-12-23, §12 question 2).                                                                                                                          |
| 313 | The owner's      | On an extra board the Break mark shows the engine's side, so the phone and the scorebug agree. Asking for the extra board's toss waits for a later engine release (2026-12-23, §12 question 3).                                                                                          |
| 314 | The owner's      | The opponent's queen row says what the board scores, "board scores 4", the same as the Nobody row, never "no points" (2026-12-23, §12 question 4).                                                                                                                                       |
| 315 | The owner's      | "Result only" is not followed on the phone: every detail is always offered, by S2 ruling 4 (2026-12-23, §12 question 5).                                                                                                                                                                 |

## 5. How a scorer meets it

1. **Start.** Match details with carrom's rules, "Who breaks first?", the two names, Start match (disabled until a name
   is picked). The phone queues the toss, then the start. If a toss already stands, for example one entered on the
   console, there is nothing to ask: Start match is ready and the breaking side carries its Break mark.
2. **Board.** Tap the winner's square, the coins, the queen. The board is recorded on the third tap, with no Confirm.
   Cancel, the dim and Back record nothing.
3. **Game won.** The halves go to 0 and 0, the winner's games go up by one, and the bar says "Game 2 · Board 1". The
   last-tap line says what ended the game. There is no pause and nothing to press.
4. **Adjustment.** More, the row, the points, the reason. The reason records it.
5. **Match won.** The result card, and the halves go quiet. The organiser finalises on the web.

## 6. The screen

`CarromPadScreen`, portrait. The frame is `PadContent`; carrom hands in its own `body`, as football does. The strip is
empty and the header has no tally, since each half carries its games won.

### 6.1 The bar

Two lines on a panel: the place in the match, large, over the format.

| When                                                | Large line                              | Small line              |
| --------------------------------------------------- | --------------------------------------- | ----------------------- |
| In play                                             | Game 2 · Board 3                        | Best of 3 · First to 29 |
| Every board of a game played, and the game is level | Game 2 · Extra board                    | Best of 3 · First to 29 |
| Best of 1                                           | Game 1 · Board 3                        | One game · First to 29  |
| Match over                                          | no bar: §6.5's card stands in its place | none (ruling 312)       |

The game and board numbers are the engine's (`carrom.position(state)`, `carrom.js:159`): the `ordinal` of each segment,
never its English label. The engine has no name for an extra board. The phone says it when the open game already holds
`cfg.maxBoards` boards: a game still open then is level (`decideGame`, `carrom.js:228`; _run_: 8–8 after 8 boards stays
open). A second extra board says the same.

### 6.2 The halves

Side by side, the first side on the left with the lime top edge, the second with the lilac.

- **Name**, two lines, then an ellipsis. Doubles partners are joined by " / ".
- **Break**, on the side whose break it is: "● Break". Its line keeps its height on both halves, so nothing moves. The
  side is the engine's `summary(state).detail.breaker`. The break alternates board by board, and each game opens with
  the other side (`breakerOf`, `carrom.js:219`). On an extra board it is still the engine's side (ruling 313). The mockup's made-up match has it on the wrong side in game 2.
- **The square**: the game score, the games won in brackets, "Won board". A screen reader hears one button: "Won board,
  Meena Arora, 8 points, 1 game".

A tap opens the coins sheet. The square is disabled when the match takes no board: under a card, or once it is over.

### 6.3 The sheets

Every sheet has a title, one line under it, its choices and Cancel. The 250 ms bounce guard holds at each step, so a
double tap on a coin key cannot also pick a queen row.

**Coins.** Title "Board to Ravi Anand"; line "How many coins has Meena Arora left?"; keys 0 to 9, five to a row. The top
key is `carromPadRules.opponentCoinsMax`, never a 9 of ours.

**Queen.** Title "Who covered the queen?"; line "Board to Ravi Anand · 4 coins left". Three rows, always in this order:

| Row                        | Note at the right                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| Ravi Anand (the winner)    | "+5 · board scores 9", or "board scores 4" when the queen adds nothing                       |
| Meena Arora (the opponent) | "board scores 4", or "+5 · board scores 9" under the house rule that gives her to the winner |
| Nobody                     | "board scores 4"                                                                             |

All three notes come from the preview (§7.2). So a winner already at the cap, a division whose queen is worth 0, two
points a coin, and the house rule each read right with no case of ours. The mockup's opponent row said "no points", but
the board still scores its coins, so it says so (ruling 314).

**More.** Title "More"; rows "Add points · Meena Arora", "Add points · Ravi Anand", "Deduct points · Meena Arora",
"Deduct points · Ravi Anand". A deduct row is greyed at 0, with "No points to take off". The engine refuses a deduction
below zero (`carrom.js:358`), and the website greys its tile the same way.

**Points.** Title: the row's words; line "How many points?"; the same keypad. To add: 1 to `carromPadRules.gameTo(cfg)`.
To deduct: 1 to the side's score in the open game. That is the engine's whole range, so no key is ever refused on the
match it was shown for. The list scrolls past the sheet's height.

**Why.** Title "Why?"; line "Add 2 points · Meena Arora"; rows "Due coins", "Foul", "Other", from
`carromPadRules.adjustReasons`. A reason with no words in our dictionary shows as "Other" and is still sent as itself.

An adjustment can win a game, or the match, as a board can (_run_: 24 points and +1 closes a game to 25). It only ever
moves the open game: the engine has no way to adjust a game already closed. That is Undo's work, or the organiser's.

### 6.4 The last-tap line and Undo

| What happened                                  | The line                                                     |
| ---------------------------------------------- | ------------------------------------------------------------ |
| Start                                          | Match started                                                |
| A board, no queen                              | Board · Ravi Anand · 4 coins · 4 points                      |
| A board whose queen scored                     | Board · Meena Arora · 3 coins + queen · 8 points             |
| A board whose queen scored nothing             | Board · Meena Arora · 3 coins, queen no points · 3 points    |
| An adjustment                                  | +2 · Meena Arora · due coins                                 |
| A deduction                                    | −1 · Ravi Anand · foul                                       |
| It won a game                                  | … · game                                                     |
| It won the match                               | … · game and match                                           |
| It closed a level game under the house rule    | … · game drawn                                               |
| The match ended without a game being won by it | … · match over                                               |
| Undo                                           | Board undone · Ravi Anand, or Adjustment undone · Ravi Anand |

One coin is "1 coin" and one point "1 point", by the kit's plural keys. The line may take three lines, as
every pad's (`layout.padLineLines`); a longer sentence is cut at its end there, and History shows it whole.

### 6.5 The match over

The kit's result card stands above the halves in the bar's place (ruling 312), headed with the result, with Undo counting
down in it for 45 s as on every pad (ruling 311).
The squares are off, keeping the last game's score and the games won.

| How it ended                                                   | The card's title                                      |
| -------------------------------------------------------------- | ----------------------------------------------------- |
| Won                                                            | Meena Arora won 2–0                                   |
| Drawn (only under the drawn-game house rule, in a table stage) | Match drawn 1–1                                       |
| Time called on a timed match                                   | the shared words: Time called · Meena Arora won 41–33 |
| The organiser's ending                                         | Walkover · Ravi Anand, Retired · …, Abandoned         |

A level game can only be closed as drawn when the config's `tieBoard` is `draw`. It then uses up one of the match's
games, so a best of 3 can end 1–0 or level (_run_). In a knockout the server puts `tieBoard: extra` into the config
before the phone reads it (`bracketDeciders`, `carrom.js:1004`), so the phone needs no knowledge of the stage. The winner
is always the engine's `outcomeOf`, never a comparison of games. Once the match is over the games won are
the engine's `summary(state).perSide` lines, which carry the games credited by a walkover (_run_: "2" and "0"). In play
that line also holds the running score ("1 (8)"), so there the games come from `detail.games`.

### 6.6 Match details, History, Home

**Rules rows** on the Start screen and in Match details:

| Label      | Value                                | Shown                               |
| ---------- | ------------------------------------ | ----------------------------------- |
| Match      | Best of 3 games, or One game         | always                              |
| Game       | First to 29                          | always                              |
| Queen      | 5 points, until 24; or No points     | always                              |
| Boards     | At most 8 a game                     | always                              |
| Coins      | 2 points each                        | only when a coin is not worth 1     |
| House rule | The queen goes to the board's winner | only when `queenFollowsBoard` is on |
| Level game | Drawn                                | only when `tieBoard` is `draw`      |

**History**: a heading per game ("Game 2"), newest first, each row in the last-tap line's words with the game's score
after it. The toss ("Meena Arora breaks first") and the start are in game 1. An undone row keeps its place, struck
through, with the score it had left.

**Home's finished card**: the games over, the first side first: "Finished · 29–17, 29–12"; a drawn game reads "20–20".
Continue, unsent taps and Close are the runtime's.

### 6.7 Fit

`carromFit.test.ts`, on the S2 pattern: 320 and 360 dp, four languages. Held: the bar's large line at its longest ("Game
3 · Extra board" and its translations), two 24-character doubles names, a two-digit score with "(1)" and the longest
"Won board" in one square, ten keys of at least 48 dp, each queen row's name beside its longest note, and the result card
above both squares.

## 7. The events, and what the engine is asked

### 7.1 What is sent

| Event                  | Payload                                                     | Left out                                   |
| ---------------------- | ----------------------------------------------------------- | ------------------------------------------ |
| `carrom.toss`          | `{firstBreak}`, an entrant's id                             | nothing: it has one field                  |
| `core.start`           | `{}`                                                        |                                            |
| `carrom.board.summary` | `{winner, opponentCoinsLeft, queenTo?}`                     | `breaker`, `queenBy` (persons, ruling 299) |
| `carrom.game.adjust`   | `{entrantId, delta, reason}`; `delta` is negative to deduct | `person`, `offendingEntrantId`             |

- **`breaker` is not needed.** It names a _person_. The breaking _side_ is worked out by the engine for every board and
  stored on it (`applyBoard`, `carrom.js:297`). The website offers the person after the tap, as an optional chip, so a
  match scored on the phone has no "Breaks", "Queens" or "Penalties" in its players' statistics. Boards won still counts.
- **The toss goes before the start**, or not at all: the engine refuses one later (`carrom.js:290`), and refuses a second.
  With none, the first side breaks. The website asks at Start only for a quick match
  (`start-match-control.tsx:62`); on a console it is a tile. The phone always asks unless a toss stands. That is read from
  the ledger's live `carrom.toss`, never from `detail.firstBreak`, which names the first side even when there was no toss.
- **`offendingEntrantId`** left out: the engine takes the offender from the sign, the side that lost points or the other
  side of a credit. This is what the website sends too.
- The epoch is `foldEpochOf('carrom')`, 5 in this engine, and never a number of ours.

### 7.2 The preview

`carromPreview` answers "what would this event do?" as the point calls do (`effectOf`, `setBasedPointCall.ts:105`): it
adds one envelope to the stream the pad is drawn from, the phone's own unsent taps included, and calls `foldMatch(carrom,
cfg, lineups, [...stream, next], { strictFromSeq: next.seq })`. The open game is `games[games.length - 1]` _before_ the
event. After it, that same game's last board holds `points` and `queenScored`: the note's two numbers. It is read from
that game and not from the last one, because a board that wins its game opens the next.

The queen's worth in the note is the row's points less the Nobody row's, and is shown only when `queenScored` is true and
that is above 0. The preview runs when the queen step opens and when the match changes, not on every render. If the
engine throws, the rows show with no note, the record gets the error's name, and the tap is still judged as any tap is.

### 7.3 Recording levels

The engine gives each event a band: the board is 0, the toss and the adjustment 1 (`CARROM_FIDELITY`, `carrom.js:576`).
On the website a band is a scorer's view choice, kept in that browser's `localStorage` per fixture and division
(`pad-host.tsx:208`). It is not stored on the server, it is not in the bootstrap, and the server does not check it. So a
"Result only" picked in a browser hides that browser's Toss and Adjustment tiles and says nothing to the phone. No sport
on the phone reads a band. Carrom follows (ruling 315).

### 7.4 The rest of the config

- **Formats.** ICF is 25 points, queen 3 until 22; Club 29 is 29, 5 and 24 (`variants`, `carrom.js:809`). They differ in
  numbers only. The phone reads the numbers and shows no format name, since the config carries none.
- **`timed`.** Set by the server on a timed americano or mexicano match. The organiser calls time; the phone offers no
  control. When it arrives, the shared `timedEndOf` reads the result: every game's points added up. The engine's own state
  still says live, so the pad must be decided by the time, not by the phase.
- **`points`** (the table's) and **`abandonPolicy`**: the organiser's. Not shown.
- **Doubles.** A pair is one entrant with two members. The names come through `namesOf`, and the lineups through the
  generic `lineupOf`. The engine's carrom fold reads only the entrant ids. Nothing else changes.

## 8. The app's side

**Carrom's own files.** Domain: `carromTypes`, `carromEngine` (config, refusal), `carromFold`, `carromEvents`,
`carromPreview`, `carromSheet` (the steps), `carromPad`, `carromRules`, `carromHistory`, `carromSport`. Hooks:
`useCarromMatch`, `useCarromSheets`. Screens: `CarromMatchScreen`, `CarromPadScreen`. A `fakeCarromPad`, a
`test/carromLedger.ts`, and `scoring.carrom.*` in four dictionaries with a section in the glossary. The engine is reached
at `@seazn/engine/sports/carrom` and `@seazn/engine/pad`, both inside `phone-subpaths.json`.

**Reused as they are:** `streamOf`, `envelopeOf`, `voidsAgain`, `undoTarget`, `timedEndOf`, `memoFold`, `PadContent` with
a `body`, `StepSheet`, `TossPicker`, the result card, `HistoryCover`, `MatchCard`.

**Generic changes, declared:**

1. **`TeamColumn`** draws a square with a score and a word (football, both hockeys). It gains an optional second line in
   the square, for "(1)". Without it nothing is drawn, so those three pads do not change. The Break mark uses the column's
   existing `rows`. Its size sums (`columnBoard.ts`) assume a clock above it, so carrom has its own sums for its bar.
2. **A new kit part, `NumberKeysSheet`**: a title, a line, a grid of numbers and Cancel. It names no sport. Only carrom
   uses it now.
3. **The toss before the start, and its Undo**, are inside `useTennisMatch.ts` (`useUndoWithToss`, `useStart`,
   `startWith`). They move, unchanged, to a shared hook, and tennis calls it. Tennis's tests pass with no expected value
   changed; one that needs a new value means the move is wrong. This is its own commit, before carrom's code.
4. **Lint**: `SPORT_MODULES` gains `**/*carrom*`; `SPORT_OWN_FILES` gains `**/*carrom*` and `**/*Carrom*`;
   `sportBoundary.test.ts` proves both.
5. **Five test files use `carrom` as the sport the phone cannot score** (`sports`, `tennisEngine`, `scoringMatchView`,
   `scoringFinish`, `scoringMatch`). They move to `generic`.

`AGENTS.md` §1 and §3 gain carrom in the same PR. No player's name reaches the record.

## 9. Left to the builder

File splits, function names, the keypad's look within the tokens, the bar's sizes, the shape of the fakes, and the es, fr
and nl wording within ruling 308 and the fit.

## 10. Testing

A whole match is replayed through the real hook and the fake server, each append judged by the real engine, before the
screen is built. Expected scores are written by hand from the rules in §7.4, never computed by the fold under test.

**The four questions (AGENTS §10):**

1. **A second call.** A double tap on the square, a coin key, a queen row and a reason: one event each. Start tapped
   twice: one toss and one start.
2. **An empty input.** A seat with no entrant; a config the schema refuses; a deduction at 0–0; a toss another scorer
   recorded first; a board with 0 coins and no queen, which scores 0 and still counts as a board.
3. **After an interruption.** The app killed between the toss and the start, and with boards unsent. Another scorer's
   board, or an Undo, landing at each step of each sheet. A second scorer entering the same board: the reconnect question
   stands before this phone's is sent.
4. **Another mode, orientation or language.** Four languages at 320 and 360 dp; doubles; Match Day opening a carrom match.

**The cases this design turns on:**

- The queen notes at one below the cap, at the cap, with the house rule, with a queen worth 0 and with 2 points a coin.
  In each case the note equals the score after the tap.
- A preview of a board that wins its game reads the closed game, not the new one.
- The break through two games and an extra board, from each side's first break.
- An extra board won, one that scores 0 and leaves the game level, and an adjustment that settles a level game.
- A drawn game, a match drawn 1–1, a match won 1–0 with two games drawn.
- An adjustment that wins a game, and the match.
- Time called, a walkover, a retirement and an abandon arriving from the console.
- Undo of each event, and of the start with its toss; the 3 s wait.
- `TeamColumn` with no second line draws what it did before.

**Mutate each guard once and watch a test fail:** the bounce guard, the sheet that closes when the match moves on, the
deduct row at 0, the toss asked only when none stands, the top key from the engine, and the decided-by-time check.

## 11. Exit bar

On the owner's phone, against staging, each with build, commit and Pass, Partly or Fail.

1. A Club 29 singles match, start to the organiser's final. The console agrees board for board, and the scorebug's
   breaking side matches the pad's on every board.
2. A board with the queen covered by the winner, by the opponent and by nobody: the note before the tap equals the score
   after it. Then one with the winner at 24 or more.
3. An ICF doubles match with long names: the names read, and History and the console agree.
4. An added and a deducted adjustment, each reason once, one of them ending a game.
5. A game level after its last board: "Extra board", then its winner.
6. A table division with drawn games on: a drawn game, and a drawn match.
7. Undo of a board, of a game's last board, of an adjustment, and of the start (the phone asks who breaks again). On the
   result, Undo closes when the card says.
8. Flight mode for three boards, the app killed and reopened: nothing lost and nothing doubled.
9. A browser scorer enters a board while the phone's queen sheet is open: the sheet closes and says so.
10. A double tap on the square, a coin key and a queen row.
11. French and Dutch at 320 dp wide and at the phone's own size: the bar, the squares and every sheet.
12. Football, one hockey and a tennis start with its Undo: as before (§8, changes 1 and 3).

## 12. Answered by the owner, 2026-12-23

The owner answered "yes" to every recommendation. Each answer is a ruling in §4.

1. **How long is Undo open once the match is over?** The mockup's note said until the organiser takes the result. Every
   other pad closes it after 45 s, by the owner's ruling of 2026-11-03. **Answer: 45 s, the same as every sport** (ruling
   311).
2. **Match over: a bar or the card?** The mockup shows a "Match over" bar. Every pad shows the "Result recorded" card,
   which holds the Undo countdown and tells the scorer what happens next. Both together would say the result twice and
   crowd the squares. **Answer: the card, headed "Meena Arora won 2–0", in the bar's place** (ruling 312).
3. **The Break mark on an extra board.** In the ICF laws a fresh toss decides who breaks an extra board. The engine has no
   event for that toss and goes on alternating, so the mark may be on the wrong side for that one board. The score is not
   affected, and the scorebug shows the same side. **Answer: show the engine's side, so the phone and the scorebug agree,
   and ask for the toss in a later engine release** (ruling 313).
4. **The opponent's queen row.** The mockup says "no points", but the board still scores its coins. **Answer: "board
   scores 4", the same as the Nobody row** (ruling 314).
5. **"Result only" on the phone.** The website hides the toss and the adjustments at that level, but the choice stays in
   that browser and never reaches the phone. **Answer: the phone does not follow it. It always offers every detail, by S2
   ruling 4** (ruling 315). Hiding them would need the website to store the level and send it.
