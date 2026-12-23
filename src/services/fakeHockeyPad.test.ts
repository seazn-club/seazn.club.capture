import { describe, expect, it } from 'vitest';
import type { AppendBody, Bootstrap } from '@/domain/scoring/wire';
import { hockeySeed } from '@/services/fakeHockeyPad';
import { AWAY_ENTRANT, HOME_ENTRANT } from '@/services/fakePeriodPad';
import { createFakeScoringPort } from '@/services/fakeScoringPort';
import type { ScoringLink } from '@/services/scoringPort';
import { FAKE_SCORING_SECRET } from '../../test/fakeScoringLinkPort';

const LINK: ScoringLink = { origin: 'https://stg.seaznsports.com', token: FAKE_SCORING_SECRET };
const FIXTURE = 'fake-hockey';

type Port = ReturnType<typeof createFakeScoringPort>;

/** A body for the tap after `expected_seq`, with field hockey's epoch at engine 12.1.0 (5) and the seed's rules. */
const body = (expected_seq: number, type: string, payload: unknown = {}): AppendBody => ({
  expected_seq,
  type,
  payload,
  idempotency_key: `hockey-key-${expected_seq}-${type}`,
  engine_epoch: 5,
  rules_version: 0,
});

async function bootstrapOf(port: Port): Promise<Bootstrap> {
  const answer = await port.bootstrap(LINK);
  if (answer.kind !== 'ok') throw new Error(`no bootstrap: ${answer.kind}`);
  return answer.bootstrap;
}

describe('fakeHockeyPad', () => {
  it('seeds a match nobody has touched, with both team sheets', async () => {
    const bootstrap = await bootstrapOf(createFakeScoringPort(hockeySeed()));
    expect(bootstrap).toMatchObject({
      fixtureId: FIXTURE,
      sportKey: 'hockey',
      epochRequired: 5,
      screen: 'pad',
      lastSeq: 0,
      status: 'scheduled',
    });
    const rows = bootstrap.sides.home?.lineup ?? [];
    expect(rows.filter((row) => row.slot === 'starting')).toHaveLength(11);
    expect(rows.filter((row) => row.slot === 'bench')).toHaveLength(5);
    expect(rows.filter((row) => row.positionKey === 'GK').map((row) => row.personId)).toEqual([
      `${HOME_ENTRANT}-p1`,
    ]);
  });

  it.each([
    ['noSlots', 16],
    ['none', 0],
  ] as const)('with sheet %s it sends %i rows and no slot', async (sheet, rows) => {
    const { sides } = await bootstrapOf(createFakeScoringPort(hockeySeed({ sheet })));
    expect(sides.home?.lineup).toHaveLength(rows);
    expect(sides.home?.lineup.some((row) => row.slot !== undefined)).toBe(false);
  });

  it('judges a tap with the engine’s own field hockey', async () => {
    const port = createFakeScoringPort(hockeySeed());
    expect(await port.append(LINK, FIXTURE, body(0, 'core.start'))).toMatchObject({
      kind: 'accepted',
      seq: 1,
    });
    expect(await port.append(LINK, FIXTURE, body(1, 'hockey.goal', { by: AWAY_ENTRANT }))).toEqual({
      kind: 'refused',
      status: 422,
      code: 'GOAL_KIND_REQUIRED',
    });
    const corner = { by: AWAY_ENTRANT, kind: 'pc', person: `${AWAY_ENTRANT}-p12` };
    expect(await port.append(LINK, FIXTURE, body(1, 'hockey.goal', corner))).toMatchObject({
      kind: 'accepted',
      seq: 2,
    });
  });

  // The lineups are the team sheet's, so the engine knows the bench from the pitch: a starter cannot come on.
  it('folds with the team sheets', async () => {
    const port = createFakeScoringPort(hockeySeed());
    await port.append(LINK, FIXTURE, body(0, 'core.start'));
    const swap = (off: number, on: number) => ({
      side: HOME_ENTRANT,
      off: `${HOME_ENTRANT}-p${off}`,
      on: { personId: `${HOME_ENTRANT}-p${on}`, slot: 'starting', orderNo: on },
    });
    expect(
      await port.append(LINK, FIXTURE, body(1, 'core.lineup.substitution', swap(9, 10))),
    ).toMatchObject({ kind: 'refused', status: 422 });
    expect(
      await port.append(LINK, FIXTURE, body(1, 'core.lineup.substitution', swap(9, 12))),
    ).toMatchObject({ kind: 'accepted' });
  });
});
