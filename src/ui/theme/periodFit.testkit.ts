import { expect, it } from 'vitest';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import { layout, space } from '@/ui/theme/tokens';
import { typeScale, type TypeRole } from '@/ui/theme/type';
import { loadFont } from '../../../test/fontMetrics';
import { linesOf } from '../../../test/textFit';

// What the two hockeys' fit files share (hockeyFit, iceHockeyFit; S2-8 plan Tasks 8 and 10): the rooms, written out from
// the tokens and the components' styles, the widths, measured from the fonts the app ships, and the cases that are the
// same for any sport the period pad draws. Not a test file and not a barrel; it names no sport. Each file reads its
// keys through its own `reader`, and says in its last test that none was left out.

export const LANGUAGES = [
  ['en', en],
  ['es', es],
  ['fr', fr],
  ['nl', nl],
] as const;
export type Dictionary = Readonly<Record<string, string>>;
export const WIDTHS = [320, 360] as const;

export const barlow600 = loadFont('barlow-condensed-600');
export const barlow700 = loadFont('barlow-condensed-700');
const geist400 = loadFont('geist-400');
const geist500 = loadFont('geist-500');

/** An uppercase, letter-spaced Barlow Condensed 600 role. */
export const caps =
  (role: 'actionSecondary' | 'diagSection' | 'pausedTag' | 'goalWord') => (text: string) =>
    barlow600.width(text.toUpperCase(), typeScale[role].fontSize) +
    typeScale[role].letterSpacing * [...text].length;
/** Barlow Condensed 700 with tabular digits: the clock, the scores, a mark. */
export const tabular = (role: TypeRole) => (text: string) =>
  [...text].reduce(
    (sum, char) =>
      sum +
      (/\d/.test(char)
        ? barlow700.advanceOfName('zero.tf')
        : barlow700.advance(char.codePointAt(0) ?? 0)) *
        typeScale[role].fontSize,
    0,
  );
export const markWidth = tabular('periodScore');
export const nameWidth = (text: string) => barlow600.width(text, typeScale.matchName.fontSize);
export const rowWidth = (text: string) => geist500.width(text, typeScale.controlInk.fontSize);
export const noteWidth = (text: string) => geist500.width(text, typeScale.metricUnit.fontSize);
export const lineWidth = (text: string) => geist500.width(text, typeScale.control.fontSize);
export const bodyWidth = (text: string) => geist400.width(text, typeScale.body.fontSize);
export const statusWidth = (text: string) => geist400.width(text, typeScale.status.fontSize);

/** The pad's column, and the clock's face: the screen less its padding. */
export const column = (width: number) => width - 2 * space.md;
/** A team column's text: half the pad's column less the gap, less its padding. */
export const teamText = (width: number) => (column(width) - space.sm) / 2 - 2 * space.sm;
/** Card's and Corner's cells: half the column's text less the gap between them. */
export const cell = (width: number) => (teamText(width) - space.xs) / 2;
export const toolText = (width: number) =>
  (column(width) - space.sm) / 2 - 2 * space.sm - 2 * layout.iconBorder;
export const rowText = (width: number) => width - 4 * space.md - 2 * layout.iconBorder;

export const fill = (text: string, vars: Readonly<Record<string, string>>) =>
  Object.entries(vars).reduce((out, [name, value]) => out.replace(`{${name}}`, value), text);
/** What wraps is never broken at a letter. */
export const wordsFit = (text: string, room: number, measure: (text: string) => number) =>
  text.split(' ').every((word) => measure(word) <= room);

export const LONG_NAMES = ['Wanderers United Academy', 'Sheffield Wednesday Town'] as const;
export const TEAM = LONG_NAMES[0];
export const PLAYER = `#99 ${LONG_NAMES[1]}`;

/** One sport's words, read by the key after its prefix; `read` holds every one a case has measured. */
export type Words = ReturnType<typeof reader>;
export function reader(prefix: string) {
  const read = new Set<string>();
  const said = (dictionary: Dictionary, word: string) => {
    const text = dictionary[prefix + word] ?? '';
    expect(text, prefix + word).not.toBe('');
    read.add(word);
    return text;
  };
  const under = (dictionary: Dictionary, group: string) =>
    Object.keys(dictionary)
      .filter((key) => key.startsWith(prefix + group))
      .map((key) => key.slice(prefix.length));
  return { said, under, read };
}

