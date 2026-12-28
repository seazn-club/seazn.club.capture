import { describe, expect, it } from 'vitest';
import type { Mode, ModeCode } from '@/domain/mode/Mode';
import { scanOutcome } from '@/domain/mode/scanOutcome';
import { dayLink, FIXTURE_DAY_TOKEN } from '../../../test/fixtures/dayCode';

const streamCode: ModeCode = {
  mode: 'stream',
  raw: '{"fake":true}',
  code: 'fx42hmnp7k2q',
  slot: 0,
  token: 'fake-token',
  expiresAt: new Date('2026-10-03T18:40:00Z'),
};
const scoringCode: ModeCode = { mode: 'scoring', raw: 'https://x/score/t', token: 't' };
/** A court code reads as a stream code: only the server's answer says it is a court (court stream §6.1). */
const courtCode: ModeCode = { ...streamCode, code: 'ct42hmnp7k2q', raw: '{"court":true}' };
const ALL: readonly Mode[] = ['stream', 'scoring', 'matchday'];
/** A phone with no capture engine (iPhone design §5.1). */
const NO_STREAM: readonly Mode[] = ['scoring', 'matchday'];
/** A made-up Match Day code, as `recognise` reads one (recognise.test.ts). */
const dayCode: ModeCode = { mode: 'matchday', raw: dayLink(), token: FIXTURE_DAY_TOKEN };

describe('scanOutcome', () => {
  it('opens the mode when the code matches the tile', () => {
    expect(scanOutcome('stream', { outcome: 'code', code: streamCode }, ALL)).toEqual({
      kind: 'open',
      code: streamCode,
    });
  });

  // Plan S2-1 Task 10: Remote Scoring is a built mode, so its code opens from its own tile in every build.
  it('opens a scoring code from the Remote Scoring tile', () => {
    expect(scanOutcome('scoring', { outcome: 'code', code: scoringCode }, ALL)).toEqual({
      kind: 'open',
      code: scoringCode,
    });
  });

  it('offers to switch when a scoring code is scanned from another tile, and a stream code from the scoring tile', () => {
    expect(scanOutcome('stream', { outcome: 'code', code: scoringCode }, ALL)).toEqual({
      kind: 'otherMode',
      tapped: 'stream',
      code: scoringCode,
    });
    expect(scanOutcome('scoring', { outcome: 'code', code: streamCode }, ALL)).toEqual({
      kind: 'otherMode',
      tapped: 'scoring',
      code: streamCode,
    });
  });

  // MD-2 Task 1: Match Day is a built mode, so its code opens from its own tile (S4 design §4).
  it('a matchday code scanned from the matchday tile opens', () => {
    expect(scanOutcome('matchday', { outcome: 'code', code: dayCode }, ALL)).toEqual({
      kind: 'open',
      code: dayCode,
    });
  });

  // Decision record ruling 2: a code for another mode is named, and the app offers to open it, both ways round.
  it('a scoring code scanned from the matchday tile offers to switch', () => {
    expect(scanOutcome('matchday', { outcome: 'code', code: scoringCode }, ALL)).toEqual({
      kind: 'otherMode',
      tapped: 'matchday',
      code: scoringCode,
    });
    expect(scanOutcome('matchday', { outcome: 'code', code: streamCode }, ALL)).toEqual({
      kind: 'otherMode',
      tapped: 'matchday',
      code: streamCode,
    });
  });

  it.each(['stream', 'scoring'] as const)(
    'a matchday code scanned from the %s tile offers to switch',
    (tapped) => {
      expect(scanOutcome(tapped, { outcome: 'code', code: dayCode }, ALL)).toEqual({
        kind: 'otherMode',
        tapped,
        code: dayCode,
      });
    },
  );

  // Every mode is built now (MD-2 Task 1), so no code `recognise` reads reaches this rule. It stays for a code whose
  // mode the build has not built, so this one is made by hand: named and told it is coming soon, never opened,
  // whichever tile was tapped.
  it('says a code of a mode not built is coming soon, whichever tile was tapped', () => {
    const later = { mode: 'later', raw: 'r', token: 't' } as unknown as ModeCode;
    for (const tapped of ['stream', 'scoring', 'matchday'] as const) {
      expect(scanOutcome(tapped, { outcome: 'code', code: later }, ALL)).toEqual({
        kind: 'comingSoon',
        tapped,
        mode: 'later',
      });
    }
  });

  it('passes the plain outcomes through with the tapped tile', () => {
    const at = new Date('2026-10-03T18:40:00Z');
    expect(scanOutcome('stream', { outcome: 'expired', mode: 'stream', at }, ALL)).toEqual({
      kind: 'expired',
      tapped: 'stream',
      mode: 'stream',
      at,
    });
    // The expired panel names the code's mode, not the tile's.
    expect(scanOutcome('matchday', { outcome: 'expired', mode: 'stream', at }, ALL)).toEqual({
      kind: 'expired',
      tapped: 'matchday',
      mode: 'stream',
      at,
    });
    expect(scanOutcome('stream', { outcome: 'foreign' }, ALL)).toEqual({
      kind: 'foreign',
      tapped: 'stream',
    });
    expect(scanOutcome('stream', { outcome: 'seaznPage' }, ALL)).toEqual({
      kind: 'seaznPage',
      tapped: 'stream',
    });
    expect(scanOutcome('stream', { outcome: 'newerVersion', mode: 'stream' }, ALL)).toEqual({
      kind: 'newerVersion',
      tapped: 'stream',
    });
  });

  describe('where Live Stream is not built', () => {
    it.each(['stream', 'scoring', 'matchday'] as const)(
      'a stream code and a court code are coming soon from the %s tile',
      (tapped) => {
        for (const code of [streamCode, courtCode]) {
          expect(scanOutcome(tapped, { outcome: 'code', code }, NO_STREAM)).toEqual({
            kind: 'comingSoon',
            tapped,
            mode: 'stream',
          });
        }
      },
    );

    it('a scoring code and a day code are unchanged', () => {
      expect(scanOutcome('scoring', { outcome: 'code', code: scoringCode }, NO_STREAM)).toEqual({
        kind: 'open',
        code: scoringCode,
      });
      expect(scanOutcome('matchday', { outcome: 'code', code: dayCode }, NO_STREAM)).toEqual({
        kind: 'open',
        code: dayCode,
      });
      expect(scanOutcome('matchday', { outcome: 'code', code: scoringCode }, NO_STREAM)).toEqual({
        kind: 'otherMode',
        tapped: 'matchday',
        code: scoringCode,
      });
    });

    it('an expired stream code is still expired, and a foreign one foreign', () => {
      const at = new Date('2026-10-03T18:40:00Z');
      expect(scanOutcome('scoring', { outcome: 'expired', mode: 'stream', at }, NO_STREAM)).toEqual(
        { kind: 'expired', tapped: 'scoring', mode: 'stream', at },
      );
      expect(scanOutcome('scoring', { outcome: 'foreign' }, NO_STREAM)).toEqual({
        kind: 'foreign',
        tapped: 'scoring',
      });
    });
  });
});
