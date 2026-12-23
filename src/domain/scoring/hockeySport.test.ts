import { describe, expect, it } from 'vitest';
import { hockeySport } from '@/domain/scoring/hockeySport';
import type { PeriodDisplay, PeriodTap } from '@/domain/scoring/periodPadTypes';
import type { SportFoldInput } from '@/domain/scoring/scoringSport';
import {
  LEAGUE,
  MATCH,
  abandon,
  at,
  goal,
  ledgerOf,
  settle,
  start,
  withCfg,
  type Spec,
} from '../../../test/hockeyLedger';
import { DRAWN, PUSH_BACK, TO_SHOOTOUT } from '../../../test/hockeyPadFixtures';

/**
 * Field hockey as the match runtime scores it (S2-8 plan Task 6): its answers to what the runtime asks of any sport.
 * Every expected value is a literal written from the design.
 */
const inputOf = (specs: readonly Spec[], bootstrap = MATCH): SportFoldInput => ({
  bootstrap,
  ledger: ledgerOf(specs),
  queued: [],
  ownEventIds: [],
  toss: null,
});

function displayOf(specs: readonly Spec[], bootstrap = MATCH): PeriodDisplay {
  const fold = hockeySport.fold(inputOf(specs, bootstrap));
  if (fold.kind !== 'folded') throw new Error(`did not fold: ${fold.reason}`);
  return fold.display;
}

const league = withCfg(MATCH, LEAGUE);

describe('hockeySport', () => {
  it('is the bootstrap’s field hockey, at the engine’s epoch', () => {
    expect([hockeySport.key, hockeySport.epoch]).toEqual(['hockey', 5]);
  });

  it('remembers its fold: the same input is folded once, another is folded again', () => {
    const input = inputOf(PUSH_BACK);
    expect(hockeySport.fold(input)).toBe(hockeySport.fold(input));
    expect(hockeySport.fold(inputOf([start()]))).not.toBe(hockeySport.fold(input));
  });

  it('is not started until the start, and decided only at the end', () => {
    const asked = (specs: readonly Spec[], bootstrap = MATCH) => {
      const display = displayOf(specs, bootstrap);
      return [
        hockeySport.notStarted(display),
        hockeySport.decided(display),
        hockeySport.awaitingEnding(display),
      ];
    };
    expect(asked([])).toEqual([true, false, false]);
    expect(asked(PUSH_BACK)).toEqual([false, false, false]);
    expect(asked(TO_SHOOTOUT)).toEqual([false, false, false]);
    expect(asked(DRAWN, league)).toEqual([false, true, false]);
    expect(asked([...PUSH_BACK, abandon('weather')])).toEqual([false, true, false]);
  });

  it('writes Home’s line, and says a settled match’s score', () => {
    expect(hockeySport.resultLine(displayOf(PUSH_BACK))).toBe('');
    expect(hockeySport.resultLine(displayOf(DRAWN, league))).toBe('1–1');
    const settled = [...PUSH_BACK, abandon('weather'), settle('H', 'organiser')];
    expect(hockeySport.resultLine(displayOf(settled))).toBe('0–0');
  });

  it('a tap picks no side, is refused as not now, and makes field hockey’s event', () => {
    const taps: readonly PeriodTap[] = [{ kind: 'start' }, { kind: 'period', stamp: null }];
    for (const tap of taps) {
      expect(hockeySport.tossOf(tap)).toBeNull();
      expect(hockeySport.refusalFor(tap)).toBe('notNow');
    }
    const corner: PeriodTap = {
      kind: 'setPiece',
      side: 'second',
      piece: 'pc',
      outcome: null,
      person: null,
      stamp: at('Q1', 60),
    };
    const display = displayOf(PUSH_BACK);
    expect(hockeySport.eventFor(corner, { bootstrap: MATCH, display })).toEqual({
      type: 'hockey.set_piece',
      payload: { by: 'ent-away', kind: 'pc', at: { period: 'Q1', elapsed: 60 } },
    });
  });

  it('sends a goal raised to the ledger’s newest stamp, and one the server has as it was sent', () => {
    const queued = {
      key: 'k',
      type: 'hockey.goal',
      payload: { by: 'ent-home', kind: 'fg', at: at('Q1', 30) },
      rulesVersion: 0,
      createdAt: '2026-12-26T14:30:00.000Z',
      attempts: 1,
    };
    const ledger = ledgerOf([...PUSH_BACK, goal({ by: 'A', kind: 'fg', at: at('Q1', 45) })]);
    const send = { bootstrap: MATCH, ownEventIds: [] };
    expect(hockeySport.payloadForSend(queued, ledger, false, send)).toEqual({
      by: 'ent-home',
      kind: 'fg',
      at: { period: 'Q1', elapsed: 45 },
    });
    expect(hockeySport.payloadForSend(queued, ledger, true, send)).toEqual(queued.payload);
  });

  it('names the tap Undo takes back, once', () => {
    expect(hockeySport.undoneOf(displayOf([]))).toBeNull();
    const display = displayOf([...PUSH_BACK, goal({ by: 'A', kind: 'fg' })]);
    const done = hockeySport.undoneOf(display);
    if (done === null) throw new Error('no last tap');
    expect(done).toMatchObject({ kind: 'goal', side: 'second' });
    const undone = hockeySport.showUndone(display, done);
    expect(undone.lastTap).toEqual({ kind: 'undone', tap: done });
    expect(hockeySport.undoneOf(undone)).toBeNull();
  });

  it('draws the pad in field hockey’s words, with the transport’s', () => {
    const pad = hockeySport.pad(displayOf(PUSH_BACK), { kind: 'offline', count: 2 });
    expect(pad.halves[0].hint).toEqual({ key: 'scoring.hockey.hint' });
    expect(pad.sync).toEqual({ kind: 'offline', count: 2 });
  });
});
