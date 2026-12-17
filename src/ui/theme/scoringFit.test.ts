import { describe, expect, it } from 'vitest';
import { seaznQrPlan } from '@/domain/qr/seaznQr';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import { cutNextLabel } from '@/domain/session/nextLine';
import type { ScoringWord } from '@/services/scoringLinkPort';
import { layout, space } from '@/ui/theme/tokens';
import { typeScale } from '@/ui/theme/type';
import { loadFont } from '../../../test/fontMetrics';
import { linesOf } from '../../../test/textFit';
import { FAKE_SCORING_URL } from '../../../test/fakeScoringLinkPort';

// Spec §10, Q-C2 and the owner's board: Remote scoring has a panel over the camera half. It is proved to fit here, on
// the screens real phones have, from the token and type declarations, the fonts the app ships (test/fontMetrics.ts) and
// the dictionaries: none of it is read from the components. Whether real text stays inside is the device checklist's
// (Task 11).
//
// W, H in dp: viewfinderFit's four shapes. Spec §1's smallest, the least strip room, the board's own, a large phone.
const GEOMETRIES = [
  [640, 360],
  [800, 360],
  [844, 390],
  [915, 412],
] as const;

const LANGUAGES = [
  ['en', en],
  ['es', es],
  ['fr', fr],
  ['nl', nl],
] as const;
type Dictionary = Readonly<Record<string, string>>;

const stack = (items: readonly number[], gap: number, pad: number) =>
  2 * pad + items.reduce((sum, item) => sum + item, 0) + gap * (items.length - 1);

const barlow700 = loadFont('barlow-condensed-700');
const geist400 = loadFont('geist-400');
const geist500 = loadFont('geist-500');

/** `metricUnit`: Geist 500 at 12. The hint, the countdown. */
const unitWidth = (text: string) => geist500.width(text, typeScale.metricUnit.fontSize);
/** `control`: Geist 500 at 14. The Hide button's word. */
const controlWidth = (text: string) => geist500.width(text, typeScale.control.fontSize);
/** `panelTitle` (R8b): Barlow Condensed 700 at 22, uppercase, letter-spaced. The panel's title. */
const titleWidth = (text: string) =>
  barlow700.width(text.toUpperCase(), typeScale.panelTitle.fontSize) +
  typeScale.panelTitle.letterSpacing * [...text].length;
/** `body`: Geist 400 at 15. The asking and refusal sentences. */
const bodyWidth = (text: string) => geist400.width(text, typeScale.body.fontSize);

// ---------------------------------------------------------------------------------------------------------------
// The code panel and the QR's size (F7, D13, B3, B4)
// ---------------------------------------------------------------------------------------------------------------

/**
 * The panel is `absoluteFill` of the camera half, padded `layout.controlsPad` with `layout.controlsGap` between its
 * children. The camera half is what the controls half leaves (owner, 2026-10-08): the window less
 * `layout.controlsHalf`, 330 at 640 (it was (W - 2 × the controls padding) / 2 = 304 before the ruling, which
 * Chromium measured). So the panel's content is that less its own padding: 298 at 640.
 */
const cameraHalf = (width: number) => width - layout.controlsHalf;
const panelWidth = (width: number) => cameraHalf(width) - 2 * layout.controlsPad;

/** Whole dp the QR is least allowed to leave over. */
const SLACK = 4;
/** The panel is the camera half's whole height, and the smallest screen is 360 tall. */
const SMALLEST = 360;

const URL_STG = FAKE_SCORING_URL;
const URL_PRD = FAKE_SCORING_URL.replace('stg.seaznsports.com', 'seaznsports.com');

let geometriesChecked = 0;

