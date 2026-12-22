import type { PeriodShortWord } from '@/domain/scoring/periodTypes';

/**
 * How ice hockey's classes are drawn short (S2-8 design §6.2; ruling R19), ready for the sport's facts (plan Task 9),
 * which take it over. A minor's or a major's word is its length. A match penalty's is its own, since its minutes would
 * read as a major. An organiser's class has none, and shows its own key.
 */
const WORDS: Readonly<Record<string, PeriodShortWord>> = {
  minor: 'minutes',
  bench_minor: 'minutes',
  double_minor: 'minutes',
  major: 'minutes',
  misconduct: 'misconduct',
  game_misconduct: 'game_misconduct',
  match: 'match',
};

export const iceHockeyShortWordOf = (suspensionClass: string): PeriodShortWord | null =>
  WORDS[suspensionClass] ?? null;
