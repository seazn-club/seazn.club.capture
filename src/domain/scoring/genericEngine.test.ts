import { foldMatch } from '@seazn/engine/core';
import { genericPadRules } from '@seazn/engine/pad';
import { generic } from '@seazn/engine/sports/generic';
import { describe, expect, it } from 'vitest';
import {
  genericCfgOf,
  genericRefusalOf,
  tallyOf,
  type GenericEngineMatch,
} from '@/domain/scoring/genericEngine';
import { envelopeOf, lineupOf } from '@/domain/scoring/setBasedEngine';
import type { Bootstrap } from '@/domain/scoring/wire';
import {
  SCORE_CFG,
  SCORE_NO_DRAWS_CFG,
  WIN_LOSS_CFG,
  WIN_LOSS_NO_DRAWS_CFG,
} from '@/services/fakeGenericPad';
import {
  AWAY,
  HOME,
  TEAMS,
  abandon,
  draw,
  final,
  forfeit,
  judgedLedgerOf,
  ledgerOf,
  points,
  settle,
  start,
  timeCalled,
  voiding,
  withCfg,
  won,
  type Spec,
} from '../../../test/genericLedger';

// The engine facts generic's two pads stand on (S2-10 plan Task 3): an engine bump that moves one fails here. Every
// number is written out from the design (§5) and the builder check, never read back from the fold.

const SIDES = { home: HOME, away: AWAY };
const NO_DRAWS = withCfg(TEAMS, SCORE_NO_DRAWS_CFG);
const WIN_LOSS = withCfg(TEAMS, WIN_LOSS_CFG);
const WIN_LOSS_NO_DRAWS = withCfg(TEAMS, WIN_LOSS_NO_DRAWS_CFG);
const TIMED = withCfg(TEAMS, { ...SCORE_CFG, timed: true });

const matchOf = (bootstrap: Bootstrap): GenericEngineMatch => {
  const { home, away } = bootstrap.sides;
  const cfg = genericCfgOf(bootstrap.cfg);
  if (home === null || away === null || cfg === null) throw new Error('the seed is a whole match');
  return {
    fixtureId: bootstrap.fixtureId,
    cfg,
    lineups: { home: lineupOf(home), away: lineupOf(away) },
  };
};

/** The engine's state after a ledger it took. */
const stateOf = (bootstrap: Bootstrap, specs: readonly Spec[]) => {
  const match = matchOf(bootstrap);
  const events = judgedLedgerOf(bootstrap, specs).map((e) => envelopeOf(match.fixtureId, e));
  return foldMatch(generic, match.cfg, match.lineups, events);
};

/** The engine's word on the last of `specs`; what stands before it is judged too, so only the last can be refused. */
const wordOn = (specs: readonly Spec[], bootstrap: Bootstrap = TEAMS): string | null => {
  judgedLedgerOf(bootstrap, specs.slice(0, -1));
  const match = matchOf(bootstrap);
  return genericRefusalOf(
    match,
    ledgerOf(specs).map((e) => envelopeOf(match.fixtureId, e)),
  );
};

const at = (home: number, away: number) => [start(), points('H', home), points('A', away)];

describe('genericCfgOf', () => {
  it.each([
    ['an empty config', {}],
    ['nothing', null],
    ['a mode with no word on draws', { resultMode: 'score' }],
  ])('answers null, never a throw, for %s', (_name, raw) => {
    expect(genericCfgOf(raw)).toBeNull();
  });

  it.each([
    [SCORE_CFG, 'score', true],
    [SCORE_NO_DRAWS_CFG, 'score', false],
    [WIN_LOSS_CFG, 'win_loss', true],
    [WIN_LOSS_NO_DRAWS_CFG, 'win_loss', false],
  ])('reads %j', (raw, resultMode, allowDraws) => {
    expect(genericCfgOf(raw)).toMatchObject({ resultMode, allowDraws });
  });
});

describe('the engine’s pad rules', () => {
  it('has 500 as the highest score to type and 50 as the most in one tap', () => {
    expect(genericPadRules.maxPlausibleScore).toBe(500);
    expect(genericPadRules.maxTallyStep).toBe(50);
  });
});

describe('genericRefusalOf, a scored match', () => {
  it('has no word on an empty stream', () => {
    expect(genericRefusalOf(matchOf(TEAMS), [])).toBeNull();
  });

  it.each([
    ['a winner over 30–30, draws allowed', [...at(30, 30), won('H')], TEAMS],
    ['a winner over 30–30, no draws', [...at(30, 30), won('H')], NO_DRAWS],
    ['End match with no tally', [start(), settle()], TEAMS],
    ['End match at 30–30, no draws', [...at(30, 30), settle()], NO_DRAWS],
    ['a point off a side at 0', [start(), points('H', -1)], TEAMS],
    ['a void that would leave a side below 0', [...at(1, 1), points('H', -1), voiding(2)], TEAMS],
  ])('refuses %s', (_name, specs, bootstrap) => {
    expect(wordOn(specs, bootstrap)).toBe('INVALID_EVENT');
  });

  it.each([
    ['End match at 30–30, draws allowed', [...at(30, 30), settle()]],
    ['a typed 42–38 over 24–21', [...at(24, 21), final(42, 38)]],
    ['a point before the start', [points('H', 1)]],
  ])('takes %s', (_name, specs) => {
    expect(wordOn(specs)).toBeNull();
  });

  it('refuses a point after a result, and takes it again once the result is voided', () => {
    const ended = [...at(24, 21), settle()];
    expect(wordOn([...ended, points('H', 1)])).toBe('ALREADY_DECIDED');
    expect(wordOn([...ended, voiding(4), points('H', 1)])).toBeNull();
  });
});

