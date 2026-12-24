import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TAKEN, refusing, type PadOutcome } from '@/domain/scoring/padLine';
import type { PadSide } from '@/domain/scoring/padView';
import { useTossStart, useUndoWithToss, type TossTap } from '@/hooks/usePadToss';
import type { ScoringRunner } from '@/hooks/scoringRunner';
import type { Logger } from '@/services/logger';

/** The toss before the start (S2-9 Task 1), over a plain sender: which taps are made, in which order, and what is warned. */

function fakes() {
  const warn = vi.fn<Logger['warn']>();
  const logger: Logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    protect: vi.fn(),
    protectLink: vi.fn(),
    release: vi.fn(),
  };
  const tap = vi.fn<(tap: TossTap) => PadOutcome>(() => TAKEN);
  const undo = vi.fn<() => PadOutcome>(() => TAKEN);
  // The bounce memory's opening tap, with no window: what it was named, and the outcome of what it made.
  const opened: { tap: string; outcome: PadOutcome }[] = [];
  const opening = (name: string, make: () => PadOutcome): boolean => {
    const outcome = make();
    opened.push({ tap: name, outcome });
    return outcome.ok;
  };
  return { warn, logger, sender: { tap, undo }, tap, undo, opened, opening };
}

function fakeRunner() {
  const dispatch = vi.fn<ScoringRunner['dispatch']>(() => null);
  const runner: ScoringRunner = {
    fixtureId: 'fx-1',
    mode: 'focused',
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(),
    dispatch,
    subscribe: () => () => undefined,
    snapshot: () => ({ kind: 'loading' }),
    link: () => null,
  };
  return { runner, dispatch };
}

type Pad = { readonly toss: PadSide | null; readonly needsToss: boolean };

function startHook(initialProps: Pad, runner: ScoringRunner | null = null) {
  const f = fakes();
  const hook = renderHook(
    ({ toss, needsToss }: Pad) =>
      useTossStart(runner, f.sender, { toss, needsToss }, f.opening, f.logger),
    { initialProps },
  );
  return { ...f, ...hook };
}

