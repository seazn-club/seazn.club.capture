import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { periodPayloadForSend } from '@/domain/scoring/periodEvents';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import type { QueuedEvent } from '@/domain/scoring/queue';
import type { Bootstrap } from '@/domain/scoring/wire';
import {
  HOCKEY_SO,
  MATCH,
  PHONE_LINK,
  advance,
  at,
  clock,
  eventId,
  goal,
  ledgerOf,
  queuedOf,
  setPiece,
  start,
  suspension,
  suspensionEnd,
  voiding,
  withCfg,
  type Spec,
} from '../../../test/hockeyLedger';
import { PUSH_BACK, displayOf, folding, BREAK, eventOf } from '../../../test/hockeyPadFixtures';

/**
 * What a waiting tap of a sport played in periods is sent with (S2-8 plan Task 4), on field hockey's facts: its stamp
 * judged against the ledger as it stands, or its withdrawal. Making the event is `periodEvents.test.ts`'s.
 */
const sendOn = (
  tap: QueuedEvent,
  specs: readonly Spec[],
  more: { bootstrap?: Bootstrap | null; copied?: boolean; own?: readonly string[] } = {},
  sport: PeriodSport = HOCKEY,
) =>
  periodPayloadForSend(sport)(tap, ledgerOf(specs), more.copied ?? false, {
    bootstrap: more.bootstrap === undefined ? MATCH : more.bootstrap,
    ownEventIds: more.own ?? [],
  });
const queued = (spec: Spec, base?: number): QueuedEvent => ({
  ...queuedOf('k1', spec),
  ...(base === undefined ? {} : { base }),
});

describe('what a waiting tap is sent with', () => {
  const Q1_600 = [...PUSH_BACK, goal({ by: 'A', kind: 'fg', at: at('Q1', 600) })];
  const early = queued(goal({ by: 'H', kind: 'fg', at: at('Q1', 590) }));

  it('a goal below the newest stamp is raised to it; one above goes as tapped', () => {
    expect(sendOn(early, Q1_600)).toEqual({ by: 'ent-home', kind: 'fg', at: at('Q1', 600) });
    const late = queued(goal({ by: 'H', kind: 'fg', at: at('Q1', 610) }));
    expect(sendOn(late, Q1_600)).toBe(late.payload);
  });

  it('an undone event’s stamp raises nothing', () => {
    expect(sendOn(early, [...Q1_600, voiding(eventId(3))])).toBe(early.payload);
  });

  it('a goal and a suspension’s end from a period now left lose their time', () => {
    expect(sendOn(early, BREAK)).toEqual({ by: 'ent-home', kind: 'fg' });
    const end = queued(suspensionEnd({ by: 'H', class: 'yellow', at: at('Q1', 880) }));
    expect(sendOn(end, BREAK)).toEqual({ by: 'ent-home', class: 'yellow' });
  });

  it('the phase is the ledger’s own, an end with no time included', () => {
    expect(sendOn(early, [...PUSH_BACK, advance('Q2')])).toEqual({ by: 'ent-home', kind: 'fg' });
  });

  describe('a card from a period now left (P1)', () => {
    const waiting = queued(suspension({ by: 'H', class: 'green', at: at('Q1', 880) }));
    const running = [
      ...BREAK,
      clock(true, at('Q2', 0)),
      goal({ by: 'A', kind: 'fg', at: at('Q2', 45) }),
    ];

    it.each<[string, readonly Spec[], number]>([
      ['at the newest time of the present one', running, 45],
      ['at 0 of it with none there', BREAK, 0],
    ])('is served from there: %s, and the engine ends it', (_what, ledger, elapsed) => {
      const payload = sendOn(waiting, ledger);
      expect(payload).toEqual({ by: 'ent-home', class: 'green', at: at('Q2', elapsed) });
      const sent = [...ledger, { type: waiting.type, payload }];
      expect(displayOf(sent).sides.first.suspensions).toHaveLength(1);
      const later = setPiece({ by: 'A', kind: 'pc', at: at('Q2', elapsed + 120) });
      expect(displayOf([...sent, later]).sides.first.suspensions).toEqual([]);
    });

    it('is what the pad drew while it waited', () => {
      const fold = folding({ ledger: ledgerOf(running), queued: [waiting] });
      expect(fold.kind === 'folded' && fold.display.lastTap).toMatchObject({
        kind: 'suspension',
        at: at('Q2', 45),
      });
    });
  });

  it('a tap the ledger holds a copy of goes as it was first sent', () => {
    expect(sendOn(early, Q1_600, { copied: true })).toBe(early.payload);
    const pause = queued(clock(false, at('Q1', 590)), 2);
    const theirs = [...PUSH_BACK, clock(false, at('Q1', 580))];
    expect(sendOn(pause, theirs, { copied: true })).toBe(pause.payload);
  });

  it('two sends over one ledger send the same payload', () => {
    const waiting = queued(suspension({ by: 'H', class: 'green', at: at('Q1', 880) }));
    for (const [tap, ledger] of [
      [early, Q1_600],
      [waiting, BREAK],
    ] as const) {
      const first = sendOn(tap, ledger);
      expect(first).not.toEqual(tap.payload);
      expect(sendOn({ ...tap, payload: first, attempts: 1 }, ledger)).toEqual(first);
    }
  });

  it('with no bootstrap the ledger’s own stamps say the period and its order', () => {
    const none = { bootstrap: null };
    expect(sendOn(early, Q1_600, none)).toMatchObject({ at: at('Q1', 600) });
    const running = [...BREAK, clock(true, at('Q2', 45))];
    expect(sendOn(early, running, none)).toEqual({ by: 'ent-home', kind: 'fg' });
    const waiting = queued(suspension({ by: 'H', class: 'green', at: at('Q1', 880) }));
    expect(sendOn(waiting, running, none)).toMatchObject({ at: at('Q2', 45) });
    expect(sendOn(early, [], none)).toBe(early.payload);
  });
});