/** The clock bar's words: `strength` is the widest the sport has ("11 v 10"). */
export function clockWordsFit({ said, under }: Words, strength: string) {
  it.each(LANGUAGES)(
    `%s: every period’s word, the PAUSED tag and “${strength}” share one line, and each plate word fits`,
    (_lang, dictionary: Dictionary) => {
      const tag =
        caps('pausedTag')(said(dictionary, 'clock.paused')) +
        2 * layout.pausedTagPadX +
        2 * layout.iconBorder;
      const beside = tag + markWidth(strength) + 2 * space.sm;
      const periods = under(dictionary, 'period.');
      expect(periods.length).toBe(14);
      for (const word of periods) {
        // A period the phone has no word for is the engine's own name for it.
        const text = fill(said(dictionary, word), { period: 'OT12' });
        expect(caps('diagSection')(text) + beside, text).toBeLessThanOrEqual(column(320));
      }
      expect(caps('diagSection')(said(dictionary, 'end.fullTime'))).toBeLessThanOrEqual(
        column(320),
      );
      for (const word of ['start', 'pause', 'resume'])
        expect(
          caps('actionSecondary')(said(dictionary, `clock.${word}`)) + 14 + 2 * space.sm,
          word,
        ).toBeLessThanOrEqual(column(320));
    },
  );
}

/** A column's name and its Goal, Scored and Missed. */
export function columnWordsFit({ said }: Words) {
  it('names of 24 characters break at no letter, and are cut at two lines', () => {
    for (const width of WIDTHS)
      for (const name of LONG_NAMES) {
        expect(wordsFit(name, teamText(width), nameWidth), name).toBe(true);
        expect(linesOf(name, teamText(width), nameWidth)).toBeGreaterThan(layout.padNameLines);
      }
  });

  it.each(LANGUAGES)(
    '%s: Goal and Scored under the numeral, Missed in its row',
    (_lang, dictionary: Dictionary) => {
      for (const width of WIDTHS) {
        for (const word of ['goal', 'scored']) {
          const label = said(dictionary, `column.${word}`);
          expect(caps('goalWord')(label), label).toBeLessThanOrEqual(
            teamText(width) - 2 * space.xs,
          );
        }
        const missed = said(dictionary, 'column.missed');
        expect(caps('actionSecondary')(missed)).toBeLessThanOrEqual(teamText(width) - 2 * space.sm);
      }
    },
  );
}

/** The tools' row. */
export function toolWordsFit({ said, under }: Words) {
  it.each(LANGUAGES)(
    '%s: every End of period word beside More takes at most two lines, no word broken',
    (_lang, dictionary: Dictionary) => {
      const ends = under(dictionary, 'end.');
      expect(ends.length).toBe(11);
      for (const word of [...ends, 'tool.more']) {
        const label = fill(said(dictionary, word), { period: 'OT12' });
        for (const width of WIDTHS) {
          expect(wordsFit(label, toolText(width), caps('actionSecondary')), label).toBe(true);
          expect(
            linesOf(label, toolText(width), caps('actionSecondary')),
            `${label} @${width}`,
          ).toBeLessThanOrEqual(layout.padToolLines);
        }
      }
    },
  );
}

