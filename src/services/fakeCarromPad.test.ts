import { foldEpochOf } from '@seazn/engine/sport';
import { describe, expect, it } from 'vitest';
import type { AppendBody } from '@/domain/scoring/wire';
import { ICF_CFG, doublesSeed, singlesSeed } from '@/services/fakeCarromPad';
import { createFakeScoringPort, type FakeMatchSeed } from '@/services/fakeScoringPort';
import type { ScoringLink } from '@/services/scoringPort';
import { FAKE_SCORING_SECRET } from '../../test/fakeScoringLinkPort';

// Carrom's seeds for the fake scoring server (S2-9 plan Task 3): matches the real engine judges, with the sides the pad
// names. Every expected value is written out.

const LINK: ScoringLink = { origin: 'https://stg.seaznsports.com', token: FAKE_SCORING_SECRET };

const body = (expected_seq: number, type: string, payload: unknown = {}): AppendBody => ({
  expected_seq,
  type,
  payload,
  idempotency_key: `cr-${expected_seq}-${type}`,
  engine_epoch: foldEpochOf('carrom'),
  rules_version: 0,
});

const bootstrapOf = async (seed: FakeMatchSeed) => {
  const result = await createFakeScoringPort(seed).bootstrap(LINK);
  if (result.kind !== 'ok') throw new Error(`no bootstrap: ${result.kind}`);
  return result.bootstrap;
};

describe('the seeds', () => {
  it('singles: carrom, Club 29, one player a side', async () => {
    const match = await bootstrapOf(singlesSeed());
    expect([match.sportKey, match.epochRequired]).toEqual(['carrom', foldEpochOf('carrom')]);
    expect(match.cfg).toEqual({ gameTo: 29, queenPoints: 5, queenCapAt: 24 });
    expect([match.sides.home?.name, match.sides.away?.name]).toEqual(['Meena Arora', 'Ravi Anand']);
    expect([match.sides.home?.entrantId, match.sides.away?.entrantId]).toEqual([
      'ent-home',
      'ent-away',
    ]);
  });

  it('doubles: one entrant a side, with two members', async () => {
    const { sides } = await bootstrapOf(doublesSeed());
    expect([sides.home?.kind, sides.home?.members.length]).toEqual(['pair', 2]);
    expect([sides.away?.kind, sides.away?.members.length]).toEqual(['pair', 2]);
  });

  it('take a config, an id and what other scorers wrote', async () => {
    const match = await bootstrapOf(
      singlesSeed({
        cfg: ICF_CFG,
        fixtureId: 'fx-icf',
        events: [{ type: 'core.start', payload: {} }],
      }),
    );
    expect([match.cfg, match.fixtureId, match.lastSeq, match.status]).toEqual([
      {},
      'fx-icf',
      1,
      'in_play',
    ]);
  });
});

describe('the fake server judges carrom with the engine', () => {
  it('takes the toss, the start and a board, and refuses a second toss with the engine’s word', async () => {
    const port = createFakeScoringPort(doublesSeed({ fixtureId: 'fx-judge' }));
    const send = (seq: number, type: string, payload?: unknown) =>
      port.append(LINK, 'fx-judge', body(seq, type, payload));
    const taken = { kind: 'accepted' };
    expect(await send(0, 'carrom.toss', { firstBreak: 'ent-away' })).toMatchObject(taken);
    expect(await send(1, 'carrom.toss', { firstBreak: 'ent-home' })).toEqual({
      kind: 'refused',
      status: 422,
      code: 'INVALID_EVENT',
    });
    expect(await send(1, 'core.start')).toMatchObject(taken);
    expect(
      await send(2, 'carrom.board.summary', { winner: 'ent-home', opponentCoinsLeft: 4 }),
    ).toMatchObject(taken);
  });

  it('a seed with a config the engine refuses is a bad seed, and throws', () => {
    expect(() => createFakeScoringPort(singlesSeed({ cfg: { bestOf: 2 } }))).toThrow(/bestOf/);
  });
});
