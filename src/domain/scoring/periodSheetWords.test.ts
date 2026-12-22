import { describe, expect, it } from 'vitest';
import type { PeriodReasonWord, PeriodSheetWord } from '@/domain/scoring/periodPadTypes';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';

/** The words the period sports' step sheets name (S2-8 plan Task 5): under both prefixes, in four languages. */
describe('the words', () => {
  // Every word by name: one the sheets gain does not compile until it is here.
  const SHEET: Record<PeriodSheetWord, true> = {
    whichGoal: true,
    fieldGoal: true,
    ownGoal: true,
    whoScored: true,
    whoPutItIn: true,
    dontKnow: true,
    emptyNet: true,
    firstAssist: true,
    noAssist: true,
    secondAssist: true,
    noSecondAssist: true,
    of: true,
    shot: true,
    whoTookIt: true,
    addsNoGoal: true,
    retake: true,
    whichClass: true,
    whoServes: true,
    escalated: true,
    reason: true,
    noReason: true,
    chosen: true,
    chosenMinutes: true,
    minuteLess: true,
    minuteMore: true,
    endEarly: true,
    endFirst: true,
    endAgain: true,
  };
  const REASON: Record<PeriodReasonWord, true> = {
    tripping: true,
    hooking: true,
    holding: true,
    holding_the_stick: true,
    slashing: true,
    high_sticking: true,
    cross_checking: true,
    roughing: true,
    elbowing: true,
    charging: true,
    boarding: true,
    checking_from_behind: true,
    interference: true,
    delay_of_game: true,
    too_many_men: true,
    unsportsmanlike_conduct: true,
    fighting: true,
    illegal_equipment: true,
    obstruction: true,
    dangerous_play: true,
    dissent: true,
    time_wasting: true,
    other: true,
  };

  it.each([
    ['en', en],
    ['es', es],
    ['fr', fr],
    ['nl', nl],
  ])('%s has every one under both sports’ prefixes', (_language, dictionary) => {
    for (const copy of ['hockey', 'iceHockey']) {
      const keys = [
        ...Object.keys(SHEET).map((word) => `scoring.${copy}.sheet.${word}`),
        ...Object.keys(REASON).map((word) => `scoring.${copy}.reason.${word}`),
      ];
      expect(keys.filter((key) => !(key in dictionary))).toEqual([]);
    }
  });

  it('field hockey says Card, ice hockey Penalty', () => {
    expect(en['scoring.hockey.sheet.whichClass']).toBe('Which card? · {team}');
    expect(en['scoring.iceHockey.sheet.whichClass']).toBe('Which penalty? · {team}');
  });
});
