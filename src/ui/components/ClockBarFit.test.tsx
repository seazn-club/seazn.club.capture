import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClockBarView } from '@/domain/scoring/clockBarView';
import type { MessageKey } from '@/i18n/messages';
import { ClockBar } from '@/ui/components/ClockBar';
import { PERIOD_HEIGHT } from '@/ui/theme/columnBoard';
import { layout } from '@/ui/theme/tokens';
import { renderWithPorts } from '../../../test/renderWithPorts';

// RNW drops `maxFontSizeMultiplier` (a native prop), so the props handed to React Native's Text are collected, as
// Text.test.tsx does. What a phone draws at its large text setting is the phone's to show.
const handed: ComponentProps<typeof import('react-native').Text>[] = [];
vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-native')>();
  const { createElement } = await import('react');
  return {
    ...actual,
    Text: (props: ComponentProps<typeof actual.Text>) => {
      handed.push(props);
      return createElement(actual.Text, props);
    },
  };
});

beforeEach(() => {
  handed.length = 0;
});

/** A phone set to large text, as the phone round's F8 was. */
const LARGE = 1.3;

const VIEW: ClockBarView<MessageKey> = {
  time: '34:12',
  said: { key: 'scoring.football.clock.said', vars: { time: '34:12' } },
  period: { key: 'scoring.football.period.H1' },
  paused: { key: 'scoring.football.clock.paused' },
  action: null,
};

/** The height a drawn text asks for with the phone's text `scale` times as large, as native works it out. */
function heightAt(scale: number, { style, maxFontSizeMultiplier }: (typeof handed)[number]) {
  const line = StyleSheet.flatten(style)?.lineHeight ?? Number.NaN;
  return line * Math.min(scale, maxFontSizeMultiplier ?? Number.POSITIVE_INFINITY);
}

describe('the clock’s caption line with large text (the phone round’s F8)', () => {
  it('holds the period, the PAUSED tag with its border and the strength whole in its fixed 16 dp', () => {
    renderWithPorts(<ClockBar view={VIEW} onAction={vi.fn()} strength="5 v 4" />);
    const [, period, paused, strength, ...rest] = handed;
    expect(rest).toEqual([]);
    expect([handed.length, strength!.children]).toEqual([4, '5 v 4']);
    expect(PERIOD_HEIGHT).toBe(16);
    expect(heightAt(LARGE, period!)).toBeLessThanOrEqual(PERIOD_HEIGHT);
    expect(heightAt(LARGE, paused!) + 2 * layout.iconBorder).toBeLessThanOrEqual(PERIOD_HEIGHT);
    expect(heightAt(LARGE, strength!)).toBeLessThanOrEqual(PERIOD_HEIGHT);
  });
});
