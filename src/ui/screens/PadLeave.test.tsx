import { act, fireEvent, screen } from '@testing-library/react';
import type { ComponentProps, ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { PadAsk } from '@/domain/scoring/padView';
import en from '@/i18n/en.json';
import { BadmintonPadScreen } from '@/ui/screens/BadmintonPadScreen';
import { CarromPadScreen } from '@/ui/screens/CarromPadScreen';
import { ChessPadScreen } from '@/ui/screens/ChessPadScreen';
import { CricketPadScreen } from '@/ui/screens/CricketPadScreen';
import { FootballPadScreen } from '@/ui/screens/FootballPadScreen';
import { GenericPadScreen } from '@/ui/screens/GenericPadScreen';
import { GenericResultScreen } from '@/ui/screens/GenericResultScreen';
import { PeriodPadScreen } from '@/ui/screens/PeriodPadScreen';
import { TableTennisPadScreen } from '@/ui/screens/TableTennisPadScreen';
import { TennisPadScreen } from '@/ui/screens/TennisPadScreen';
import { VolleyballPadScreen } from '@/ui/screens/VolleyballPadScreen';
import { TEST_NOW } from '../../../test/fakePorts';
import { renderWithPorts } from '../../../test/renderWithPorts';

// The way back from the sheets that cover a pad's top bar and have no Cancel (iPhone design §5.5a): the reconnect
// question on every sport's pad, and badminton's ending prompt. Each must be wired to the pad's own way home. The pad
// behind the sheet is not this file's matter, so it is not drawn; cricket's over-end sheet is here and, by itself, in CricketSheets.leave.

vi.mock('@/ui/components/PadContent', () => ({ PadContent: () => null }));

const ASK: PadAsk = {
  foreign: 1,
  queued: 1,
  score: [
    { label: 'A. Sharma', value: '1' },
    { label: 'L. Chen', value: '0' },
  ],
};

/** A pad's model with a sheet up: only what the screen reads around the content it does not draw here. */
function model<Screen extends (props: never) => unknown>(sheet: object, home: () => void) {
  return {
    view: { card: null, halves: [{}, {}], lastTap: null },
    display: { clock: { anchor: null } },
    setup: null,
    now: { running: false },
    totals: null,
    board: { result: null },
    sheet,
    actions: { home },
  } as unknown as Parameters<Screen>[0] extends { model: infer Model } ? Model : never;
}

const PERIOD = { copy: 'hockey' } as unknown as ComponentProps<typeof PeriodPadScreen>['sport'];

// The generic screens are handed their board beside the model; the content that would draw it is not drawn here.
const SCORED = {} as ComponentProps<typeof GenericPadScreen>['board'];
const WIN_LOSS = {} as ComponentProps<typeof GenericResultScreen>['board'];

const SCREENS: readonly (readonly [string, (sheet: object, home: () => void) => ReactElement])[] = [
  ['badminton', (s, h) => <BadmintonPadScreen model={model<typeof BadmintonPadScreen>(s, h)} />],
  [
    'table tennis',
    (s, h) => <TableTennisPadScreen model={model<typeof TableTennisPadScreen>(s, h)} />,
  ],
  ['chess', (s, h) => <ChessPadScreen model={model<typeof ChessPadScreen>(s, h)} />],
  ['cricket', (s, h) => <CricketPadScreen model={model<typeof CricketPadScreen>(s, h)} />],
  ['football', (s, h) => <FootballPadScreen model={model<typeof FootballPadScreen>(s, h)} />],
  [
    'the hockeys',
    (s, h) => <PeriodPadScreen sport={PERIOD} model={model<typeof PeriodPadScreen>(s, h)} />,
  ],
  ['volleyball', (s, h) => <VolleyballPadScreen model={model<typeof VolleyballPadScreen>(s, h)} />],
  ['tennis', (s, h) => <TennisPadScreen model={model<typeof TennisPadScreen>(s, h)} />],
  ['carrom', (s, h) => <CarromPadScreen model={model<typeof CarromPadScreen>(s, h)} />],
  [
    'generic, scored',
    (s, h) => <GenericPadScreen model={model<typeof GenericPadScreen>(s, h)} board={SCORED} />,
  ],
  [
    'generic, won and lost',
    (s, h) => (
      <GenericResultScreen model={model<typeof GenericResultScreen>(s, h)} board={WIN_LOSS} />
    ),
  ],
];

/** The sheet up, its bounce window over, and Home pressed. */
function pressHome(screenOf: (home: () => void) => ReactElement): () => number {
  let now = TEST_NOW.getTime();
  const home = vi.fn();
  renderWithPorts(screenOf(home), { clock: () => new Date(now) });
  now += 1_000;
  act(() => fireEvent.click(screen.getByRole('button', { name: en['stream.home'] })));
  return () => home.mock.calls.length;
}

describe('the reconnect question has a way back on every pad', () => {
  it.each(SCREENS)('%s', (_, draw) => {
    const calls = pressHome((home) => draw({ kind: 'ask', ask: ASK }, home));
    expect(calls()).toBe(1);
  });
});

describe('cricket’s over-end sheet has a way back', () => {
  it('cricket', () => {
    const step = { name: 'nextBowler', title: { key: 'scoring.cricket.players.in' }, body: null };
    const sheet = { kind: 'step', standing: true, step: { ...step, options: [] } };
    const calls = pressHome((home) => (
      <CricketPadScreen model={model<typeof CricketPadScreen>(sheet, home)} />
    ));
    expect(calls()).toBe(1);
  });
});

describe('the ending prompt has a way back', () => {
  it('badminton', () => {
    const calls = pressHome((home) => (
      <BadmintonPadScreen
        model={model<typeof BadmintonPadScreen>({ kind: 'ending', person: 'L. Chen' }, home)}
      />
    ));
    expect(calls()).toBe(1);
  });
});
