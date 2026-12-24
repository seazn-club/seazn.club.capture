import { describe, expect, it } from 'vitest';
import { sportFor } from '@/domain/scoring/sports';
import { BadmintonMatchScreen } from '@/ui/screens/BadmintonMatchScreen';
import { CarromMatchScreen } from '@/ui/screens/CarromMatchScreen';
import { ChessMatchScreen } from '@/ui/screens/ChessMatchScreen';
import { CricketMatchScreen } from '@/ui/screens/CricketMatchScreen';
import { FootballMatchScreen } from '@/ui/screens/FootballMatchScreen';
import { GenericMatchScreen } from '@/ui/screens/GenericMatchScreen';
import { HockeyMatchScreen } from '@/ui/screens/HockeyMatchScreen';
import { IceHockeyMatchScreen } from '@/ui/screens/IceHockeyMatchScreen';
import { screenFor } from '@/ui/screens/scoringScreens';
import { TableTennisMatchScreen } from '@/ui/screens/TableTennisMatchScreen';
import { TennisMatchScreen } from '@/ui/screens/TennisMatchScreen';

// Owner ruling 38 (2026-11-02): a screen per sport, picked from a table by the sport's key. Literal keys.

describe('the sports screens table', () => {
  it('badminton is drawn by its own screen', () => {
    expect(screenFor('badminton')).toBe(BadmintonMatchScreen);
  });

  it('table tennis is drawn by its own screen, never badminton’s (plan S2-2 Task 8)', () => {
    expect(screenFor('tabletennis')).toBe(TableTennisMatchScreen);
    expect(screenFor('tabletennis')).not.toBe(screenFor('badminton'));
  });

  // Chess's key is the engine's `boardgame`, shared with every generic one-against-one game (ruling 61).
  it('chess is drawn by its own screen, under the engine’s key (plan S2-3 Task 3)', () => {
    expect(screenFor('boardgame')).toBe(ChessMatchScreen);
    expect(screenFor('boardgame')).not.toBe(screenFor('badminton'));
    expect(screenFor('boardgame')).not.toBe(screenFor('tabletennis'));
  });

  it('a cricket link opens on the cricket screen, nobody else’s (S2-4 plan Task 8)', () => {
    expect(screenFor('cricket')).toBe(CricketMatchScreen);
    for (const other of ['badminton', 'tabletennis', 'boardgame']) {
      expect(screenFor('cricket')).not.toBe(screenFor(other));
    }
  });

  it('football is drawn by its own screen, no set-based sport’s (plan S2-5 P Task 12)', () => {
    expect(screenFor('football')).toBe(FootballMatchScreen);
    for (const other of ['badminton', 'tabletennis', 'boardgame']) {
      expect(screenFor('football')).not.toBe(screenFor(other));
    }
  });

  it('tennis is drawn by its own screen, no set-based sport’s (S2-7 Task 11)', () => {
    expect(screenFor('tennis')).toBe(TennisMatchScreen);
    for (const other of ['badminton', 'tabletennis', 'volleyball']) {
      expect(screenFor('tennis')).not.toBe(screenFor(other));
    }
  });

  it('field hockey is drawn by its own screen, never football’s (S2-8 Task 8)', () => {
    expect(screenFor('hockey')).toBe(HockeyMatchScreen);
    expect(screenFor('hockey')).not.toBe(screenFor('football'));
  });

  it('ice hockey is drawn by its own screen, never field hockey’s (S2-8 Task 10)', () => {
    expect(screenFor('icehockey')).toBe(IceHockeyMatchScreen);
    expect(screenFor('icehockey')).not.toBe(screenFor('hockey'));
  });

  it('carrom is drawn by its own screen, never tennis’s (S2-9 Task 9)', () => {
    expect(screenFor('carrom')).toBe(CarromMatchScreen);
    expect(screenFor('carrom')).not.toBe(screenFor('tennis'));
  });

  it('the engine’s sport `generic` is drawn by its own screens, never carrom’s (S2-10 Task 9)', () => {
    expect(screenFor('generic')).toBe(GenericMatchScreen);
    expect(screenFor('generic')).not.toBe(screenFor('carrom'));
  });

  it('every sport the runtime scores has a screen: the table cannot fall behind the sports', () => {
    for (const key of [
      'badminton',
      'tabletennis',
      'boardgame',
      'cricket',
      'football',
      'tennis',
      'hockey',
      'icehockey',
      'carrom',
      'generic',
    ]) {
      expect(sportFor(key), key).not.toBeNull();
      expect(screenFor(key), key).not.toBeNull();
    }
  });

  it.each([
    'padel',
    '',
    'Carrom',
    'Generic',
    'Badminton',
    'chess',
    'Football',
    'soccer',
    'constructor',
    '__proto__',
  ])(
    'has no screen for %j: a sport this build does not score, an inherited name included',
    (key) => {
      expect(screenFor(key)).toBeNull();
    },
  );
});
