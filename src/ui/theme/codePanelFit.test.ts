import { describe, expect, it } from 'vitest';
import { LANGS, type Lang } from '@/i18n/language';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import { layout, space } from '@/ui/theme/tokens';
import { typeScale } from '@/ui/theme/type';
import { loadFont } from '../../../test/fontMetrics';
import { linesOf } from '../../../test/textFit';

// Home's settled panels with their Close (iPhone design §5.5a), in four languages: the sheet stands on the window's bottom
// edge and does not scroll, so one taller than the window loses its title. Built from the fonts and the dictionaries, as
// scoringHomeFit's dismiss question is, at the same windows: upright at 320 and 360, and its five sideways.

const DICTIONARY: Readonly<Record<Lang, Record<string, string>>> = { en, es, fr, nl };
const word = (lang: Lang, key: string): string => {
  const text = DICTIONARY[lang][key];
  if (text === undefined) throw new Error(`no ${key} in ${lang}`);
  return text.replace('{time}', '18:40').replace('{n}', '120').replace('{mode}', '');
};
const geist400 = loadFont('geist-400');
const geist500 = loadFont('geist-500');
const barlow700 = loadFont('barlow-condensed-700');
const caps = (role: 'title' | 'action') => (text: string) =>
  barlow700.width(text.toUpperCase(), typeScale[role].fontSize) +
  typeScale[role].letterSpacing * [...text].length;
const body = (text: string) => geist400.width(text, typeScale.body.fontSize);
const control = (text: string) => geist500.width(text, typeScale.control.fontSize);

const WINDOWS = [
  [320, 568],
  [360, 640],
  [640, 360],
  [728, 328],
  [800, 360],
  [844, 390],
  [915, 412],
] as const;
const PLATE = 56;
const GHOST = layout.touch;
const inner = (width: number) => width - 2 * space.md;

/** A panel's title, its body, and its buttons' heights: Close is the plate, or a ghost under Open or Try again. */
type Panel = readonly [title: string, body: string | null, buttons: readonly number[]];
const CLOSE_SCAN = [PLATE, GHOST] as const;
const PANELS: readonly Panel[] = [
  ['panel.otherMode.title', null, [PLATE, GHOST, GHOST]],
  ['panel.comingSoon.title', 'panel.comingSoon.body', CLOSE_SCAN],
  ['panel.expired.title', 'panel.expired.body', CLOSE_SCAN],
  ['panel.newerVersion.title', 'panel.newerVersion.body', CLOSE_SCAN],
  ['panel.seaznPage.title', 'panel.seaznPage.body', CLOSE_SCAN],
  ['panel.foreign.title', 'panel.foreign.body', CLOSE_SCAN],
  ['panel.codeInvalid.title', 'panel.codeInvalid.body', CLOSE_SCAN],
  // The dead link a match is stuck on: Close, Scan again, Dismiss.
  ['scoring.card.linkInvalid.title', 'scoring.card.linkInvalid.body', [PLATE, GHOST, GHOST]],
  ['panel.descriptor.offline.title', 'panel.descriptor.offline.body', [PLATE, GHOST, GHOST]],
  ['panel.descriptor.offline.title', 'home.scoring.offline.body', [PLATE, GHOST, GHOST]],
  ['panel.descriptor.busy.title', 'panel.descriptor.busy.body', CLOSE_SCAN],
  ['panel.codeEnded.title', 'panel.codeEnded.body', CLOSE_SCAN],
  ['panel.replaced.title', 'panel.replaced.body', CLOSE_SCAN],
  ['panel.taken.title', 'panel.taken.body', CLOSE_SCAN],
  ['panel.permissions.title', 'panel.permissions.body', CLOSE_SCAN],
  ['panel.courtStreamed.title', 'panel.courtStreamed.body', CLOSE_SCAN],
  ['matchday.ended', null, CLOSE_SCAN],
  ['matchday.withdrawn', null, CLOSE_SCAN],
];
/** The title that names a mode, with the longest mode's name. */
const titlesOf = (lang: Lang, key: string): string[] =>
  key === 'panel.otherMode.title' || key === 'panel.comingSoon.title'
    ? ['mode.stream', 'mode.scoring', 'mode.matchday'].map((mode) =>
        (DICTIONARY[lang][key] ?? '').replace('{mode}', word(lang, mode)),
      )
    : [word(lang, key)];

function heightOf([title, text, buttons]: Panel, width: number, lang: Lang): number {
  const titleLines = Math.max(
    ...titlesOf(lang, title).map((one) => linesOf(one, inner(width), caps('title'))),
  );
  const parts = [
    typeScale.metricUnit.lineHeight,
    titleLines * typeScale.title.lineHeight,
    ...(text === null
      ? []
      : [linesOf(word(lang, text), inner(width), body) * typeScale.body.lineHeight]),
    ...buttons,
  ];
  return 2 * space.md + parts.reduce((sum, part) => sum + part, 0) + (parts.length - 1) * space.sm;
}

describe('Home’s settled panels with their Close, in four languages', () => {
  it('no panel is taller than the window, upright or sideways', () => {
    const spare = WINDOWS.flatMap(([width, height]) =>
      LANGS.flatMap((lang) => PANELS.map((panel) => height - heightOf(panel, width, lang))),
    );
    expect(spare).toHaveLength(7 * 4 * 18);
    // The least is sideways at 728 × 328, on a panel with three buttons.
    expect(Math.min(...spare)).toBe(37);
  });

  it('Close fits the plate and the outline on one line at 320', () => {
    for (const lang of LANGS) {
      const close = word(lang, 'panel.close');
      expect(caps('action')(close), lang).toBeLessThanOrEqual(inner(320) - 2 * space.xl);
      expect(control(close), lang).toBeLessThanOrEqual(
        inner(320) - 2 * space.md - 2 * layout.iconBorder,
      );
    }
  });
});
