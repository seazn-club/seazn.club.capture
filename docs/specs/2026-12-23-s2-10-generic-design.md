# S2-10 generic sport — design

Status: approved in conversation by the owner on 2026-12-23 (layout, how a match ends, the four ways of recording, the
mockup); the owner then said "design -> plan -> build", so the plan and the build follow without a further stop. Rulings
316–322 are the owner's; 323–345 are the controller's, open to the owner's correction and listed again at the end of the
build. Mockup: `docs/specs/mockups/2026-12-23-generic-pad.html`.

## 1. Intent

Generic is the last sport the engine knows that the phone cannot score. It stands for any sport without a pad of its own
(kabaddi, basketball, netball, darts, tug of war): two sides, a score or just a winner, nothing else. A volunteer alone
at a court should be able to tap points as they happen and end the match, with nothing to learn.

## 2. Goals, non-goals, anti-goals

**Goals**

- Score mode: tap points as they are scored (+1, +2, +3, +5), take a point off, end the match from the board.
- Score mode: type a final score handed over after the match.
- Win/loss mode: record who won, or a draw where the competition allows one.
- The same Start, Undo, History, Match details, offline queue and result card as every other pad.

**Non-goals**

- No player on a point (`person`), no periods, no clock, no cards, no lineups: the engine's generic sport has none but
  the first, and nobody has asked for it.
- No "Level" / "leads by" strip, no configurable keys per sport.
- No recording level: the phone's bootstrap carries none, so nothing is hidden at "Result only" (as carrom's 315).

**Anti-goals**