/** Every sheet's rows, `drawn` the fills of a sport's own: every class End early can name, and its longest set piece. */
export function sheetWordsFit(
  { said, under }: Words,
  drawn: { readonly classes: readonly string[]; readonly what: string },
) {
  /** Every row's words with its fills at their longest, in the language. */
  const rowsOf = (dictionary: Dictionary, drawnClass: string) => {
    const vars = {
      team: TEAM,
      who: PLAYER,
      class: said(dictionary, drawnClass),
      what: said(dictionary, drawn.what),
      minutes: '10',
    };
    return [
      ...['sheet.', 'reason.', 'class.', 'goalKind.', 'piece.', 'outcome.', 'more.'].flatMap(
        (prefix) => under(dictionary, prefix),
      ),
    ].map((word) => fill(said(dictionary, word), vars));
  };

  it.each(LANGUAGES)(
    '%s: every row, class, reason and outcome in two lines, no word broken',
    (_lang, dictionary: Dictionary) => {
      const perClass = drawn.classes.map((each) => rowsOf(dictionary, each));
      // Counted for each class, so a group of keys that went missing cannot hide behind the other classes' rows.
      expect(perClass.map((each) => each.length)).toEqual(drawn.classes.map(() => 78));
      const rows = perClass.flat();
      for (const row of rows)
        for (const width of WIDTHS) {
          expect(wordsFit(row, rowText(width), rowWidth), `${row} @${width}`).toBe(true);
          expect(linesOf(row, rowText(width), rowWidth), `${row} @${width}`).toBeLessThanOrEqual(2);
        }
    },
  );

  it.each(LANGUAGES)(
    '%s: a row’s note takes at most two lines under it',
    (_lang, dictionary: Dictionary) => {
      for (const word of ['sheet.escalated', 'sheet.endAgain', 'sheet.addsNoGoal'])
        expect(linesOf(said(dictionary, word), rowText(320), noteWidth), word).toBeLessThanOrEqual(
          2,
        );
      expect(
        linesOf(fill(said(dictionary, 'sheet.endFirst'), { who: '#99' }), rowText(320), noteWidth),
      ).toBe(1);
    },
  );

  it.each(LANGUAGES)(
    '%s: Adjust clock: its title, Done, the four steppers in a row and the floor line in two',
    (_lang, dictionary: Dictionary) => {
      const sheet = (width: number) => width - 2 * space.md;
      expect(
        linesOf(said(dictionary, 'correct.title'), sheet(320), (text) =>
          barlow700.width(text.toUpperCase(), typeScale.title.fontSize),
        ),
      ).toBe(1);
      said(dictionary, 'correct.set');
      // A quarter of the row less the gaps, the row's own padding and border.
      const stepper = (sheet(320) - 3 * space.sm) / 4 - 2 * layout.iconBorder;
      for (const step of ['back60', 'back10', 'fwd10', 'fwd60'])
        expect(rowWidth(said(dictionary, `correct.${step}`)), step).toBeLessThanOrEqual(stepper);
      const floor = said(dictionary, 'correct.floor');
      expect(floor).toContain('{time}');
      expect(
        linesOf(floor.replace('{time}', '14:59'), sheet(320), statusWidth),
      ).toBeLessThanOrEqual(2);
    },
  );
}

/** The last-tap line's and History's sentences, filled with a sport's longest words. */
export function sentencesFit(
  { said, under }: Words,
  drawn: { readonly kind: string; readonly piece: string; readonly class: string },
) {
  it.each(LANGUAGES)(
    '%s: every sentence breaks at no letter in the line beside Undo, however long its fills',
    (_lang, dictionary: Dictionary) => {
      const vars = {
        team: TEAM,
        who: ` · ${PLAYER}`,
        at: ' 14:59',
        side: TEAM,
        kind: said(dictionary, drawn.kind),
        piece: said(dictionary, drawn.piece),
        class: said(dictionary, drawn.class),
        outcome: said(dictionary, 'outcome.post'),
        end: said(dictionary, 'end.fullTime'),
        ending: said(dictionary, 'ending.disqualified'),
        how: said(dictionary, 'settled.organiser'),
        what: said(dictionary, 'last.start'),
      };
      const words = [
        ...under(dictionary, 'last.'),
        ...under(dictionary, 'ending.'),
        ...under(dictionary, 'settled.'),
        'start.ask',
        'hint',
      ];
      const room = column(320) - 96;
      for (const word of words) {
        const text = fill(said(dictionary, word), vars);
        expect(wordsFit(text, room, lineWidth), text).toBe(true);
      }
    },
  );
}

/** Match details' rules, `classes` the match's own in their order. */
export function rulesFit({ said }: Words, classes: readonly string[]) {
  it.each(LANGUAGES)(
    '%s: every rule’s label is whole in the 112 dp column and its value whole beside it',
    (_lang, dictionary: Dictionary) => {
      const labels = [
        ...['format', 'overtime', 'shootout', 'suspensions'].map((word) =>
          said(dictionary, `rules.${word}`),
        ),
        ...classes.map((each) =>
          fill(said(dictionary, 'rules.class'), { class: said(dictionary, `class.${each}`) }),
        ),
      ];
      expect(layout.padRuleLabelMax).toBe(112);
      for (const label of labels) expect(wordsFit(label, 112, bodyWidth), label).toBe(true);
      const values = [
        'periods',
        'minutes',
        'suddenDeath',
        'shootoutAttempts.one',
        'shootoutAttempts.other',
        'restOfMatch',
        'none',
      ].map((word) => fill(said(dictionary, `rules.${word}`), { count: '4', minutes: '15' }));
      const room = column(320) - 112 - space.md;
      for (const value of values) {
        expect(wordsFit(value, room, bodyWidth), value).toBe(true);
        expect(linesOf(value, room, bodyWidth), value).toBeLessThanOrEqual(2);
      }
    },
  );
}
