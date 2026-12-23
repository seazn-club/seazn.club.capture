import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  boardOf,
  flush,
  lines,
  opened,
  pad,
  pick,
  press,
  sent,
  square,
  T0,
  wait,
  type Match,
} from '@/hooks/useCarromMatch.testkit';
import { AWAY_ENTRANT, HOME_ENTRANT, singlesSeed } from '@/services/fakeCarromPad';

// Carrom's match hook when a part beneath it fails (S2-9 plan Task 8): the queen's preview throws, and a match that stops
// folding while an Undo of the start is still owed its toss. The two are stood in for here, as `useTennisMatch.unfoldable` does.

const broken = vi.hoisted(() => ({ notes: false, voids: false, asked: 0 }));

vi.mock('@/domain/scoring/carromPreview', async (importActual) => {
  const actual = await importActual<typeof import('@/domain/scoring/carromPreview')>();
  return {
    ...actual,
    carromQueenNotes: (...args: Parameters<typeof actual.carromQueenNotes>) => {
      broken.asked += 1;
      return broken.notes ? { rows: null, fault: 'RangeError' } : actual.carromQueenNotes(...args);
    },
  };
});

vi.mock('@/domain/scoring/carromFold', async (importActual) => {
  const actual = await importActual<typeof import('@/domain/scoring/carromFold')>();
  return {
    ...actual,
    foldCarrom: (...args: Parameters<typeof actual.foldCarrom>) =>
      broken.voids && JSON.stringify(args).includes('core.void')
        ? ({ kind: 'unfoldable', reason: 'ledger', detail: 'engine:WRONG_PHASE' } as const)
        : actual.foldCarrom(...args),
  };
});

/** The queen step's side notes, one a row. */
function notesOf(view: Match) {
  const { sheet } = pad(view);
  if (sheet?.kind !== 'step' || sheet.sheet.kind !== 'choices') return null;
  return sheet.sheet.options.map((option) => option.sideNote);
}

beforeEach(() => {
  Object.assign(broken, { notes: false, voids: false, asked: 0 });
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the queen’s notes', () => {
  it('are worked out once as the step opens, not on another render, and never on another step', async () => {
    const { view } = await opened();
    await square(view, 'second');
    expect(broken.asked).toBe(0);
    await pick(view, '6');
    expect(broken.asked).toBe(1);
    expect(notesOf(view)?.every((note) => note !== null)).toBe(true);
    view.rerender();
    await wait(5_000);
    view.rerender();
    expect(broken.asked).toBe(1);
  });

  it('that come back with a fault (the preview is mocked) leave three rows with no note and one record line, and the row still records', async () => {
    broken.notes = true;
    const { fakes, view } = await opened();
    await square(view, 'first', '4');
    expect(notesOf(view)).toEqual([null, null, null]);
    press(view, (actions) => actions.back());
    await pick(view, '5');
    expect(notesOf(view)).toEqual([null, null, null]);
    await pick(view, 'opponent');
    expect(await sent(fakes)).toEqual([boardOf(HOME_ENTRANT, 5, AWAY_ENTRANT)]);
    const said = lines(fakes, 'scoring.carrom.preview-fault');
    expect(said.map(({ level, fields }) => ({ level, fields }))).toEqual([
      { level: 'warn', fields: { cause: 'RangeError' } },
    ]);
  });
});

it('a match that stops folding after an Undo of the start: the toss waits, and goes once it folds again', async () => {
  const seed = singlesSeed();
  const { fakes, view } = await opened(seed);
  press(view, (actions) => actions.pickServer('second'));
  await flush();
  press(view, (actions) => actions.start());
  await wait(2_000);
  broken.voids = true;
  act(() => void pad(view).actions.undo());
  await wait(2_000);
  expect(view.result.current.match.kind).toBe('unfoldable');
  expect(lines(fakes, 'scoring.toss-undo-refused')).toEqual([]);
  broken.voids = false;
  // Away and back past the bootstrap's 15 s: it is read anew, so the match is folded again.
  await wait(16_000);
  act(() => fakes.foreground.leave());
  act(() => fakes.foreground.fire());
  await wait(20_000);
  expect((await sent(fakes, seed)).slice(2)).toEqual([
    { type: 'core.void', payload: { event_id: 'fake-event-2' } },
    { type: 'core.void', payload: { event_id: 'fake-event-1' } },
  ]);
});
