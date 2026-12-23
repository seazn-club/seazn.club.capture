import { describe, expect, it } from 'vitest';
import { ICE_HOCKEY } from '@/domain/scoring/iceHockeyFacts';
import { orderedClasses } from '@/domain/scoring/periodEngine';
import en from '@/i18n/en.json';
import {
  clockBarHeight,
  columnHeight,
  goalHeight,
  headHeight,
  MARKS_HEIGHT,
  TAG_HEIGHT,
  TIER_FACES,
} from '@/ui/theme/columnBoard';
import {
  LANGUAGES,
  WIDTHS,
  caps,
  clockWordsFit,
  column,
  columnWordsFit,
  fill,
  lineWidth,
  markWidth,
  reader,
  rulesFit,
  sentencesFit,
  sheetWordsFit,
  tabular,
  teamText,
  toolWordsFit,
  type Dictionary,
} from '@/ui/theme/periodFit.testkit';
import { layout, space } from '@/ui/theme/tokens';
import { maxFontScale, typeScale } from '@/ui/theme/type';
import { linesOf } from '../../../test/textFit';

// The ice hockey pad's fit (S2-8 plan Task 10; design §6.7), portrait, at 320 (the narrowest the pads are held to) and
// 360 dp in four languages: `periodFit.testkit`'s rooms, widths and shared cases on its own words, and what only it draws:
// a word for every penalty, a full-width Penalty, and a goal with a kind and two assists. What is cut is listed here by
// name, never set smaller. Whether real text stays inside is the device check's.

const words = reader('scoring.iceHockey.');
const { said } = words;

/** The classes the engine's own config has, written out (design §6.2), in its order. */
const CLASSES = [
  'minor',
  'bench_minor',
  'double_minor',
  'major',
  'misconduct',
  'game_misconduct',
  'match',
] as const;

describe('the clock bar', () => {
  it('“20:00”, the whole period it counts down from, stands in the face at the full size at 320', () => {
    expect(maxFontScale.clockHero).toBe(1);
    expect(tabular('clockHero')('20:00')).toBeLessThanOrEqual(column(320));
  });

  clockWordsFit(words, '6 v 5');
});

describe('a team’s column', () => {
  columnWordsFit(words);

  it.each(LANGUAGES)('%s: Penalty is whole in its full-width row', (_lang, dictionary) => {
    const label = said(dictionary, 'column.suspension');
    for (const width of WIDTHS)
      expect(caps('actionSecondary')(label), label).toBeLessThanOrEqual(
        teamText(width) - 2 * space.sm,
      );
  });

  // Penalty takes the place of Card's and Corner's cells, one touch target too: the board is field hockey's height.
  it.each(['full', 'compact'] as const)('%s: the column is no taller than football’s', (tier) => {
    const { gap } = TIER_FACES[tier];
    const head = headHeight(tier) - MARKS_HEIGHT + 2 * TAG_HEIGHT;
    const play =
      2 * space.sm + layout.padSideBar + head + goalHeight(tier) + 2 * gap + layout.touch;
    expect(play).toBeLessThanOrEqual(columnHeight(tier));
    // The shortest window, 560 dp, has 354 of board; the row of attempts takes 16 of it.
    if (tier === 'compact') expect(clockBarHeight(tier) + play + 16).toBeLessThanOrEqual(560 - 206);
  });
});

/** `text` as one line of a mark draws it in `width`: whole, or its first letters and an ellipsis. */
function ellipsized(text: string, width: number): string {
  if (markWidth(text) <= width) return text;
  for (let kept = text.length - 1; kept >= 0; kept -= 1)
    if (markWidth(`${text.slice(0, kept)}…`) <= width) return `${text.slice(0, kept)}…`;
  return 'nothing';
}

describe('the suspension marks', () => {
  /** Each class's word, its longest time (none: for the rest of the match). */
  const MARKS = [
    ['mark.minutes', '2', '2:00'],
    ['mark.minutes', '4', '4:00'],
    ['mark.minutes', '5', '5:00'],
    ['mark.misconduct', '', '10:00'],
    ['mark.game_misconduct', '', ''],
    ['mark.match', '', '5:00'],
  ] as const;
  /** The class's room: the column's less “#99”, the time and, on the last line, “+9”. */
  const room = (width: number, time: string, more: string) =>
    teamText(width) -
    (markWidth('#99') + space.xs) -
    (time === '' ? 0 : markWidth(time) + space.xs) -
    (more === '' ? 0 : space.sm + markWidth(more));

  it('beside a two-figure number and its time each class’s word is whole, but these three at 320 with “+9” after them', () => {
    const cut: string[] = [];
    for (const [lang, dictionary] of LANGUAGES)
      for (const [word, minutes, time] of MARKS)
        for (const width of WIDTHS)
          for (const more of ['', '+9']) {
            const text = fill(said(dictionary, word), { minutes });
            if (markWidth(text) > room(width, time, more))
              cut.push(`${lang} ${width} ${text}${more}`);
          }
    expect(cut).toEqual(['es 320 M. cond.+9', 'fr 320 Incond.+9', 'nl 320 Wangedr.+9']);
  });

  // A name gives way as the class's word does, each in proportion to its length (`SuspensionTag`: both shrink by 1).
  it.each([
    ['R. Ito', ['Misc. | R. Ito', 'M. c… | R.…', 'Inco… | R. …', 'Wan… | R…']],
    ['Alexandra Ito', ['… | Alexa…', 'M.… | Alex…', 'In… | Alex…', 'W… | Alex…']],
    [
      'Sheffield Wednesday Town',
      ['nothing | Sheffie…', '… | Sheffi…', '… | Sheffi…', '… | Sheffi…'],
    ],
  ] as const)(
    'with no number, “%s” and the class’s word share 60 dp at 320 beside ten minutes and “+9”: what is left of each',
    (name, left) => {
      const shared = teamText(320) - markWidth('10:00') - markWidth('+9') - 2 * space.xs - space.sm;
      expect(Math.round(shared)).toBe(60);
      const drawn = LANGUAGES.map(([, dictionary]) => {
        const word = said(dictionary, 'mark.misconduct');
        const share = Math.min(1, shared / (markWidth(word) + markWidth(name)));
        return [word, name].map((text) => ellipsized(text, markWidth(text) * share)).join(' | ');
      });
      expect(drawn).toEqual(left);
    },
  );

  it('a word that is cut keeps its first letters, and the number and the time are whole', () => {
    expect(room(320, '10:00', '+9')).toBeGreaterThanOrEqual(markWidth('Wan…'));
  });
});