describe('genericRefusalOf, a match won or lost', () => {
  it.each([
    ['a winner', [start(), won('A')], WIN_LOSS_NO_DRAWS],
    ['a draw where one is allowed', [start(), draw()], WIN_LOSS],
    ['the side ahead 2–0', [start(), points('H', 2), won('H')], WIN_LOSS],
  ])('takes %s', (_name, specs, bootstrap) => {
    expect(wordOn(specs, bootstrap)).toBeNull();
  });

  it.each([
    ['a draw where none is allowed', [start(), draw()], WIN_LOSS_NO_DRAWS],
    ['the side behind 0–2', [start(), points('H', 2), won('A')], WIN_LOSS],
    ['a draw at 2–0', [start(), points('H', 2), draw()], WIN_LOSS],
  ])('refuses %s', (_name, specs, bootstrap) => {
    expect(wordOn(specs, bootstrap)).toBe('INVALID_EVENT');
  });
});

describe('the engine’s state', () => {
  it('keeps the tally under a typed score, and gives it back when that is voided', () => {
    const typed = [...at(24, 21), final(42, 38)];
    expect(stateOf(TEAMS, typed)).toMatchObject({
      phase: 'done',
      score: { home: 42, away: 38 },
      running: { home: 24, away: 21 },
    });
    expect(stateOf(TEAMS, [...typed, voiding(4)])).toMatchObject({
      phase: 'live',
      score: null,
      outcome: null,
      running: { home: 24, away: 21 },
    });
  });

  it('gives the match to the side the builders name', () => {
    expect(stateOf(WIN_LOSS, [start(), won('A')]).outcome).toMatchObject({
      kind: 'win',
      winner: 'ent-away',
      loser: 'ent-home',
    });
    expect(stateOf(TEAMS, [...at(4, 2), forfeit('A', 'retired')]).outcome).toMatchObject({
      kind: 'award',
      winner: 'ent-home',
      loser: 'ent-away',
    });
  });

  it('is abandoned by an abandon, and takes a Time on a timed match only', () => {
    expect(stateOf(TEAMS, [...at(4, 2), abandon()]).phase).toBe('abandoned');
    expect(wordOn([...at(4, 2), timeCalled()], TIMED)).toBeNull();
    expect(wordOn([...at(4, 2), timeCalled()])).toBe('INVALID_EVENT');
  });
});

describe('tallyOf', () => {
  const PLAYED = [start(), points('H', 1), points('H', 3), points('A', 2)];

  it.each([
    ['the points, home first', PLAYED, TEAMS, { first: 4, second: 2 }],
    ['less a point taken off', [...PLAYED, points('H', -1)], TEAMS, { first: 3, second: 2 }],
    ['without a voided +3', [...PLAYED, voiding(3)], TEAMS, { first: 1, second: 2 }],
    ['whatever result stands', [...PLAYED, final(42, 38)], TEAMS, { first: 4, second: 2 }],
    ['after a Time', [...PLAYED, timeCalled()], TIMED, { first: 4, second: 2 }],
    ['after an abandon', [...PLAYED, abandon()], TEAMS, { first: 4, second: 2 }],
    ['in a win/loss match', [...PLAYED, won('H')], WIN_LOSS, { first: 4, second: 2 }],
    ['0–0 with no point', [start()], TEAMS, { first: 0, second: 0 }],
    // Only the points are folded: a win/loss result alone would be refused in a scored match.
    ['0–0 under a winner alone', [start(), won('A')], WIN_LOSS, { first: 0, second: 0 }],
  ])('reads %s', (_name, specs, bootstrap, tally) => {
    expect(tallyOf(judgedLedgerOf(bootstrap, specs), SIDES)).toEqual(tally);
  });

  it('reads an empty ledger as 0–0', () => {
    expect(tallyOf([], SIDES)).toEqual({ first: 0, second: 0 });
  });

  it('is null, never a throw, for entrants that are not the ledger’s', () => {
    const ledger = judgedLedgerOf(TEAMS, PLAYED);
    expect(tallyOf(ledger, { home: 'ent-new-home', away: 'ent-new-away' })).toBeNull();
  });

  it('is null for a point the engine cannot read', () => {
    const odd = { type: 'generic.score', payload: { by: HOME, points: 'two' } };
    expect(tallyOf(ledgerOf([start(), odd]), SIDES)).toBeNull();
  });
});
