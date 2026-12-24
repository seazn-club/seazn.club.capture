import { describe, expect, it, vi } from 'vitest';
import type { PadRefusal } from '@/domain/scoring/padLine';
import { step } from '@/domain/scoring/scoringMatch';
import type { MatchEvent } from '@/domain/scoring/scoringMatchState';
import type { ScoringSport } from '@/domain/scoring/scoringSport';
import { badmintonSport, type BadmintonTypes } from '@/domain/scoring/badmintonSport';
import { AT, NOW, ready } from '../../../test/scoringMatchFixtures';

// A tap the display moved under (S2-10 pre-flight ruling PF1): its sport may say why, before it is asked what event the
// tap is. A sport with nothing to say has no `staleTap`, and its taps go as they always did.

const TAP: MatchEvent<BadmintonTypes> = {
  kind: 'tap',
  tap: { kind: 'rally', side: 'first' },
  key: 'k1',
  at: AT,
};

const tapOn = (more: Partial<ScoringSport<BadmintonTypes>>) => {
  const state = ready({ sport: { ...badmintonSport, ...more } });
  return { before: state, after: step(state, TAP, NOW) };
};

describe('a sport’s word on a stale tap', () => {
  it('refuses the tap with it, and queues nothing', () => {
    // The event would be null too, which says `notNow`: the sport's own word is asked first.
    const eventFor = vi.fn(() => null);
    const staleTap = vi.fn((): PadRefusal => 'scoreChanged');
    const { after } = tapOn({ staleTap, eventFor });
    expect(after.outcome).toEqual({ ok: false, refusal: 'scoreChanged' });
    expect(after.state.sync.queue.pending).toEqual([]);
    expect(eventFor).not.toHaveBeenCalled();
  });

  it('is asked of the tap and the display it lands on, and null takes the tap', () => {
    const staleTap = vi.fn(() => null);
    const { before, after } = tapOn({ staleTap });
    const fold = badmintonSport.fold({
      bootstrap: before.bootstrap!,
      ledger: before.sync.ledger,
      queued: [],
      ownEventIds: [],
      toss: null,
    });
    if (fold.kind !== 'folded') throw new Error('the fixture folds');
    expect(staleTap).toHaveBeenCalledWith({ kind: 'rally', side: 'first' }, fold.display);
    expect(after.outcome).toEqual({ ok: true });
    expect(after.state.sync.queue.pending.map((tap) => tap.key)).toEqual(['k1']);
  });

  it('a sport with none keeps `notNow` for a tap that is no event', () => {
    expect(badmintonSport).not.toHaveProperty('staleTap');
    const { after } = tapOn({ eventFor: () => null });
    expect(after.outcome).toEqual({ ok: false, refusal: 'notNow' });
  });
});
