import { describe, expect, it } from 'vitest';
import { badmintonSport } from '@/domain/scoring/badmintonSport';
import { carromSport } from '@/domain/scoring/carromSport';
import { chessSport } from '@/domain/scoring/chessSport';
import { cricketSport } from '@/domain/scoring/cricketSport';
import { footballSport } from '@/domain/scoring/footballSport';
import { genericSport } from '@/domain/scoring/genericSport';
import { hockeySport } from '@/domain/scoring/hockeySport';
import { iceHockeySport } from '@/domain/scoring/iceHockeySport';
import { sportFor } from '@/domain/scoring/sports';
import { tableTennisSport } from '@/domain/scoring/tableTennisSport';
import { tennisSport } from '@/domain/scoring/tennisSport';

// The sports this build scores (owner, 2026-11-02: pad per sport): one table by the bootstrap's sport_key. Badminton and
// table tennis (S2-2), chess (S2-3, under the engine's key `boardgame`), cricket (S2-4) and football (S2-5) are its five rows.

describe('sportFor', () => {
  it('names badminton by its key', () => {
    expect(sportFor('badminton')).toBe(badmintonSport);
  });

  it('names table tennis by its key', () => {
    expect(sportFor('tabletennis')).toBe(tableTennisSport);
  });

  it('names chess by the engine’s key for it, boardgame, not by chess', () => {
    expect(sportFor('boardgame')).toBe(chessSport);
    expect(sportFor('chess')).toBeNull();
  });

  it('names cricket by its key', () => {
    expect(sportFor('cricket')).toBe(cricketSport);
  });

  it('names football by its key', () => {
    expect(sportFor('football')).toBe(footballSport);
    expect(sportFor('Football')).toBeNull();
  });

  it('names tennis by its key', () => {
    expect(sportFor('tennis')).toBe(tennisSport);
    expect(sportFor('Tennis')).toBeNull();
  });

  it('names field hockey by its key', () => {
    expect(sportFor('hockey')).toBe(hockeySport);
  });

  it('names ice hockey by its key, never as field hockey', () => {
    expect(sportFor('icehockey')).toBe(iceHockeySport);
    expect(sportFor('iceHockey')).toBeNull();
  });

  it('names carrom by its key', () => {
    expect(sportFor('carrom')).toBe(carromSport);
    expect(sportFor('Carrom')).toBeNull();
  });

  it('names generic by its key', () => {
    expect(sportFor('generic')).toBe(genericSport);
    expect(sportFor('Generic')).toBeNull();
  });

  it.each(['quidditch', '', 'Badminton', 'constructor', 'toString'])(
    'is null for %j: a sport this build does not score, or no row of the table',
    (key) => {
      expect(sportFor(key)).toBeNull();
    },
  );
});