- A rule of the sport written on the phone. What a tap may do is asked of the engine by folding the would-be event.
- The phone sending what is the organiser's: forfeit, walkover, retirement, abandon, settle, finalize, Time.
- A second way of drawing pads (the engine's panel description rendered generically).

## 3. Rulings

| #   | By         | Ruling                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 316 | owner      | Each half has its square, which adds 1, and three keys under it: +2, +3, +5 (option A).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 317 | owner      | The match ends on the phone: End match, held 3 s, records the score on the board. The owner also approved asking Who won? when level with no draw allowed; the engine refuses a winner over a level score (builder check, probes a and c), so that part is replaced by 329.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 318 | owner      | Score mode: the tally pad is the main screen; Enter final score is in More.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 319 | owner      | Win/loss mode: a three-choice pad as chess's (home won, away won, Draw where allowed).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 320 | owner      | No player's name on a point.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 321 | owner      | The mockup's eight screens, as drawn.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 322 | owner      | Design, then plan, then build, with no stop between them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 323 | controller | Generic has its own `generic*` module set behind `ScoringSport` and its own pad screens (approach A, §4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 324 | controller | A key is one event with its points (`generic.score {by, points: 2}`), not the website's chip that amends a +1 already held. One tap, one line in History.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 325 | controller | The kit's bounce guard stays: the same key twice within 250 ms counts once and says so, as on every pad. A different key at once counts. After an Undo, Undo waits 3 s.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 326 | controller | Start match stays, and sends `core.start`, though the engine would take a point without it: one start screen for every pad.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 327 | controller | End match is off, with "Score a point first", until a side has a point. A 0–0 result goes through Enter final score. (The engine refuses a settle with no tally.)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 328 | controller | End match sends `generic.result {}`: the engine settles from its own tally, so the phone never states a score it counted itself. If the tally has moved since the hold (another scorer), the queued result is withdrawn with a line, never sent over a score the holder did not see (346).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 329 | controller | Level with no draw allowed, a match cannot end: End match is off with "Level · score the deciding point", and Enter final score's Save is off with "Level · this match needs a winner". There is no Who won? step in score mode: the engine takes no winner over a level score, whatever the config.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 330 | controller | The phone cannot know a knockout (its bootstrap has no stage kind). Where the config allows draws and the server refuses a level result (409 `LEVEL_RESULT_IN_BRACKET`), the tap is dropped and the pad says "This match needs a winner": a new refusal word in the shared answers, naming no sport. In win/loss the scorer then taps the winner; in score mode, the deciding point. Amended 2026-12-29 (owner: "fix the draws allowed wording on knockout"): the web's bootstrap now says `needs_winner`, true in a bracket that needs one. The pad then reads "No draws", offers no Draw and holds End match off while level. The ledger still folds under the match's own config, since a void can leave a level result standing. A server that does not send the field gets the refusal above, as before. |
| 331 | controller | Take a point off is in More, one row a side, takes 1 a tap (`generic.score {by, points: -1}`), and a side with no points has its row off with "No points to take off".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 332 | controller | Enter final score uses the kit's `ScoreEntrySheet`, bounded by the engine's `genericPadRules.maxPlausibleScore` (500). It is offered before a result only, with or without a tally.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 333 | controller | Win/loss: a tap on a half or on Draw opens a confirm ("Record Northgate Raiders won?"), then sends `{winnerId}` or `{isDraw: true}`. No tally is ever sent in this mode.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 334 | controller | The bar reads "In play" over the rules in the website's words: "Running score" or "Result only", then "Draws allowed" or "No draws". The sport's own name is not in the bootstrap; the round is in Match details.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 335 | controller | Once a result stands the bar gives way to the Result recorded card, and Undo closes 45 s after it, as carrom's 311 and 312.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 336 | controller | The card's title: "{name} won 31–27", "Draw 30–30", "{name} won" (win/loss), "Draw" (win/loss); an abandoned match is headed "Abandoned", a walkover or retirement names itself, as carrom's 310.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 337 | controller | A match with `timed` is ended by the console's Time; the phone shows it through `timedEndOf` and never sends it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 338 | controller | The last-tap line: "+3 · Northgate Raiders · 24–21", "−1 · Riverside Bulls · 24–20", "Match ended · 31–27". Three lines at most, the kit's limit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 339 | controller | The kit's `TeamColumn` gains an opt-in row of keys under the square; off for every other sport, with their markup unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 340 | controller | Generic's files import the shared kit and hooks only, never chess's or another sport's files, though the lint rule would let a listed sport do so.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 341 | controller | The tests that use `generic` as the unscored sport move to a made-up key (`quidditch`), since no engine sport is left unscored.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 342 | controller | Words follow the website's `pad.generic.*` vocabulary in es, fr and nl; the phone's own keys are `scoring.generic.*`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 343 | controller | The score on a half comes from the engine's `running` tally before a result and its `score` after one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 344 | controller | An open sheet closes when another scorer's event lands or a queued tap of this phone is dropped, never on this phone's own Undo (carrom's rule, with its fix).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 345 | controller | Voiding the result returns the board to play with the tally as it was; Undo on the card does exactly that.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 346 | controller | A result waiting to be sent carries the tally it was held at. If the ledger\'s tally differs when it is sent, it is withdrawn and the pad says "Score changed · hold again" (the withdrawal football\'s clock taps use).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## 4. Approaches

| Option | What                                                                                              | Trade-off                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **A**  | **Chosen.** Its own `generic*` module set and screens; the win/loss pad built from the shared kit | One more module set, most of it small. A sport can be read, tested and changed alone.                        |
| B      | The tally bolted onto chess's result-only code                                                    | Less new code, but two sports' rules in one place, which the sport boundary exists to prevent.               |
| C      | One configurable pad drawn from the engine's panel description                                    | Would serve a future sport for free, but is a second way to draw pads that no test or device round has seen. |

## 5. The engine's part (12.1.0, fold epoch 5)

- Config: `resultMode` (`score` or `win_loss`), `allowDraws`, `points`, `abandonPolicy`, `timed`.
- Events the phone sends: `core.start {}`, `generic.score {by, points}` (a non-zero whole number; the fold refuses a
  tally below 0), `generic.result` in the four shapes of rulings 328, 329 and 333, and `core.void` for Undo.
- State: `phase` (pre, live, done, final, abandoned), `running` (the tally), `score` (after a result), `outcome`.
- The tally never ends a match. A result is voidable; the tally survives it.
- A scoring event after a result is refused by the kernel (already decided).
- The server refuses a level result in a bracket stage with 409 `LEVEL_RESULT_IN_BRACKET`, reason `generic_draw`.
- Pad bounds: `genericPadRules.maxTallyStep` 50 (not reached by these keys), `maxPlausibleScore` 500.

## 6. What the scorer sees

### 6.1 Start

Match details and Rules, then Start match. Rules rows: Result ("By score" or "Result only") and Draw ("Allowed" or
"Not allowed"). No question to answer.

### 6.2 The score pad

- Bar: "In play" over the rules line (334).
- Two halves, each: the side's name, the square with the score and "+1", the keys +2, +3, +5.
- The last-tap line and Undo (338).
- Tools: End match (held, an outline with the fill and the note "Hold 3 s" under the tools), More.
- Before the first point End match is off (327).

### 6.3 Ending

- The hold completes and the result is sent. Level where the config forbids draws, End match is off and says why (329).
- A level result the server refuses for a bracket is dropped, and the pad says "This match needs a winner", and where the bootstrap says `needs_winner` it is not offered (330).
- Two scorers: a result held at a score that has since moved is withdrawn, and the pad says so (346).
- Then the Result recorded card (335, 336), the halves quiet, Undo open for 45 s.

### 6.4 More

- Take a point off · {home}, Take a point off · {away} (331).
- Enter final score (332): two fields with the sides' names, the kit's number entry, Save result. Level where no draw is
  allowed: Save is off and says why (329).
- Nothing else. The organiser's endings are named on the card when they happen, never offered here.

### 6.5 The win/loss pad

- Bar: "Who won?" over the rules line.
- Three choices filling the board: "{home} won", "{away} won", and Draw where allowed (absent, not disabled, where not).
- A tap opens the confirm (333). After it, the Result recorded card and Undo.
- No tools row: there is nothing in More in this mode.

### 6.6 Words (en; es, fr and nl follow the website's)

Add a point (the square's spoken name: "Add 1, Northgate Raiders, 24"), "+2", "+3", "+5", End match, More, Take a point
off, Enter final score, Final score, Save result, Who won? (win/loss), This match needs a winner, Level · score the deciding point, Score changed · hold again, Draw, Score a point first, No
points to take off, Running score, Result only, Draws allowed, No draws, In play, Result recorded.

## 7. Structure

```
src/domain/scoring/
  genericEngine.ts     # config read, refusals (the shared set-based helpers, as carrom)
  genericTypes.ts      # display, pad keys, tap types
  genericFold.ts       # ledger -> display (score from `running` or `score`, phase, ending, moves, own)
  genericEvents.ts     # taps -> events; nothing organiser-only can be built
  genericSheet.ts      # pure steps: take off, final score, win/loss confirm
  genericPad.ts        # the two pads as data, the result card
  genericHistory.ts    # History words
  genericRules.ts      # Match details rows
  genericSport.ts      # the ScoringSport object; sports.ts row keyed `generic`
src/hooks/
  useGenericMatch.ts, useGenericSheets.ts
src/ui/screens/
  GenericPadScreen.tsx       # score mode
  GenericResultScreen.tsx    # win/loss mode; one route, the hook picks by `resultMode`
src/ui/components/
  TeamColumn.tsx             # + opt-in keys row (339)
```

Lint: `generic*` joins `SPORT_MODULES` and `SPORT_OWN_FILES` in both casings; the boundary probe's counts move with it.
`scoringScreens.ts` gains the row. The drift list gains the screens.

## 8. Constraints

- AGENTS.md binds: pure domain, tokens only, ports for native things, no barrel files, files under ~1500 lines, the four
  questions and a mutated guard for every change.
- A token, a player's or a team's name never reaches a record line.
- `sportFor('generic')` turns non-null only in the task that also lands the screen's hook, so no build has a sport row
  without a screen.
- Fit: every `scoring.generic.*` string measured in four languages at 320 dp, the keys row included (three keys in a
  half of 142 dp at 320).

## 9. Left to the builder

- Proved by folding (builder check, 2026-12-23): `{winnerId}` over a level score is refused in score mode with draws on
  or off; typed scores over an existing tally are accepted and the tally is kept; `{}` with no tally is refused; voiding a
  result returns the board to play with its tally. The mockup's screen 4 (Who won?) is therefore not built in score mode.
- The spoken names of the square and keys.
- The exact sizes of the keys row within the half's sums.

## 10. Exit bar

On the owner's phone, against staging, each with build, commit and Pass, Partly or Fail.

1. Score mode, start to the organiser's final: +1, +2, +3, +5 on both sides, a point taken off, Undo, End match. The
   console agrees.
2. Level with no draws allowed: End match is off and says why; a deciding point enables it.
3. A knockout whose config allows draws, level: the pad says "This match needs a winner" and nothing is recorded.
4. Enter final score, with and without a tally, level and not.
5. Win/loss mode: a win, and a draw where allowed; Draw absent where not.
6. Fast tapping: twenty taps, alternating keys, are twenty points in order; the same key twice at once counts once and
   says so.
7. Flight mode for a minute of play, the app killed and reopened: nothing lost.
8. Another scorer on the web pad at the same time: one ledger, the sheet rule of 344, and a held result withdrawn when
   the score moved (346).
9. The longest names in French and Dutch at 320 dp and at the phone's own size; text size 1.3.
10. Screen-reader names on the square, the keys, End match and the win/loss choices.