describe('a clock tap another screen overtook is withdrawn at its send', () => {
  /** The phone, offline, taps Pause at 10:00 over a ledger of two events. */
  const PAUSE = queued(clock(false, at('Q1', 600)), 2);
  const theirs = [...PUSH_BACK, clock(false, at('Q1', 590))];
  const withdrawn = (copy: string) => ({
    line: { event: `scoring.${copy}.clockTapWithdrawn`, fields: { phase: 'Q1' } },
  });

  it('by another screen’s Pause or its end of the period: the record says the period and no more', () => {
    expect(sendOn(PAUSE, theirs)).toMatchObject(withdrawn('hockey'));
    expect(sendOn(PAUSE, BREAK)).toMatchObject(withdrawn('hockey'));
  });

  it('is said under the sport’s own name', () => {
    const other: PeriodSport = { ...HOCKEY, copy: 'iceHockey' };
    expect(sendOn(PAUSE, theirs, {}, other)).toMatchObject(withdrawn('iceHockey'));
  });

  it('not by a goal, this phone’s own events, or one the scorer saw', () => {
    const scored = [...PUSH_BACK, goal({ by: 'A', kind: 'fg', at: at('Q1', 650) })];
    expect(sendOn(PAUSE, scored)).toEqual({ running: false, at: at('Q1', 650) });
    const linked = [...PUSH_BACK, { ...clock(false, at('Q1', 590)), link: PHONE_LINK }];
    expect(sendOn(PAUSE, linked)).toBe(PAUSE.payload);
    const standIn = [...PUSH_BACK, { ...clock(false, at('Q1', 590)), link: null }];
    expect(sendOn(PAUSE, standIn, { own: [eventId(3)] })).toBe(PAUSE.payload);
    expect(sendOn({ ...PAUSE, base: 3 }, theirs)).toBe(PAUSE.payload);
  });

  it('nor with no bootstrap: there is no link to tell another screen by', () => {
    expect(sendOn(PAUSE, theirs, { bootstrap: null })).toBe(PAUSE.payload);
  });
});

describe('another shape of match', () => {
  it('two halves: the end of the first names the second, and a card in the break starts it', () => {
    const halves = withCfg(MATCH, { ...HOCKEY_SO, periods: { count: 2, minutes: 35 } });
    expect(eventOf({ kind: 'period', stamp: null }, [start()], halves)?.payload).toEqual({
      to: 'H2',
      at: at('H1', 0),
    });
    const tap = queued(suspension({ by: 'H', class: 'green', at: at('H1', 2000) }));
    const half = [start(), clock(true, at('H1', 0)), advance('H2', at('H1', 2100))];
    expect(sendOn(tap, half, { bootstrap: halves })).toMatchObject({ at: at('H2', 0) });
  });
});
