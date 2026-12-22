import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { periodEventFor, periodPayloadForSend } from '@/domain/scoring/periodEvents';
import type { PeriodDisplay, PeriodTap } from '@/domain/scoring/periodPadTypes';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import type { QueuedEvent } from '@/domain/scoring/queue';
import type { SportEvent } from '@/domain/scoring/scoringSport';
import type { Bootstrap } from '@/domain/scoring/wire';
import {
  HOCKEY_SO,
  MATCH,
  NO_SHEET,
  PHONE_LINK,
  advance,
  at,
  attempt,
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
import { A, H, PUSH_BACK, TO_SHOOTOUT, displayOf, folding } from '../../../test/hockeyPadFixtures';

/**
 * The taps of the sports played in periods as the events the server records, and what a waiting one is sent with (S2-8
 * design §6.3 to §6.5; plan Task 4), on field hockey's facts. Every expected payload is written out from the design's
 * table or the rulings; whether an event is taken, and what it ends, is the real engine's word.
 */
type Tap<K extends PeriodTap['kind']> = Extract<PeriodTap, { kind: K }>;

const made = (tap: PeriodTap, display: PeriodDisplay, sport: PeriodSport = HOCKEY) =>
  periodEventFor(sport)(tap, { bootstrap: MATCH, display });
const eventOf = (tap: PeriodTap, specs: readonly Spec[], bootstrap: Bootstrap = MATCH) =>
  made(tap, displayOf(specs, bootstrap));

const STAMP = at('Q1', 500);
const goalTap = (more: Partial<Tap<'goal'>> = {}): Tap<'goal'> => ({
  kind: 'goal',
  side: 'first',
  goalKind: 'fg',
  person: null,
  assists: [],
  emptyNet: false,
  stamp: STAMP,
  ...more,
});
const cardTap = (more: Partial<Tap<'suspension'>> = {}): Tap<'suspension'> => ({
  kind: 'suspension',
  side: 'first',
  class: 'yellow',
  person: null,
  servedBy: null,
  reason: null,
  minutes: null,
  stamp: STAMP,
  ...more,
});
const endTap = (more: Partial<Tap<'suspensionEnd'>> = {}): Tap<'suspensionEnd'> => ({
  kind: 'suspensionEnd',
  side: 'first',
  class: 'yellow',
  person: null,
  stamp: STAMP,
  ...more,
});
const pieceTap = (more: Partial<Tap<'setPiece'>> = {}): Tap<'setPiece'> => ({
  kind: 'setPiece',
  side: 'first',
  piece: 'pc',
  outcome: null,
  person: null,
  stamp: null,
  ...more,
});
const shotTap = (more: Partial<Tap<'shot'>> = {}): Tap<'shot'> => ({
  kind: 'shot',
  side: 'second',
  outcome: 'saved',
  person: null,
  stamp: STAMP,
  ...more,
});
const attemptTap = (more: Partial<Tap<'attempt'>> = {}): Tap<'attempt'> => ({
  kind: 'attempt',
  side: 'first',
  person: null,
  scored: true,
  retake: false,
  ...more,
});

const CARDED = [
  ...PUSH_BACK,
  suspension({ by: 'H', class: 'yellow', person: H(4), at: at('Q1', 300) }),
];
/** Q1 played with the clock, then the break before Q2. */
const BREAK = [...PUSH_BACK, advance('Q2', at('Q1', 900))];

/** One tap of every kind, and the event the design's table says it is. */
const EVERY_TAP: readonly [string, PeriodTap, readonly Spec[], SportEvent][] = [
  ['Start match', { kind: 'start' }, [], { type: 'core.start', payload: {} }],
  [
    'Pause',
    { kind: 'clock', running: false, elapsed: 754 },
    PUSH_BACK,
    { type: 'hockey.clock', payload: { running: false, at: at('Q1', 754) }, base: 2 },
  ],
  [
    'Goal',
    goalTap({ goalKind: 'pc', person: H(9), emptyNet: true }),
    PUSH_BACK,
    {
      type: 'hockey.goal',
      payload: { by: 'ent-home', kind: 'pc', person: 'H-p9', emptyNet: true, at: STAMP },
    },
  ],
  [
    'Card',
    cardTap({ side: 'second', person: A(5), servedBy: A(6), reason: 'dissent', minutes: 10 }),
    PUSH_BACK,
    {
      type: 'hockey.suspension.start',
      payload: {
        by: 'ent-away',
        class: 'yellow',
        person: 'A-p5',
        servedBy: 'A-p6',
        reason: 'dissent',
        minutes: 10,
        at: STAMP,
      },
    },
  ],
  [
    'End suspension early',
    endTap({ person: H(4) }),
    CARDED,
    {
      type: 'hockey.suspension.end',
      payload: { by: 'ent-home', class: 'yellow', person: 'H-p4', at: STAMP },
    },
  ],
  [
    'Stroke',
    pieceTap({ piece: 'stroke', outcome: 'post', person: H(9), stamp: STAMP }),
    PUSH_BACK,
    {
      type: 'hockey.set_piece',
      payload: { by: 'ent-home', kind: 'stroke', outcome: 'post', person: 'H-p9', at: STAMP },
    },
  ],
  [
    'Shot',
    shotTap({ outcome: 'blocked', person: A(9) }),
    PUSH_BACK,
    {
      type: 'hockey.shot',
      payload: { by: 'ent-away', outcome: 'blocked', person: 'A-p9', at: STAMP },
    },
  ],
  [
    'End of period',
    { kind: 'period', stamp: at('Q1', 912) },
    PUSH_BACK,
    { type: 'hockey.period.advance', payload: { to: 'Q2', at: at('Q1', 912) } },
  ],
  [
    'Shoot-out attempt',
    attemptTap({ person: H(9) }),
    TO_SHOOTOUT,
    {
      type: 'hockey.shootout.attempt',
      payload: { by: 'ent-home', person: 'H-p9', scored: true },
    },
  ],
];

describe('each tap as its event (design §6.3 to §6.5)', () => {
  it.each(EVERY_TAP)('%s', (_name, tap, specs, event) => {
    expect(eventOf(tap, specs)).toEqual(event);
  });

  it('what was not given is left out: a corner and a card with no clock', () => {
    const played = [start(), goal({ by: 'H', kind: 'fg' })];
    expect(eventOf(pieceTap(), played)?.payload).toEqual({ by: 'ent-home', kind: 'pc' });
    expect(eventOf(cardTap({ stamp: null }), played)?.payload).toEqual({
      by: 'ent-home',
      class: 'yellow',
    });
    expect(eventOf(shotTap({ stamp: null }), played)?.payload).toEqual({
      by: 'ent-away',
      outcome: 'saved',
    });
    expect(eventOf(goalTap({ stamp: null }), played)?.payload).toEqual({
      by: 'ent-home',
      kind: 'fg',
    });
  });

  it('never an event the organiser alone records, nor a field the phone never sends', () => {
    const kinds = EVERY_TAP.map(([, tap]) => tap.kind);
    expect(new Set(kinds)).toEqual(
      new Set([
        'start',
        'clock',
        'goal',
        'suspension',
        'suspensionEnd',
        'setPiece',
        'shot',
        'period',
        'attempt',
      ]),
    );
    const events = EVERY_TAP.map(([, tap, specs]) => eventOf(tap, specs));
    expect(events).not.toContain(null);
    for (const event of events) {
      expect(event?.type).toMatch(/^(core\.start|hockey\..+)$/);
      for (const field of ['clockRef', 'goalkeeper', 'meta', 'period']) {
        expect(event?.payload).not.toHaveProperty(field);
      }
      expect(Object.values(event?.payload ?? {})).not.toContain(null);
    }
  });
});

describe('goals', () => {
  it('an own goal from home’s column is by away, one of its players, and counts for home', () => {
    const tap = goalTap({ goalKind: 'og', person: A(4), assists: [H(9)] });
    const event = eventOf(tap, PUSH_BACK, withCfg(MATCH, { assists: true }));
    expect(event).toEqual({
      type: 'hockey.goal',
      payload: { by: 'ent-away', kind: 'og', person: 'A-p4', at: STAMP },
    });
    const { score } = displayOf([...PUSH_BACK, event!]);
    expect(score).toEqual({ first: 1, second: 0 });
    expect(eventOf(goalTap({ goalKind: 'og', person: H(4) }), PUSH_BACK)).toBeNull();
  });

  it('a kind is asked for where the sport needs one, and left out where it does not', () => {
    expect(eventOf(goalTap({ goalKind: null }), PUSH_BACK)).toBeNull();
    const lenient = { ...HOCKEY, rules: { ...HOCKEY.rules, goalKindRequired: false } };
    expect(made(goalTap({ goalKind: null }), displayOf(PUSH_BACK), lenient)?.payload).toEqual({
      by: 'ent-home',
      at: STAMP,
    });
  });

  it('a kind the match does not have makes no event; one the organiser added does', () => {
    expect(eventOf(goalTap({ goalKind: 'pp' }), PUSH_BACK)).toBeNull();
    const own = withCfg(MATCH, { goalKinds: ['pc', 'golden'] });
    expect(eventOf(goalTap({ goalKind: 'golden' }), PUSH_BACK, own)).not.toBeNull();
    expect(eventOf(goalTap({ goalKind: 'stroke' }), PUSH_BACK, own)).toBeNull();
  });

  const ASSISTED = withCfg(MATCH, { assists: true });
  const assisted = (person: string | null, ...assists: string[]) => goalTap({ person, assists });

  it('assists go in the order given, where the competition records them', () => {
    expect(eventOf(assisted(H(9), H(8), H(12)), PUSH_BACK, ASSISTED)?.payload).toEqual({
      by: 'ent-home',
      kind: 'fg',
      person: 'H-p9',
      assists: ['H-p8', 'H-p12'],
      at: STAMP,
    });
    expect(eventOf(assisted(null, H(8)), PUSH_BACK, ASSISTED)?.payload).toMatchObject({
      assists: ['H-p8'],
    });
    expect(eventOf(assisted(H(9), H(8)), PUSH_BACK)).toBeNull();
  });

  it('a scorer who is an assist, the same assist twice, three, or the other team’s: no event', () => {
    for (const tap of [
      assisted(H(9), H(9)),
      assisted(H(9), H(8), H(8)),
      assisted(H(9), H(8), H(7), H(6)),
      assisted(H(9), A(8)),
    ]) {
      expect(eventOf(tap, PUSH_BACK, ASSISTED)).toBeNull();
    }
  });
});

describe('what the match does not have makes no event', () => {
  it('a player of the other team, for every tap that names one', () => {
    expect(eventOf(goalTap({ person: A(9) }), PUSH_BACK)).toBeNull();
    expect(eventOf(cardTap({ person: A(9) }), PUSH_BACK)).toBeNull();
    expect(eventOf(cardTap({ servedBy: A(9) }), PUSH_BACK)).toBeNull();
    expect(eventOf(pieceTap({ person: A(9) }), PUSH_BACK)).toBeNull();
    expect(eventOf(shotTap({ person: H(9) }), PUSH_BACK)).toBeNull();
    expect(eventOf(attemptTap({ person: A(9) }), TO_SHOOTOUT)).toBeNull();
  });

  it('with no team sheet nobody is named, and the team’s goal still goes', () => {
    expect(eventOf(goalTap({ person: H(9) }), PUSH_BACK, NO_SHEET)).toBeNull();
    expect(eventOf(goalTap(), PUSH_BACK, NO_SHEET)?.payload).toEqual({
      by: 'ent-home',
      kind: 'fg',
      at: STAMP,
    });
  });

  it('a class, a reason, a set piece or an outcome that is not listed', () => {
    expect(eventOf(cardTap({ class: 'minor' }), PUSH_BACK)).toBeNull();
    expect(eventOf(cardTap({ reason: 'rudeness' }), PUSH_BACK)).toBeNull();
    expect(eventOf(pieceTap({ piece: 'ps' }), PUSH_BACK)).toBeNull();
    expect(eventOf(pieceTap({ outcome: 'blocked' }), PUSH_BACK)).toBeNull();
    expect(eventOf(shotTap({ outcome: 'post' }), PUSH_BACK)).toBeNull();
  });

  it('minutes only within the match’s bounds, 1 to twice the longest class', () => {
    const minutesOf = (minutes: number) => eventOf(cardTap({ minutes }), PUSH_BACK)?.payload;
    expect(minutesOf(0)).toBeUndefined();
    expect(minutesOf(1)).toMatchObject({ minutes: 1 });
    expect(minutesOf(10)).toMatchObject({ minutes: 10 });
    expect(minutesOf(11)).toBeUndefined();
    expect(minutesOf(2.5)).toBeUndefined();
    const bounds = () => ({ min: 3, max: 5, fallback: 3 });
    const strict = { ...HOCKEY, rules: { ...HOCKEY.rules, suspensionMinutes: bounds } };
    expect(made(cardTap({ minutes: 2 }), displayOf(PUSH_BACK), strict)).toBeNull();
    expect(made(cardTap({ minutes: 3 }), displayOf(PUSH_BACK), strict)).not.toBeNull();
  });

  it('a competition that tracks no suspensions takes neither a card nor its end', () => {
    const none = withCfg(MATCH, { suspensions: null });
    expect(eventOf(cardTap(), PUSH_BACK, none)).toBeNull();
    // A card recorded before the organiser turned them off still runs; the engine refuses its end.
    const carded = displayOf(CARDED, none);
    expect(carded.sides.first.suspensions).toHaveLength(1);
    expect(made(endTap({ person: H(4) }), carded)).toBeNull();
  });

  it('an end names a running suspension of its team that can be ended', () => {
    expect(eventOf(endTap(), CARDED)?.payload).toEqual({
      by: 'ent-home',
      class: 'yellow',
      at: STAMP,
    });
    expect(eventOf(endTap(), PUSH_BACK)).toBeNull();
    expect(eventOf(endTap({ side: 'second' }), CARDED)).toBeNull();
    expect(eventOf(endTap({ class: 'green' }), CARDED)).toBeNull();
    expect(eventOf(endTap({ person: H(5) }), CARDED)).toBeNull();
    const red = [...PUSH_BACK, suspension({ by: 'H', class: 'red', at: at('Q1', 300) })];
    expect(eventOf(endTap({ class: 'red' }), red)).toBeNull();
  });

  it('a tap its phase does not take', () => {
    expect(eventOf(goalTap({ stamp: null }), [])).toBeNull();
    expect(eventOf(goalTap({ stamp: null }), TO_SHOOTOUT)).toBeNull();
    expect(eventOf({ kind: 'clock', running: true, elapsed: 0 }, TO_SHOOTOUT)).toBeNull();
    expect(eventOf(pieceTap(), TO_SHOOTOUT)).toBeNull();
    expect(eventOf(attemptTap(), PUSH_BACK)).toBeNull();
    const over = [...TO_SHOOTOUT.slice(0, -1), goal({ by: 'H', kind: 'fg' }), advance('FT')];
    expect(eventOf(cardTap({ stamp: null }), over)).toBeNull();
  });
});

describe('times', () => {
  it('a reading below the newest stamp of its period is raised to it, for a tap and for the clock', () => {
    const played = [...PUSH_BACK, goal({ by: 'A', kind: 'fg', at: at('Q1', 600) })];
    expect(eventOf(goalTap(), played)?.payload).toMatchObject({ at: at('Q1', 600) });
    expect(eventOf(cardTap(), played)?.payload).toMatchObject({ at: at('Q1', 600) });
    expect(eventOf({ kind: 'clock', running: false, elapsed: 590 }, played)?.payload).toEqual({
      running: false,
      at: at('Q1', 600),
    });
  });

  it('a goal read in a period now left has no time', () => {
    expect(eventOf(goalTap(), BREAK)?.payload).toEqual({ by: 'ent-home', kind: 'fg' });
  });

  it('a period ends at 0 of itself with no clock, and at nothing in the shoot-out', () => {
    const end: PeriodTap = { kind: 'period', stamp: null };
    expect(eventOf(end, [start()])?.payload).toEqual({ to: 'Q2', at: at('Q1', 0) });
    expect(eventOf(end, TO_SHOOTOUT.slice(0, -1))?.payload).toEqual({ to: 'FT', at: at('Q4', 0) });
    const console = [start(), goal({ by: 'A', kind: 'fg', at: at('Q1', 300) })];
    expect(eventOf(end, console)?.payload).toEqual({ to: 'Q2', at: at('Q1', 300) });
    expect(eventOf(end, TO_SHOOTOUT)).toBeNull();
    expect(eventOf(end, [])).toBeNull();
    // The engine names no next period: nothing is made, even in a phase that takes an end.
    expect(made(end, { ...displayOf(PUSH_BACK), nextAdvance: null })).toBeNull();
  });
});

describe('a card given while no time runs (ruling 294)', () => {
  const card = cardTap({ class: 'green', stamp: null });

  it('in a break it is served from the next period’s start, and so is a second one', () => {
    const first = eventOf(card, BREAK);
    expect(first?.payload).toEqual({ by: 'ent-home', class: 'green', at: at('Q2', 0) });
    const two = [...BREAK, first!];
    expect(eventOf({ ...card, side: 'second' }, two)?.payload).toEqual({
      by: 'ent-away',
      class: 'green',
      at: at('Q2', 0),
    });
    expect(displayOf(two).sides.first.suspensions[0]?.expiresAt).toEqual(at('Q2', 120));
  });

  it('before the start it is served from the first period’s start', () => {
    const event = eventOf(card, []);
    expect(event?.payload).toMatchObject({ at: at('pre', 0) });
    const { sides } = displayOf([event!, start()]);
    expect(sides.first.suspensions[0]?.expiresAt).toEqual(at('Q1', 120));
  });

  it('after an unstamped goal in a match with no clock it has no time', () => {
    const played = [start(), advance('Q2'), goal({ by: 'A', kind: 'fg' })];
    expect(eventOf(card, played)?.payload).toEqual({ by: 'ent-home', class: 'green' });
  });

  it('one whose sheet opened in the period now left is served from the present one’s newest time', () => {
    const opened = cardTap({ class: 'green', stamp: at('Q1', 880) });
    const running = [
      ...BREAK,
      clock(true, at('Q2', 0)),
      goal({ by: 'A', kind: 'fg', at: at('Q2', 45) }),
    ];
    expect(eventOf(opened, running)?.payload).toMatchObject({ at: at('Q2', 45) });
    expect(eventOf(opened, BREAK)?.payload).toMatchObject({ at: at('Q2', 0) });
  });

  it('in the shoot-out it is always at 0 of it, whatever stands there, and the engine takes it', () => {
    const played = [...TO_SHOOTOUT, attempt({ by: 'H', scored: true })];
    expect(displayOf(played).untouched).toBe(false);
    const event = eventOf(card, played);
    expect(event?.payload).toEqual({ by: 'ent-home', class: 'green', at: at('SHOOTOUT', 0) });
    expect(displayOf([...played, event!]).lastTap).toMatchObject({ kind: 'suspension' });
  });
});

describe('the shoot-out', () => {
  it('a retake is no goal and void, and its team goes again', () => {
    const event = eventOf(attemptTap({ scored: true, retake: true }), TO_SHOOTOUT);
    expect(event?.payload).toEqual({ by: 'ent-home', scored: false, void: true });
    expect(displayOf([...TO_SHOOTOUT, event!]).shootout).toMatchObject({
      next: 'first',
      scored: { first: 0, second: 0 },
    });
  });

  it('a miss says so', () => {
    expect(eventOf(attemptTap({ scored: false }), TO_SHOOTOUT)?.payload).toEqual({
      by: 'ent-home',
      scored: false,
    });
  });
});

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
