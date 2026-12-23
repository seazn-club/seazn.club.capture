import { describe, expect, it } from 'vitest';
import {
  PHONE_LINK,
  advance,
  at,
  clock,
  eventId,
  goal,
  ledgerOf,
  queuedOf,
  setPiece,
  suspension,
  voiding,
  type Spec,
} from '../../../test/hockeyLedger';
import { A, H, PUSH_BACK, folded } from '../../../test/hockeyPadFixtures';

/**
 * This phone's queued taps on top of the ledger (S2-8 design §6; plan Task 3, P1): which stay legal, and what the pad draws
 * of them. Every expected value is written out from the design or the plan's rulings.
 */
describe('the queued taps', () => {
  const tap = (key: string, spec: Spec, base?: number) => ({
    ...queuedOf(key, spec),
    ...(base === undefined ? {} : { base }),
  });

  it('a goal below a console’s later stamp folds, raised to it, and stays legal', () => {
    const ledger = ledgerOf([...PUSH_BACK, goal({ by: 'A', kind: 'fg', at: at('Q1', 300) })]);
    const queued = [tap('t1', goal({ by: 'H', kind: 'fg', person: H(9), at: at('Q1', 200) }))];
    const { display, legalQueued } = folded({ ledger, queued });
    expect(legalQueued).toEqual(['t1']);
    expect(display.score).toEqual({ first: 1, second: 1 });
    expect(display.lastTap).toMatchObject({ kind: 'goal', at: { period: 'Q1', elapsed: 300 } });
  });

  it('an undone event’s later stamp raises nothing', () => {
    const undone = [goal({ by: 'A', kind: 'fg', at: at('Q1', 300) }), voiding(eventId(3))];
    const queued = [tap('t1', goal({ by: 'H', kind: 'fg', at: at('Q1', 200) }))];
    const { display } = folded({ ledger: ledgerOf([...PUSH_BACK, ...undone]), queued });
    expect(display.lastTap).toMatchObject({ kind: 'goal', at: { period: 'Q1', elapsed: 200 } });
  });

  it('an illegal tap is skipped and the next one kept', () => {
    const queued = [
      tap('noKind', goal({ by: 'H' })),
      tap('corner', setPiece({ by: 'H', kind: 'pc' })),
    ];
    const { display, legalQueued } = folded({ ledger: ledgerOf(PUSH_BACK), queued });
    expect(legalQueued).toEqual(['corner']);
    expect(display.score).toEqual({ first: 0, second: 0 });
    expect(display.lastTap).toMatchObject({ kind: 'setPiece', piece: 'pc' });
  });

  it('a penalty whose period another screen ended is timed from the present one, and ends', () => {
    const ledger = ledgerOf([...PUSH_BACK, advance('Q2', at('Q1', 900))]);
    const queued = [tap('t1', suspension({ by: 'H', class: 'green', at: at('Q1', 880) }))];
    const { display, legalQueued } = folded({ ledger, queued });
    expect(legalQueued).toEqual(['t1']);
    expect(display.sides.first.suspensions[0]?.expiresAt).toEqual({ period: 'Q2', elapsed: 120 });
    expect(display.strengthAt(at('Q2', 120))).toBeNull();
  });

  it('a second Undo of one event is skipped, as the web refuses it', () => {
    const ledger = ledgerOf([...PUSH_BACK, goal({ by: 'H', kind: 'fg' })]);
    const queued = [tap('u1', voiding(eventId(3))), tap('u2', voiding(eventId(3)))];
    const { display, legalQueued } = folded({ ledger, queued });
    expect(legalQueued).toEqual(['u1']);
    expect(display.score).toEqual({ first: 0, second: 0 });
  });

  it('a Pause another screen overtook is drawn without, and stays the queue’s to withdraw', () => {
    const ledger = ledgerOf([...PUSH_BACK, clock(true, at('Q1', 400))]);
    const queued = [tap('pause', clock(false, at('Q1', 390)), 2)];
    const { display, legalQueued } = folded({ ledger, queued });
    expect(legalQueued).toEqual(['pause']);
    expect(display.clock.anchor).toMatchObject({ elapsed: 400, running: true });
  });

  it('this phone’s own later clock event overtakes nothing', () => {
    const ledger = ledgerOf([...PUSH_BACK, clock(true, at('Q1', 400))], {
      deviceLinkId: PHONE_LINK,
    });
    const queued = [tap('pause', clock(false, at('Q1', 410)), 2)];
    expect(folded({ ledger, queued }).display.clock.anchor).toMatchObject({
      elapsed: 410,
      running: false,
    });
  });

  it('a waiting clock tap is read as tapped, on the clock it was stamped on', () => {
    const ledger = ledgerOf([...PUSH_BACK, goal({ by: 'A', kind: 'fg', at: at('Q1', 300) })]);
    const pause = queuedOf('pause', clock(false, at('Q1', 200)));
    const anchorWith = (queued: Parameters<typeof folded>[0]['queued']) =>
      folded({ ledger, queued }).display.clock.anchor;
    expect(anchorWith([pause])).toMatchObject({ elapsed: 200, running: false, base: 'device' });
    expect(anchorWith([{ ...pause, stampedOn: 'server' }])).toMatchObject({ base: 'server' });
  });

  it('the clock reads an event at the time the server recorded it, a stand-in on its own clock', () => {
    const from = '2026-12-26T14:00:00.000Z';
    const ledger = ledgerOf(PUSH_BACK, { recordedFrom: from, deviceLinkId: null });
    const anchorOwned = (ownEventIds: readonly string[]) =>
      folded({ ledger, ownEventIds }).display.clock.anchor;
    // The Start is the second event, two seconds after the ledger's first moment.
    const atMs = Date.parse('2026-12-26T14:00:02.000Z');
    expect(anchorOwned([])).toMatchObject({ atMs, base: 'server' });
    expect(anchorOwned([eventId(2)])).toMatchObject({ atMs, base: 'device' });
  });

  it('Undo has something to take back only while this phone’s event is the last', () => {
    const ledger = ledgerOf(PUSH_BACK);
    expect(folded({ ledger }).display.undoable).toBe(false);
    expect(folded({ ledger, ownEventIds: [eventId(2)] }).display.undoable).toBe(true);
    expect(folded({ ledger, ownEventIds: [eventId(1)] }).display.undoable).toBe(false);
    const illegal = [tap('noKind', goal({ by: 'H' }))];
    expect(folded({ ledger, queued: illegal }).display.undoable).toBe(false);
    expect(folded({ ledger }).display.ledgerTip).toBe(2);
  });
});