describe('the code panel (F7, D13)', () => {
  it('the panel is 298 dp wide at 640 (the half the layout gives the camera, less the padding)', () => {
    expect(cameraHalf(640)).toBe(330);
    expect(panelWidth(640)).toBe(298);
    expect(GEOMETRIES.map(([width]) => panelWidth(width))).toEqual([298, 458, 502, 573]);
  });

  it('the title is one line in all four languages, measured at `panelTitle` (Barlow Condensed 700, 22/24, caps)', () => {
    let checked = 0;
    for (const [lang, dictionary] of LANGUAGES) {
      const title = dictionary['stream.scoring.title'] ?? '';
      expect(linesOf(title, panelWidth(640), titleWidth), lang).toBe(1);
      expect(titleWidth(title), lang).toBeLessThanOrEqual(panelWidth(640));
      checked += 1;
    }
    expect(checked).toBe(4);
    // As measured with the shipped font: the widest is French at 227.8 of the 298 dp, so a larger title has room to grow.
    expect(
      LANGUAGES.map(
        ([, dictionary]) =>
          Math.round(titleWidth(dictionary['stream.scoring.title'] ?? '') * 10) / 10,
      ),
    ).toEqual([159.8, 181.4, 227.8, 203.9]);
    // The board's size and line height, written out beside the token they are read from.
    expect([typeScale.panelTitle.fontSize, typeScale.panelTitle.lineHeight]).toEqual([22, 24]);
  });

  // Court stream §5.6: the title names the match, `{label}` cut as the Next line cuts it (`cutNextLabel`), on ONE line
  // (`numberOfLines` 1): what still does not fit is cut by the line's own ellipsis, so the panel's height never moves.
  // The owner's phone (728 × 328) gives the panel 386 dp. As measured with the shipped font.
  it('the titled panel: a short label whole at 298, a realistic one whole at 386, and the cut’s widest at 386, in all four languages', () => {
    const titled = (dictionary: Dictionary, label: string) =>
      titleWidth(
        (dictionary['stream.scoring.titleMatch'] ?? '').replace('{label}', cutNextLabel(label)),
      );
    const at = (label: string) =>
      LANGUAGES.map(([, dictionary]) => Math.round(titled(dictionary, label) * 10) / 10);
    expect(panelWidth(728)).toBe(386);
    // "Northside v Riverside" fits the narrowest panel whole.
    expect(at('Northside v Riverside')).toEqual([262.2, 265.0, 274.0, 262.9]);
    for (const width of at('Northside v Riverside'))
      expect(width).toBeLessThanOrEqual(panelWidth(640));
    // "Example Town v Sample CC" is cut at 640's 298 by the line's ellipsis, and whole on the owner's phone.
    const realistic = at('Example Town v Sample CC');
    expect(realistic).toEqual([305.3, 308.2, 317.2, 306.1]);
    for (const width of realistic) {
      expect(width).toBeGreaterThan(panelWidth(640));
      expect(width).toBeLessThanOrEqual(panelWidth(728));
    }
    // The longest realistic label, as the cut leaves it ("Example Town v Sample Crick…"), still fits 386.
    const cut = at('Example Town v Sample Cricket Club');
    expect(cut).toEqual([350.0, 352.8, 361.8, 350.7]);
    for (const width of cut) expect(width).toBeLessThanOrEqual(panelWidth(728));
    // The one line is the title's 24 dp in the stack below, label or none.
    expect(typeScale.panelTitle.lineHeight).toBe(24);
  });

  const hintLines = () => {
    const lines = LANGUAGES.map(([, dictionary]) =>
      linesOf(dictionary['stream.scoring.hint'] ?? '', panelWidth(640), unitWidth),
    );
    return lines;
  };

  it('the hint is one line in all four languages at the narrowest panel, the widest being French at 242.2 (en 163.7, es 237.1, nl 218.6)', () => {
    const lines = hintLines();
    expect(lines).toHaveLength(4);
    expect(Math.max(...lines)).toBe(1);
    const widths = LANGUAGES.map(([, dictionary]) =>
      unitWidth(dictionary['stream.scoring.hint'] ?? ''),
    );
    expect(widths.map((each) => Math.round(each * 10) / 10)).toEqual([163.7, 237.1, 242.2, 218.6]);
    for (const each of widths) expect(each).toBeLessThanOrEqual(panelWidth(640));
  });

  it('the symbol is 57 units on both hosts: 49 modules and a quiet zone of 4 a side', () => {
    const units = [seaznQrPlan(URL_STG).total, seaznQrPlan(URL_PRD).total];
    expect(units).toEqual([57, 57]);
    expect(URL_PRD).not.toBe(URL_STG); // anti-vacuity: two different links
  });

  it('qrSize is the largest whole multiple of the symbol that fits, derived from the tokens and pinned', () => {
    const UNITS = seaznQrPlan(URL_STG).total;
    const lines = Math.max(...hintLines());
    const room =
      SMALLEST -
      2 * layout.controlsPad -
      3 * layout.controlsGap -
      typeScale.panelTitle.lineHeight -
      lines * typeScale.metricUnit.lineHeight -
      layout.iconButton -
      SLACK;
    const perModule = Math.floor(room / UNITS);
    expect(layout.qrSize).toBe(perModule * UNITS);
    // The literals, as measured: 200 dp of room, 3 dp a module, 171.
    expect(room).toBe(200);
    expect(perModule).toBe(3);
    expect(layout.qrSize).toBe(171);
  });

  it('is largest and fits: 327 of 360, and one more dp a module does not', () => {
    const UNITS = seaznQrPlan(URL_STG).total;
    const title = typeScale.panelTitle.lineHeight;
    const hint = typeScale.metricUnit.lineHeight;
    const shown = stack(
      [title, layout.qrSize, hint, layout.iconButton],
      layout.controlsGap,
      layout.controlsPad,
    );
    // 24 + 171 + 16 + 48 = 259 for the four items, 3 × 12 = 36 of gaps, 2 × 16 = 32 of padding.
    expect(shown).toBe(327);
    const tooBig = stack(
      [title, 4 * UNITS, hint, layout.iconButton],
      layout.controlsGap,
      layout.controlsPad,
    );
    expect(tooBig).toBe(384);
    expect(tooBig).toBeGreaterThan(SMALLEST);
    for (const [, height] of GEOMETRIES) {
      expect(shown + SLACK).toBeLessThanOrEqual(height);
      geometriesChecked += 1;
    }
  });

  it('the code fits the panel’s width at every geometry', () => {
    for (const [width] of GEOMETRIES) expect(layout.qrSize).toBeLessThanOrEqual(panelWidth(width));
    expect(layout.qrSize).toBeLessThanOrEqual(panelWidth(640));
  });

  it('counted four geometries (anti-vacuity)', () => {
    expect(geometriesChecked).toBe(GEOMETRIES.length);
    expect(GEOMETRIES).toHaveLength(4);
  });
});

