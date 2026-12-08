# Engine 12 and tap sides

2026-12-08. Web PR #1377 moves the server to `@seazn/engine` 12.0.0; an app on engine 11 or older is refused (426) for
badminton, table tennis and tennis (fold epochs 3, 3 and 5).

## Time called (`core.time_called`)

A timed americano or mexicano match ends at the score played. The organiser sends it; the phone never does.

- The module's state stays `live`, so the folds read the fold result's `timeCall`; the winner is the engine's
  `outcomeOf` (`domain/scoring/timeCalled.ts`). Tennis counts games, the others points.
- The pad is the recorded result's card ("Time called · {side} won {score}", or a draw). History and the last-tap line
  say "Time called at {score}"; Home's result is that one score. Undo is the engine's: only the Time can be voided, and
  it is never this phone's.

## Tap sides

- Every queued tap and Undo is stamped with `{home, away}` entrant ids from the bootstrap on screen, kept in the queue
  file and sent as `sides`. A tap stored without them sends none.
- 409 `FIXTURE_PLAYERS_CHANGED` on an append: the refused tap and those made under the same pair leave the queue; a
  tap made under another pair stays. On a read, which names no tap, every tap that names a pair goes. A tap with no
  sides is never checked by the server and is not dropped. Nothing is sent until the bootstrap is read again; a failed
  read lets that hold go after 5 s.
- A bootstrap that names another `fixture_id` (a mexicano redraw moved the link) is not adopted. The old match closes
  as `moved`, on a card of its own (open it again: scan the code, or the day list) with no line under it. Nothing more
  is read, polled or sent, and with an empty queue the saved link and Home's card are forgotten.

## Open

- A headless sender (no pad open) drops stale taps with only the record line `scoring.dropped`.
