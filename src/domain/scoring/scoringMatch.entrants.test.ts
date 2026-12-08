import { describe, expect, it } from 'vitest';
import { step } from '@/domain/scoring/scoringMatch';
import { viewOf, type MatchPad } from '@/domain/scoring/scoringMatchView';
import type { MatchState } from '@/domain/scoring/scoringMatchState';
import type { Bootstrap } from '@/domain/scoring/wire';
import { SINGLES } from '../../../test/badmintonLedger';
import { NOW, ready, savesOf } from '../../../test/scoringMatchFixtures';

// Seen on a device after 409 FIXTURE_PLAYERS_CHANGED (owner, 2026-12-08): the Start screen read the new names, and the
// old "Who serves first?" pick stayed selected, by side, on the new pair. A choice made for other players is no choice.

const PICKS = { 'order.first': ['p1', 'p2'] };

const homeOf = SINGLES.sides.home!;
const awayOf = SINGLES.sides.away!;

const bootstrapWith = (home: string, away: string): Bootstrap => ({
  ...SINGLES,
  sides: {
    home: { ...homeOf, entrantId: home },
    away: { ...awayOf, entrantId: away },
  },
});

/** The Start screen with the serve picked and a pending pick kept. */
function chosen(): MatchState {
  const state = ready({}, []);
  const served = step(state, { kind: 'pickServer', side: 'second' }, NOW).state;
  return step(served, { kind: 'setPicks', picks: PICKS }, NOW).state;
}

function padOf(state: MatchState): MatchPad {
  const view = viewOf(state);
  if (view.kind !== 'pad') throw new Error(`not a pad: ${view.kind}`);
  return view;
}

const reread = (bootstrap: Bootstrap) => step(chosen(), { kind: 'bootstrapRead', bootstrap }, NOW);

describe('a bootstrap that names other entrants', () => {
  it.each([
    ['both are new', 'new-home', 'new-away'],
    ['the home side is new', 'new-home', awayOf.entrantId],
    ['the away side is new', homeOf.entrantId, 'new-away'],
    ['the two changed seats', awayOf.entrantId, homeOf.entrantId],
  ])('clears the serve pick and the pending picks when %s', (_, home, away) => {
    const read = reread(bootstrapWith(home, away));
    expect([read.state.toss, read.state.picks]).toEqual([null, {}]);
    const pad = padOf(read.state);
    expect([pad.toss, pad.view.start?.needsToss]).toEqual([null, true]);
    // The disk is told too: a reopen does not bring the old choice back.
    expect(savesOf(read.effects).at(-1)?.boot).toMatchObject({ toss: null, picks: {} });
  });

  it('a seat emptied is another pair', () => {
    const read = reread({ ...SINGLES, sides: { ...SINGLES.sides, away: null } });
    expect(read.state.toss).toBeNull();
  });

  it('the new pair’s own pick is then kept through a read', () => {
    const next = bootstrapWith('new-home', 'new-away');
    const picked = step(reread(next).state, { kind: 'pickServer', side: 'first' }, NOW).state;
    const again = step(picked, { kind: 'bootstrapRead', bootstrap: { ...next } }, NOW);
    expect(again.state.toss).toBe('first');
  });
});

describe('a bootstrap that names the same entrants', () => {
  it('keeps the picks, whatever else it says: a new name, a new rules version', () => {
    const renamed: Bootstrap = {
      ...SINGLES,
      rulesVersion: SINGLES.rulesVersion + 1,
      sides: { ...SINGLES.sides, home: { ...homeOf, name: 'Renamed' } },
    };
    const read = reread(renamed);
    expect([read.state.toss, read.state.picks]).toEqual(['second', PICKS]);
    expect(padOf(read.state).toss).toBe('second');
  });
});

describe('the pad’s pair', () => {
  it('names the entrants it was drawn for, so what a screen holds can be dropped with them', () => {
    expect(padOf(chosen()).pair).toBe(`${homeOf.entrantId}|${awayOf.entrantId}`);
    expect(padOf(reread(bootstrapWith('a', 'b')).state).pair).toBe('a|b');
  });
});
