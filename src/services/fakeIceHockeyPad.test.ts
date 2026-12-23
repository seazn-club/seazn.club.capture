import { describe, expect, it } from 'vitest';
import type { AppendBody, Bootstrap } from '@/domain/scoring/wire';
import { iceHockeySeed } from '@/services/fakeIceHockeyPad';
import { AWAY_ENTRANT, HOME_ENTRANT } from '@/services/fakePeriodPad';
import { createFakeScoringPort } from '@/services/fakeScoringPort';
import type { ScoringLink } from '@/services/scoringPort';
import { FAKE_SCORING_SECRET } from '../../test/fakeScoringLinkPort';

const LINK: ScoringLink = { origin: 'https://stg.seaznsports.com', token: FAKE_SCORING_SECRET };
const FIXTURE = 'fake-icehockey';

type Port = ReturnType<typeof createFakeScoringPort>;

/** A body for the tap after `expected_seq`, with ice hockey's epoch at engine 12.1.0 (3) and the seed's rules. */
const body = (expected_seq: number, type: string, payload: unknown = {}): AppendBody => ({
  expected_seq,
  type,
  payload,
  idempotency_key: `icehockey-key-${expected_seq}-${type}`,
  engine_epoch: 3,
  rules_version: 0,
});

async function bootstrapOf(port: Port): Promise<Bootstrap> {
  const answer = await port.bootstrap(LINK);
  if (answer.kind !== 'ok') throw new Error(`no bootstrap: ${answer.kind}`);
  return answer.bootstrap;
}

describe('fakeIceHockeyPad', () => {
  it('seeds a match nobody has touched, with both team sheets', async () => {
    const bootstrap = await bootstrapOf(createFakeScoringPort(iceHockeySeed()));
    expect(bootstrap).toMatchObject({
      fixtureId: FIXTURE,
      sportKey: 'icehockey',
      epochRequired: 3,
      screen: 'pad',
      lastSeq: 0,
      status: 'scheduled',
    });
    const rows = bootstrap.sides.home?.lineup ?? [];
    expect(rows.filter((row) => row.slot === 'starting')).toHaveLength(6);
    expect(rows.filter((row) => row.slot === 'bench')).toHaveLength(10);
    expect(rows.filter((row) => row.positionKey === 'G').map((row) => row.personId)).toEqual([
      `${HOME_ENTRANT}-p1`,
    ]);
  });

  it.each([
    ['noSlots', 16],
    ['none', 0],
  ] as const)('with sheet %s it sends %i rows and no slot', async (sheet, rows) => {
    const { sides } = await bootstrapOf(createFakeScoringPort(iceHockeySeed({ sheet })));
    expect(sides.home?.lineup).toHaveLength(rows);
    expect(sides.home?.lineup.some((row) => row.slot !== undefined)).toBe(false);
  });

  it('judges a tap with the engine’s own ice hockey: a goal needs no kind, and names two assists at most', async () => {
    const port = createFakeScoringPort(iceHockeySeed());
    expect(await port.append(LINK, FIXTURE, body(0, 'core.start'))).toMatchObject({
      kind: 'accepted',
      seq: 1,
    });
    const goal = (...assists: number[]) => ({
      by: AWAY_ENTRANT,
      person: `${AWAY_ENTRANT}-p9`,
      assists: assists.map((n) => `${AWAY_ENTRANT}-p${n}`),
    });
    expect(
      await port.append(LINK, FIXTURE, body(1, 'icehockey.goal', goal(7, 4, 5))),
    ).toMatchObject({ kind: 'refused', status: 422 });
    expect(await port.append(LINK, FIXTURE, body(1, 'icehockey.goal', goal(7, 4)))).toMatchObject({
      kind: 'accepted',
      seq: 2,
    });
  });

  // The lineups are the team sheet's, so the engine knows the bench from the ice: a starter cannot come on.
  it('folds with the team sheets', async () => {
    const port = createFakeScoringPort(iceHockeySeed());
    await port.append(LINK, FIXTURE, body(0, 'core.start'));
    const swap = (off: number, on: number) => ({
      side: HOME_ENTRANT,
      off: `${HOME_ENTRANT}-p${off}`,
      on: { personId: `${HOME_ENTRANT}-p${on}`, slot: 'starting', orderNo: on },
    });
    expect(
      await port.append(LINK, FIXTURE, body(1, 'core.lineup.substitution', swap(5, 6))),
    ).toMatchObject({ kind: 'refused', status: 422 });
    expect(
      await port.append(LINK, FIXTURE, body(1, 'core.lineup.substitution', swap(5, 12))),
    ).toMatchObject({ kind: 'accepted' });
  });
});