describe('the tools', () => {
  toolWordsFit(words);
});

describe('the sheets', () => {
  // A game misconduct is for the rest of the match, so End early never names one (`endRows`).
  const timed = CLASSES.filter((each) => each !== 'game_misconduct');
  sheetWordsFit(words, { classes: timed.map((each) => `class.${each}`), what: 'piece.ps' });
});

describe('the last-tap line, History and Match details', () => {
  sentencesFit(words, {
    kind: 'goalKind.ps',
    piece: 'piece.ps',
    class: 'class.game_misconduct',
  });
  rulesFit(words, CLASSES);

  it('the rules list the classes the engine’s own config has', () => {
    expect(orderedClasses(ICE_HOCKEY, ICE_HOCKEY.module.configSchema.parse({}))).toEqual(CLASSES);
  });
});

describe('a goal’s sentence with its kind, scorer and two assists (ruling R21)', () => {
  /** The sentence's room: the pad's column less Undo at its own width (`UndoButton`) and the gap between them. */
  const beside = (dictionary: Dictionary, width: number) => {
    const undo =
      caps('actionSecondary')(dictionary['scoring.pad.undo'] ?? '') +
      (layout.padUndoHead + layout.padUndoBody + space.sm) +
      2 * space.md +
      2 * layout.iconBorder;
    return column(width) - space.sm - Math.max(96, undo);
  };
  const KINDS = [null, 'pp', 'sh', 'ps'] as const;
  /** The sentences of more than the line's three lines, which end in an ellipsis: by language, width and kind. */
  const cutOf = (who: string) => {
    const cut: string[] = [];
    for (const [lang, dictionary] of LANGUAGES)
      for (const width of WIDTHS)
        for (const kind of KINDS) {
          const vars = { team: 'Riverside IHC', who, at: ' 17:55' };
          const text =
            kind === null
              ? fill(said(dictionary, 'last.goal'), vars)
              : fill(said(dictionary, 'last.goalKind'), {
                  ...vars,
                  kind: said(dictionary, `goalKind.${kind}`),
                });
          if (linesOf(text, beside(dictionary, width), lineWidth) > layout.padLineLines)
            cut.push(`${lang} ${width} ${kind ?? 'no kind'}`);
        }
    return cut;
  };
  const DUTCH_320 = ['nl 320 no kind', 'nl 320 pp', 'nl 320 sh', 'nl 320 ps'];

  it('with shirt numbers it is whole in three lines, but in Dutch at 320, whose Undo is the widest', () => {
    expect(cutOf(' · #9 R. Ito (#7, #4)')).toEqual(DUTCH_320);
  });

  it('with none it is whole too, but in Dutch at 320, and at 360 when it has a kind', () => {
    expect(cutOf(' · R. Ito (R. Garcia, R. Dlamini)')).toEqual([
      ...DUTCH_320,
      ...['nl 360 pp', 'nl 360 sh', 'nl 360 ps'],
    ]);
  });

  it('with three full names it is cut at 320 in every language, and at 360 for these kinds', () => {
    expect(cutOf(' · Alexandra Ito (Roberta Garcia, Rebecca Dlamini)')).toEqual([
      ...['en 320 no kind', 'en 320 pp', 'en 320 sh', 'en 320 ps', 'en 360 sh'],
      ...['es 320 no kind', 'es 320 pp', 'es 320 sh', 'es 320 ps', 'es 360 pp', 'es 360 sh'],
      ...['fr 320 no kind', 'fr 320 pp', 'fr 320 sh', 'fr 320 ps', 'fr 360 pp', 'fr 360 ps'],
      ...DUTCH_320,
      ...['nl 360 no kind', 'nl 360 pp', 'nl 360 sh', 'nl 360 ps'],
    ]);
  });
});

describe('every scoring.iceHockey key', () => {
  // Heard, never drawn: a width says nothing of them.
  const HEARD = [
    'tallySaid',
    'clock.said',
    'hold.name',
    'mark.said',
    'mark.saidLeft',
    'mark.more',
    ...['goal', 'suspension', 'corner', 'scored', 'missed'].map((word) => `column.${word}Said`),
  ];
  // Ice hockey has no corner: field hockey's button, in the shared set of words.
  const NOT_DRAWN = ['column.corner'];

  it('is measured above, or is heard and not drawn', () => {
    const keys = words.under(en, '');
    expect(keys.length).toBeGreaterThan(160);
    const owned = [...HEARD, ...NOT_DRAWN];
    for (const word of owned) expect(keys, word).toContain(word);
    expect(keys.filter((word) => !words.read.has(word) && !owned.includes(word))).toEqual([]);
  });
});
