import { fireEvent, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { badmintonPad, type BadmintonDisplay } from '@/domain/scoring/badmintonPad';
import type { PadSide, PadStart, PadStartSide, PadView } from '@/domain/scoring/padView';
import type { PadLineWords } from '@/hooks/padScreenModel';
import type { MessageKey } from '@/i18n/messages';
import dutch from '@/i18n/nl.json';
import en from '@/i18n/en.json';
import { PadContent, type PadContentActions } from '@/ui/components/PadContent';
import { Text } from '@/ui/components/Text';
import { declaredStyle } from '../../../test/declaredStyle';
import { renderWithPorts } from '../../../test/renderWithPorts';

// The Start screen of the set-based kit (plan S2-3 Task 2): a sport with a serve pick asks who serves first and keeps
// Start match disabled until a side is picked; a sport with none shows no question and no picker, and Start match is
// ready. Driven by the view's `needsToss`, so nothing here names a sport: the view is badminton's, then the same view
// with its field turned over.

const SINGLES: BadmintonDisplay = {
  sides: { first: { players: ['A. Sharma'] }, second: { players: ['L. Chen'] } },
  context: {
    competition: 'Spring Open 2026',
    division: 'U15 Boys Singles',
    round: 'Round 1',
    match: 'Match 4',
    sides: ['A. Sharma', 'L. Chen'],
  },
  points: { first: 0, second: 0 },
  finished: [],
  server: 'first',
  court: 'right',
  game: 1,
  rules: {
    bestOf: 3,
    points: 21,
    decidingPoints: 21,
    winBy: 2,
    cap: 30,
    intervalPoint: 11,
    decidingIntervalPoint: 11,
  },
  phase: 'notStarted',
  sanctions: [],
  lastTap: null,
  undoable: false,
  awaitingEnding: false,
  serverPicked: false,
};

/** Words a sport may put on a side's plate: the kit draws whatever it is given, so any dictionary word will do. */
const WHITE_PLATE = { key: 'scoring.sanction.penalty' } as const;
const BLACK_PLATE = { key: 'scoring.tabletennis.half.expedite' } as const;

type Plates = readonly [PadStartSide<MessageKey>['plate'], PadStartSide<MessageKey>['plate']];

function viewNeeding(needsToss: boolean, plates?: Plates): PadView<MessageKey> {
  const view = badmintonPad(SINGLES);
  const start = view.start as PadStart<MessageKey>;
  if (plates === undefined) return { ...view, start: { ...start, needsToss } };
  const [first, second] = start.sides;
  const sides = [
    { ...first, plate: plates[0] },
    { ...second, plate: plates[1] },
  ] as const;
  return { ...view, start: { ...start, needsToss, sides } };
}

function actionsOf() {
  const start = vi.fn<() => void>();
  const pickServer = vi.fn<(side: PadSide) => void>();
  const actions: PadContentActions = {
    home: vi.fn(),
    tapHalf: vi.fn(),
    undo: vi.fn(),
    tool: vi.fn(),
    cancel: vi.fn(),
    dismiss: vi.fn(),
    update: vi.fn(),
    browser: vi.fn(),
    details: vi.fn(),
    history: vi.fn(),
    pickServer,
    start,
  };
  return { actions, start, pickServer };
}

function renderStart(
  needsToss: boolean,
  toss: PadSide | null,
  language: 'en' | 'es' | 'fr' | 'nl' = 'en',
  plates?: Plates,
) {
  const { actions, start, pickServer } = actionsOf();
  renderWithPorts(
    <PadContent
      model={{
        view: viewNeeding(needsToss, plates),
        line: null,
        cardNote: null,
        flash: null,
        toss,
        actions,
      }}
      covered={false}
    />,
    { deviceLanguages: [language] },
  );
  return { start, pickServer };
}

function renderSaid(line: PadLineWords, needsToss = true) {
  const { actions } = actionsOf();
  renderWithPorts(
    <PadContent
      model={{
        view: viewNeeding(needsToss),
        line,
        cardNote: null,
        flash: null,
        toss: 'first',
        actions,
      }}
      covered={false}
    />,
  );
}

const startButton = (name: string = en['scoring.start.confirm']) =>
  screen.getByRole('button', { name });

describe('PadContent: the Start screen of a sport with a serve pick', () => {
  it('asks who serves first and keeps Start match disabled until a side is picked', () => {
    const { start } = renderStart(true, null);
    expect(screen.getByRole('heading', { name: en['scoring.badminton.start.ask'] })).toBeTruthy();
    expect(screen.getAllByRole('radio').map((side) => side.textContent)).toEqual([
      'A. Sharma',
      'L. Chen',
    ]);
    expect(startButton().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(startButton());
    expect(start).not.toHaveBeenCalled();
  });

  it('starts, once per press, when a side is picked', () => {
    const { start } = renderStart(true, 'second');
    expect(startButton().getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(startButton());
    expect(start).toHaveBeenCalledTimes(1);
  });

  // Ruling R30: a long match card scrolls above it, so Start match is never below the fold.
  it.each([true, false])(
    'keeps Start match, and a refusal under it, out of the scroll the details are in (a serve pick: %s)',
    (needsToss) => {
      renderSaid({ kind: 'refusal', key: 'scoring.refusal.choiceNotSaved' }, needsToss);
      const [scroll, pinned, ...rest] = [...screen.getByTestId('start-screen').children];
      expect(rest).toEqual([]);
      if (!(scroll instanceof HTMLElement) || !(pinned instanceof HTMLElement))
        throw new Error('no start screen');
      expect(within(scroll).getByText('Spring Open 2026')).toBeTruthy();
      expect(within(scroll).queryAllByRole('radio')).toHaveLength(needsToss ? 2 : 0);
      expect(within(scroll).queryByRole('button')).toBeNull();
      expect(pinned.contains(startButton())).toBe(true);
      expect(within(pinned).getByTestId('refusal')).toBeTruthy();
      // The scroll gives way to the button, never the button to it.
      expect(declaredStyle(scroll, 'overflow-y')).toBe('auto');
      expect(declaredStyle(scroll, 'flex-shrink')).toBe('1');
      expect(declaredStyle(pinned, 'flex-shrink')).toBe('0');
    },
  );

  it('hands a tap on a side to pickServer, which starts nothing by itself', () => {
    const { start, pickServer } = renderStart(true, null);
    fireEvent.click(screen.getByRole('radio', { name: 'L. Chen' }));
    expect(pickServer.mock.calls).toEqual([['second']]);
    expect(start).not.toHaveBeenCalled();
  });
});

// Batch 2 re-review N1: a serve pick the disk refused twice is said on the Start screen, where the scorer is; the pad's
// line is not drawn there. A note ("Counted once") is no news before Start and stays off it.
describe('PadContent: the Start screen says a pick that was not saved', () => {
  it('shows the refusal under Start match, in the operator’s words', () => {
    renderSaid({ kind: 'refusal', key: 'scoring.refusal.choiceNotSaved' });
    const refusal = within(screen.getByTestId('start-screen')).getByTestId('refusal');
    expect(refusal.textContent).toBe(en['scoring.refusal.choiceNotSaved']);
    expect(refusal.getAttribute('role')).toBe('alert');
  });

  it('shows it for a sport with no serve to pick as well', () => {
    renderSaid({ kind: 'refusal', key: 'scoring.refusal.choiceNotSaved' }, false);
    expect(screen.getByTestId('refusal').textContent).toBe(en['scoring.refusal.choiceNotSaved']);
  });

  it('shows nothing for no line', () => {
    renderSaid(null);
    expect(screen.queryByTestId('refusal')).toBeNull();
  });

  it('shows nothing for a note', () => {
    renderSaid({ kind: 'note', key: 'scoring.pad.countedOnce' });
    expect(screen.queryByTestId('refusal')).toBeNull();
    expect(screen.queryByText(en['scoring.pad.countedOnce'])).toBeNull();
  });
});

describe('PadContent: the Start screen of a sport with no serve pick', () => {
  it('shows the match card and Start match, with no question and no side to pick', () => {
    renderStart(false, null);
    expect(screen.getByTestId('start-screen')).toBeTruthy();
    expect(screen.getByText('Spring Open 2026')).toBeTruthy();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryAllByRole('radio')).toEqual([]);
    expect(screen.queryByTestId('toss')).toBeNull();
    expect(screen.queryByText(en['scoring.badminton.start.ask'])).toBeNull();
  });

  it('has Start match enabled with nothing picked, and a press starts once', () => {
    const { start, pickServer } = renderStart(false, null);
    expect(startButton().getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(startButton());
    expect(start).toHaveBeenCalledTimes(1);
    expect(pickServer).not.toHaveBeenCalled();
  });

  it('says Start match in the operator’s language, from the dictionary', () => {
    renderStart(false, null, 'nl');
    expect(startButton(dutch['scoring.start.confirm']).getAttribute('aria-disabled')).not.toBe(
      'true',
    );
    expect(dutch['scoring.start.confirm']).not.toBe(en['scoring.start.confirm']);
  });
});

// A sport whose sides carry a plate word (chess: WHITE, BLACK) and has no serve to pick shows each name with its plate before
// Start match, as read-only rows (Batch A review). Nothing here names a sport: the plates are any words.
describe('PadContent: the Start screen shows the sides’ plates when there is no serve to pick', () => {
  const rows = () => screen.queryByTestId('start-sides');

  it('draws each name with its plate, first on top, as rows that take no tap', () => {
    const { pickServer, start } = renderStart(false, null, 'en', [WHITE_PLATE, BLACK_PLATE]);
    const first = screen.getByTestId('start-side-first');
    const second = screen.getByTestId('start-side-second');
    expect(within(first).getByText('A. Sharma')).toBeTruthy();
    expect(within(first).getByTestId('plate').textContent).toBe(en['scoring.sanction.penalty']);
    expect(within(second).getByText('L. Chen')).toBeTruthy();
    expect(within(second).getByTestId('plate').textContent).toBe(
      en['scoring.tabletennis.half.expedite'],
    );
    expect(rows()?.children[0]).toBe(first);
    fireEvent.click(first);
    fireEvent.click(second);
    expect(pickServer).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(screen.queryAllByRole('radio')).toEqual([]);
    expect(within(first).queryByRole('button')).toBeNull();
  });

  it('reads each row to a screen reader as the name and its plate', () => {
    renderStart(false, null, 'en', [WHITE_PLATE, BLACK_PLATE]);
    expect(
      screen.getByTestId('start-side-first').getAttribute('aria-label') ??
        screen.getByTestId('start-side-first').textContent,
    ).toBe(`A. Sharma, ${en['scoring.sanction.penalty']}`);
  });

  it('keeps Start match ready and pressing it starts once', () => {
    const { start } = renderStart(false, null, 'en', [WHITE_PLATE, BLACK_PLATE]);
    expect(startButton().getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(startButton());
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('draws the rows when only one side has a plate, and no plate on the other', () => {
    renderStart(false, null, 'en', [WHITE_PLATE, null]);
    expect(within(screen.getByTestId('start-side-first')).getByTestId('plate')).toBeTruthy();
    expect(within(screen.getByTestId('start-side-second')).queryByTestId('plate')).toBeNull();
    expect(within(screen.getByTestId('start-side-second')).getByText('L. Chen')).toBeTruthy();
  });

  it('draws no rows when no side has a plate: badminton’s Start screen is as it was', () => {
    renderStart(false, null);
    expect(rows()).toBeNull();
    renderStart(false, null, 'en', [null, null]);
    expect(rows()).toBeNull();
  });

  it('draws the picker and not the rows when a serve is to be picked, plates or not', () => {
    renderStart(true, null, 'en', [WHITE_PLATE, BLACK_PLATE]);
    expect(rows()).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
  });

  it('says the plate in the operator’s language, from the dictionary', () => {
    renderStart(false, null, 'nl', [WHITE_PLATE, BLACK_PLATE]);
    expect(within(screen.getByTestId('start-side-first')).getByTestId('plate').textContent).toBe(
      dutch['scoring.sanction.penalty'],
    );
    expect(dutch['scoring.sanction.penalty']).not.toBe(en['scoring.sanction.penalty']);
  });
});

/**
 * A sport that draws its own board (cricket, S2-4 plan Task 8; football's the same interface): `body` stands in the halves'
 * place, under a card that goes with the score; never over a card that stands instead of it, nor over the Start screen.
 */
describe('PadContent: a body in the halves’ place', () => {
  const BODY = <Text variant="body">The board</Text>;
  const LIVE: PadView<MessageKey> = { ...badmintonPad({ ...SINGLES, phase: 'live' }), start: null };

  function renderBody(view: PadView<MessageKey>, body?: ReactNode) {
    const { actions } = actionsOf();
    renderWithPorts(
      <PadContent
        model={{ view, line: null, cardNote: null, flash: null, toss: null, actions }}
        covered={false}
        body={body}
      />,
    );
  }

  it('PadContent draws body in the halves’ place, and not over an instead card or the Start screen', () => {
    renderBody(LIVE, BODY);
    expect(screen.getByText('The board')).toBeTruthy();
    expect(screen.queryByTestId('half-first')).toBeNull();
    expect(screen.queryByTestId('half-second')).toBeNull();
  });

  it('draws the halves without one, as every set-based sport', () => {
    renderBody(LIVE);
    expect(screen.getByTestId('half-first')).toBeTruthy();
    expect(screen.getByTestId('half-second')).toBeTruthy();
  });

  it('keeps a card that goes with the score above the body', () => {
    renderBody({ ...LIVE, card: { kind: 'resultRecorded', undoLeft: null } }, BODY);
    expect(screen.getByText('The board')).toBeTruthy();
    expect(screen.getByText(en['scoring.card.resultRecorded.title'])).toBeTruthy();
  });

  it('draws no body under a card that stands instead of the score', () => {
    renderBody({ ...LIVE, card: { kind: 'linkInvalid' } }, BODY);
    expect(screen.queryByText('The board')).toBeNull();
    expect(screen.getByTestId('pad-card-scroll')).toBeTruthy();
  });

  it('draws no body under the Start screen', () => {
    renderBody(viewNeeding(false), BODY);
    expect(screen.queryByText('The board')).toBeNull();
    expect(screen.getByTestId('start-screen')).toBeTruthy();
  });
});
