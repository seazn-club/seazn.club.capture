import { describe, expect, it, vi } from 'vitest';
import { ledgerOf, start } from '../../../test/carromLedger';
import { folding } from '../../../test/carromPadFixtures';

// A throw from this build's own code inside the fold is a bug, not an unreadable ledger (tennis's rule, tennisFold.ours):
// the engine's fold is stood in for here so that it hands the callback a state our code cannot read. A file of its own,
// since the stand-in is the whole file's.

const engine = vi.hoisted(() => ({ broken: true }));

vi.mock('@seazn/engine/core', async (importActual) => {
  const actual = await importActual<typeof import('@seazn/engine/core')>();
  return {
    ...actual,
    foldMatchWithStoppage: (...args: Parameters<typeof actual.foldMatchWithStoppage>) => {
      if (!engine.broken) return actual.foldMatchWithStoppage(...args);
      // No `games`: reading them is a TypeError in OUR callback.
      args[4]?.onFolded?.({} as never, args[3][0] as never, {} as never);
      throw new Error('unreachable');
    },
  };
});

describe('a bug in the fold’s own callback', () => {
  const ledger = ledgerOf([start()]);

  it('is rethrown, not answered as an unfoldable ledger', () => {
    engine.broken = true;
    expect(() => folding({ ledger })).toThrow(TypeError);
  });

  it('and the same input folds when the engine hands the callback a real state', () => {
    engine.broken = false;
    expect(folding({ ledger })).toMatchObject({ kind: 'folded' });
  });
});