describe('the panel without a code fits too', () => {
  // The asking sentence and the seven refusals are `body` text, with {seconds} filled with 300 (the widest, as
  // budgets.test.ts does), measured in the narrowest panel.
  const SENTENCE_KEYS: Readonly<Record<ScoringWord, string>> = {
    code_ended: 'stream.scoring.refused.codeEnded',
    replaced: 'stream.scoring.refused.replaced',
    match_finished: 'stream.scoring.refused.matchFinished',
    no_match: 'stream.scoring.refused.noMatch',
    not_entitled: 'stream.scoring.refused.notEntitled',
    rate_limited: 'stream.scoring.refused.rateLimited',
    unavailable: 'stream.scoring.refused.unavailable',
  };

  it('every sentence, in every language, leaves the title and Hide room in 360: (7 + 1) × 4 = 32 strings', () => {
    // Typed over every word, so an eighth word is a compile error here; a UI file may not import the port's value list.
    const keys = ['stream.scoring.asking', ...Object.values(SENTENCE_KEYS)];
    expect(keys).toHaveLength(8);
    let checked = 0;
    let worst = 0;
    for (const [lang, dictionary] of LANGUAGES) {
      for (const key of keys) {
        const text = ((dictionary as Dictionary)[key] ?? '').replace('{seconds}', '300');
        const lines = linesOf(text, panelWidth(640), bodyWidth);
        const total = stack(
          [typeScale.panelTitle.lineHeight, lines * typeScale.body.lineHeight, layout.iconButton],
          layout.controlsGap,
          layout.controlsPad,
        );
        expect({ lang, key, fits: total <= SMALLEST }).toEqual({ lang, key, fits: true });
        worst = Math.max(worst, lines);
        checked += 1;
      }
    }
    expect(checked).toBe(32);
    expect(worst).toBeGreaterThanOrEqual(1);
    expect(worst).toBeLessThanOrEqual(3);
  });
});

// B3: the bottom row is one row: the countdown bar, "Hides in {n} s" and Hide, in the panel's width. The bar takes
// what the other two leave and must still read as a bar.
describe('the bottom row’s countdown fits beside Hide (B3)', () => {
  /** The least the bar may be and still read as a bar. */
  const BAR_LEAST = 32;
  let rows = 0;

  it.each(GEOMETRIES)('at %i × %i every language leaves the bar at least 32 dp', (width) => {
    for (const [lang, dictionary] of LANGUAGES) {
      // The text at 10 s, its widest figure count: the hook never goes above 10 (SCORING_SHOW_SECONDS).
      const text = (dictionary['stream.scoring.hidesIn'] ?? '').replace('{seconds}', '10');
      expect(linesOf(text, panelWidth(width), unitWidth), lang).toBe(1);
      const hide = Math.max(
        layout.iconButton,
        controlWidth(dictionary['stream.scoring.hide'] ?? '') +
          2 * space.md +
          2 * layout.iconBorder,
      );
      const bar = panelWidth(width) - unitWidth(text) - hide - 2 * layout.controlsGap;
      expect({ lang, bar: bar >= BAR_LEAST }).toEqual({ lang, bar: true });
      rows += 1;
    }
  });

  it('counted 4 geometries × 4 languages = 16 rows (anti-vacuity)', () => {
    expect(rows).toBe(16);
  });
});