describe('useTossStart', () => {
  it('makes no tap while the toss is needed and nobody is picked', () => {
    const { result, tap, opened } = startHook({ toss: null, needsToss: true });
    act(() => result.current.start());
    expect(tap).not.toHaveBeenCalled();
    expect(opened).toEqual([]);
  });

  it('sends the pick before the start, both from one opening tap', () => {
    const { result, tap, opened, warn } = startHook({ toss: 'second', needsToss: true });
    act(() => result.current.start());
    expect(tap.mock.calls).toEqual([[{ kind: 'toss', side: 'second' }], [{ kind: 'start' }]]);
    expect(opened).toEqual([{ tap: 'start', outcome: { ok: true } }]);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each<PadSide | null>([null, 'first'])(
    'sends the start alone when no toss is needed (pick: %s)',
    (toss) => {
      const { result, tap, opened } = startHook({ toss, needsToss: false });
      act(() => result.current.start());
      expect(tap.mock.calls).toEqual([[{ kind: 'start' }]]);
      expect(opened).toHaveLength(1);
    },
  );

  it('still sends the start after a refused toss, and warns', () => {
    const { result, tap, warn, opened } = startHook({ toss: 'first', needsToss: true });
    tap.mockReturnValueOnce(refusing('notNow'));
    act(() => result.current.start());
    expect(tap.mock.calls).toEqual([[{ kind: 'toss', side: 'first' }], [{ kind: 'start' }]]);
    expect(warn.mock.calls).toEqual([['scoring.toss-refused']]);
    expect(opened).toEqual([{ tap: 'start', outcome: { ok: true } }]);
  });

  it("answers with the start's refusal, not the toss's success", () => {
    const { result, tap, opened, warn } = startHook({ toss: 'first', needsToss: true });
    tap.mockReturnValueOnce(TAKEN).mockReturnValueOnce(refusing('notNow'));
    act(() => result.current.start());
    expect(opened).toEqual([{ tap: 'start', outcome: { ok: false, refusal: 'notNow' } }]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('starts with the pick made since the last render', () => {
    const { result, rerender, tap } = startHook({ toss: null, needsToss: true });
    rerender({ toss: 'second', needsToss: true });
    act(() => result.current.start());
    expect(tap.mock.calls[0]).toEqual([{ kind: 'toss', side: 'second' }]);
  });

  it('hands the pick to the match, and does nothing with no runner', () => {
    const { runner, dispatch } = fakeRunner();
    const { result } = startHook({ toss: null, needsToss: true }, runner);
    act(() => result.current.pickServer('second'));
    expect(dispatch.mock.calls).toEqual([[{ kind: 'pickServer', side: 'second' }]]);
    const none = startHook({ toss: null, needsToss: true });
    expect(() => none.result.current.pickServer('first')).not.toThrow();
  });

  it('keeps its callbacks over a render that changes neither field', () => {
    const { result, rerender } = startHook({ toss: 'first', needsToss: true });
    const before = result.current;
    rerender({ toss: 'first', needsToss: true });
    expect(result.current).toBe(before);
  });
});

type Stands = { readonly startIsLast: boolean; readonly notStarted: boolean };
const PLAYING: Stands = { startIsLast: true, notStarted: false };
const UNSTARTED: Stands = { startIsLast: false, notStarted: true };

function undoHook(initialProps: Stands) {
  const f = fakes();
  const hook = renderHook(
    ({ startIsLast, notStarted }: Stands) =>
      useUndoWithToss(f.sender, { startIsLast, notStarted }, f.logger),
    { initialProps },
  );
  return { ...f, ...hook };
}

describe('useUndoWithToss', () => {
  it("takes the toss once the start's Undo has taken effect, and only once", () => {
    const { result, rerender, undo, warn } = undoHook(PLAYING);
    act(() => expect(result.current()).toEqual({ ok: true }));
    expect(undo).toHaveBeenCalledTimes(1);
    rerender({ startIsLast: false, notStarted: false });
    expect(undo).toHaveBeenCalledTimes(1);
    rerender(UNSTARTED);
    expect(undo).toHaveBeenCalledTimes(2);
    rerender(PLAYING);
    rerender(UNSTARTED);
    expect(undo).toHaveBeenCalledTimes(2);
    expect(warn).not.toHaveBeenCalled();
  });

  it('owes nothing after a refused Undo', () => {
    const { result, rerender, undo } = undoHook(PLAYING);
    undo.mockReturnValueOnce(refusing('nothingToUndo'));
    act(() => expect(result.current()).toEqual({ ok: false, refusal: 'nothingToUndo' }));
    rerender(UNSTARTED);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('is one Undo when the last tap is not the start, whatever follows', () => {
    const { result, rerender, undo } = undoHook({ startIsLast: false, notStarted: false });
    act(() => void result.current());
    rerender(PLAYING);
    rerender(UNSTARTED);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('makes no Undo of its own when the match goes back to its start with none asked', () => {
    const { rerender, undo } = undoHook(PLAYING);
    rerender(UNSTARTED);
    expect(undo).not.toHaveBeenCalled();
  });

  it("warns when the toss's Undo is refused, and does not ask again", () => {
    const { result, rerender, undo, warn } = undoHook(PLAYING);
    undo.mockReturnValueOnce(TAKEN).mockReturnValueOnce(refusing('nothingToUndo'));
    act(() => void result.current());
    rerender(UNSTARTED);
    expect(warn.mock.calls).toEqual([['scoring.toss-undo-refused']]);
    rerender(PLAYING);
    rerender(UNSTARTED);
    expect(undo).toHaveBeenCalledTimes(2);
  });

  it('keeps its callback over a render that changes neither flag', () => {
    const { result, rerender } = undoHook(PLAYING);
    const before = result.current;
    rerender({ ...PLAYING });
    expect(result.current).toBe(before);
  });
});
