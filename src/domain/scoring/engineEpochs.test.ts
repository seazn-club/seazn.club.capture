import { foldEpochOf } from '@seazn/engine/sport';
import { describe, expect, it } from 'vitest';
import { badmintonSport } from '@/domain/scoring/badmintonSport';
import { carromSport } from '@/domain/scoring/carromSport';
import { chessSport } from '@/domain/scoring/chessSport';
import { cricketSport } from '@/domain/scoring/cricketSport';
import { footballSport } from '@/domain/scoring/footballSport';
import { genericSport } from '@/domain/scoring/genericSport';
import { hockeySport } from '@/domain/scoring/hockeySport';
import { iceHockeySport } from '@/domain/scoring/iceHockeySport';
import { tableTennisSport } from '@/domain/scoring/tableTennisSport';
import { tennisSport } from '@/domain/scoring/tennisSport';
import { volleyballSport } from '@/domain/scoring/volleyballSport';

// Every tap carries its sport's fold epoch, and the server's 426 gate refuses a write below its own (S2 ruling 8). The
// numbers are literals copied by hand from the engine's `fold-epoch` at the release this build pins (13.0.0), never read
// back from the engine: an engine bump that moves an epoch fails here and is read on purpose.
describe('the engine’s epochs are the ones each sport sends', () => {
  it('badminton 3 and table tennis 3 (12.0.0: Time), chess (boardgame) 5', () => {
    expect(badmintonSport.epoch).toBe(3);
    expect(tableTennisSport.epoch).toBe(3);
    expect(chessSport.epoch).toBe(5);
  });

  it('cricket 4: 4.0.0 raised it to 3 for the mid-over bowler change (phone ruling 75), 6.0.0 to 4 (CK-SO-4)', () => {
    expect(foldEpochOf('cricket')).toBe(4);
    expect(cricketSport.epoch).toBe(4);
  });

  it('football 5: W2e T32 raised it to 4 (a lineup event is judged against football’s own pitch), 7.0.0 to 5 (extraTimeSubs)', () => {
    expect(foldEpochOf('football')).toBe(5);
    expect(footballSport.epoch).toBe(5);
  });

  // Literal 1, copied by hand; the Task 2 seeds read the engine's own number, so this is the one that can catch a bump.
  it('volleyball 1, as at engine 7.0.0', () => {
    expect(foldEpochOf('volleyball')).toBe(1);
    expect(volleyballSport.epoch).toBe(1);
  });

  // Literal 5, copied by hand from the release; Task 3's seeds read the engine's own number.
  it('tennis 5, as at engine 12.0.0 (Time; 4: a set summary hands the serve on)', () => {
    expect(foldEpochOf('tennis')).toBe(5);
    expect(tennisSport.epoch).toBe(5);
  });

  // Literal 5, copied by hand from the release.
  it('field hockey 5, as at engine 12.1.0', () => {
    expect(foldEpochOf('hockey')).toBe(5);
    expect(hockeySport.epoch).toBe(5);
  });

  // Literal 4, copied by hand from the release.
  it('ice hockey 4, as at engine 13.0.0 (which penalty a goal ends)', () => {
    expect(foldEpochOf('icehockey')).toBe(4);
    expect(iceHockeySport.epoch).toBe(4);
  });

  // Literal 5, copied by hand from the release.
  it('carrom 5, as at engine 12.1.0', () => {
    expect(foldEpochOf('carrom')).toBe(5);
    expect(carromSport.epoch).toBe(5);
  });

  // Literal 5, copied by hand from the release.
  it('generic 5, as at engine 12.1.0', () => {
    expect(foldEpochOf('generic')).toBe(5);
    expect(genericSport.epoch).toBe(5);
  });
});
