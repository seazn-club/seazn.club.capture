import { act, fireEvent, screen } from '@testing-library/react';
import { Dimensions } from 'react-native';
import { describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import {
  ClockCorrectSheet,
  type ClockCorrectWords,
  type ClockStep,
} from '@/ui/components/ClockCorrectSheet';
import { declaredStyle } from '../../../test/declaredStyle';
import { renderWithPorts } from '../../../test/renderWithPorts';

// Correct, the clock's sheet (S2-5 design §7.5; plan P Task 10): the reading, four steppers, Set and Cancel. The sheet
// holds no time of its own: the caller says the time and whether it is at the floor. Words are the caller's, so the kit
// names no sport.

const WORDS: ClockCorrectWords = {
  title: en['scoring.football.correct.title'],
  set: en['scoring.football.correct.set'],
  steps: {
    [-60]: en['scoring.football.correct.back60'],
    [-10]: en['scoring.football.correct.back10'],
    10: en['scoring.football.correct.fwd10'],
    60: en['scoring.football.correct.fwd60'],
  },
};
const FLOOR = en['scoring.football.correct.floor'];

function renderSheet(atFloor: boolean, time = '34:12', earlier?: 'back' | 'on') {
  const onStep = vi.fn<(step: ClockStep) => void>();
  const onSet = vi.fn();
  const onCancel = vi.fn();
  const { unmount } = renderWithPorts(
    <ClockCorrectSheet
      time={time}
      atFloor={atFloor}
      earlier={earlier}
      floorLine={FLOOR}
      words={WORDS}
      onStep={onStep}
      onSet={onSet}
      onCancel={onCancel}
    />,
  );
  return { onStep, onSet, onCancel, unmount };
}

const button = (name: string) => screen.getByRole('button', { name });

describe('ClockCorrectSheet', () => {
  it('shows the title, the time, the four steppers in order, then Set and Cancel', () => {
    renderSheet(false);
    expect(screen.getByText(WORDS.title)).toBeTruthy();
    expect(screen.getByText('34:12')).toBeTruthy();
    expect(screen.getAllByRole('button').map((each) => each.textContent)).toEqual([
      WORDS.steps[-60],
      WORDS.steps[-10],
      WORDS.steps[10],
      WORDS.steps[60],
      WORDS.set,
      en['scoring.sheet.cancel'],
    ]);
    expect(screen.queryByText(FLOOR)).toBeNull();
  });

  it('hands each step back as seconds, and Set and Cancel to their own', () => {
    const { onStep, onSet, onCancel } = renderSheet(false);
    act(() => fireEvent.click(button(WORDS.steps[60])));
    act(() => fireEvent.click(button(WORDS.steps[-10])));
    expect(onStep.mock.calls).toEqual([[60], [-10]]);
    act(() => fireEvent.click(button(WORDS.set)));
    expect(onSet).toHaveBeenCalledTimes(1);
    act(() => fireEvent.click(button(en['scoring.sheet.cancel'])));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSet).toHaveBeenCalledTimes(1);
  });

  it('ClockCorrectSheet’s back steppers are disabled at the floor and it says so', () => {
    const { onStep } = renderSheet(true);
    for (const step of [-60, -10] as const) {
      const back = button(WORDS.steps[step]);
      expect(back.getAttribute('aria-disabled')).toBe('true');
      act(() => fireEvent.click(back));
    }
    expect(onStep).not.toHaveBeenCalled();
    expect(screen.getByText(FLOOR)).toBeTruthy();
    act(() => fireEvent.click(button(WORDS.steps[10])));
    expect(onStep).toHaveBeenCalledExactlyOnceWith(10);
    expect(button(WORDS.set).getAttribute('aria-disabled')).not.toBe('true');
  });

  // A clock counting down (S2-8 ruling 287): time given back is what would go before the last event, so + goes off.
  it('on a clock whose earlier side is on, the on steppers are the ones off at the floor', () => {
    const { onStep } = renderSheet(true, '19:30', 'on');
    for (const step of [10, 60] as const) {
      const on = button(WORDS.steps[step]);
      expect(on.getAttribute('aria-disabled')).toBe('true');
      act(() => fireEvent.click(on));
    }
    expect(onStep).not.toHaveBeenCalled();
    expect(screen.getByText(FLOOR)).toBeTruthy();
    act(() => fireEvent.click(button(WORDS.steps[-60])));
    act(() => fireEvent.click(button(WORDS.steps[-10])));
    expect(onStep.mock.calls).toEqual([[-60], [-10]]);
  });

  it('off the floor no stepper is off, whichever side is the earlier', () => {
    renderSheet(false, '19:20', 'on');
    for (const step of [-60, -10, 10, 60] as const)
      expect(button(WORDS.steps[step]).getAttribute('aria-disabled')).not.toBe('true');
  });

  // The sheet stands on the bottom edge, so a line that came and went would move the steppers under the thumb.
  it.each(['back', 'on'] as const)(
    'keeps the floor line’s two lines whether it shows or not, with %s the earlier side',
    (earlier) => {
      const drawn = (atFloor: boolean) => {
        const { unmount } = renderSheet(atFloor, '19:30', earlier);
        const room = screen.getByTestId('clock-correct-floor');
        const [keeper, line] = [...room.children];
        const said = [...room.children].filter((each) => !each.getAttribute('aria-hidden'));
        const found = {
          parts: screen.getByTestId('clock-correct-sheet').children.length,
          direction: declaredStyle(room, 'flex-direction'),
          // Nothing to see or hear, and two lines of the line's own type, which grow with the phone's font as it does.
          kept: [keeper?.textContent, keeper?.className, keeper?.getAttribute('aria-hidden')],
          line: line?.textContent ?? null,
          said: said.map((each) => each.textContent),
        };
        unmount();
        return found;
      };
      const [away, at] = [drawn(false), drawn(true)];
      expect(away.kept[0]).toBe('\u200b\n\u200b');
      expect(away.kept[2]).toBe('true');
      expect(at).toEqual({ ...away, line: FLOOR, said: [FLOOR] });
      expect([away.line, away.said, away.direction]).toEqual([null, [], 'row']);
    },
  );

  it('keeps more lines on a phone with larger text, where the floor line wraps to more', () => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ ...Dimensions.get('window'), fontScale: 1.3 });
    renderSheet(false);
    expect(screen.getByTestId('clock-correct-floor').textContent).toBe(
      ['\u200b', '\u200b', '\u200b'].join('\n'),
    );
    vi.restoreAllMocks();
  });

  it('closes on a tap on the dim with nothing set, and is modal to a screen reader', () => {
    const { onSet, onCancel } = renderSheet(false);
    const sheet = screen.getByTestId('clock-correct-sheet');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    const dim = sheet.previousElementSibling;
    if (!(dim instanceof HTMLElement)) throw new Error('no dim');
    act(() => fireEvent.click(dim));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSet).not.toHaveBeenCalled();
  });
});
