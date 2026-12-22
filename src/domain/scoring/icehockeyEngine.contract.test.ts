import { icehockey } from '@seazn/engine/sports/icehockey';
import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { outcomesOf, periodModule } from '@/domain/scoring/periodEngine';
import type { PeriodSport } from '@/domain/scoring/periodTypes';

/**
 * What the shared period files rely on of the engine's ice hockey, held before the sport has facts of its own (S2-8 design
 * §6.4), so an engine bump that moves one fails here. The words are the design's, written out.
 */
const ICE: PeriodSport = {
  ...HOCKEY,
  key: 'icehockey',
  copy: 'iceHockey',
  module: periodModule(icehockey),
};

describe('the outcomes the sheets read from the schemas', () => {
  it('a set piece has a post and no block; a shot a block and no post', () => {
    expect(outcomesOf(ICE, 'set_piece')).toEqual(['scored', 'saved', 'missed', 'post']);
    expect(outcomesOf(ICE, 'shot')).toEqual(['scored', 'saved', 'missed', 'blocked']);
  });
});
