import {
  withCard,
  type PadHalf,
  type PadLastTap,
  type PadSide,
  type PadStart,
  type PadStateCard,
  type PadSync,
  type PadText,
  type PadTool,
  type PadView,
} from '@/domain/scoring/padView';
import { periodValue } from '@/domain/scoring/periodBoard';
import {
  doneSaid,
  periodEndText,
  undoneSaid,
  type PeriodWords,
} from '@/domain/scoring/periodHistory';
import type { PeriodDisplay, PeriodPadKey } from '@/domain/scoring/periodPadTypes';
import { periodRuleRows } from '@/domain/scoring/periodRules';
import type { PeriodSport } from '@/domain/scoring/periodTypes';

/**
 * A match played in periods on the pad (S2-8 design §5, §6): the kit's view of it. The teams are the halves, home on
 * top, each with its score; no half takes a tap, the columns' buttons do (`periodBoard`), and the suspension marks are
 * the columns' too. The bottom row is End of period, while one can be recorded, and More. It names no sport.
 */

type View = PadView<PeriodPadKey>;
type Half = PadHalf<PeriodPadKey>;
type Text = PadText<PeriodPadKey>;

const SYNCED: PadSync = { kind: 'synced' };

export function periodPad(
  sport: PeriodSport,
  display: PeriodDisplay,
  sync: PadSync = SYNCED,
): View {
  const halves = [half(sport, display, 'first'), half(sport, display, 'second')] as const;
  const settled = settledText(sport, display);
  const view: View = {
    halves,
    tally: { shown: '', said: tallySaid(sport, halves) },
    details: { context: display.context, rules: periodRuleRows(sport, display.cfg) },
    start: startOf(sport, display),
    // No strip: the clock bar's period line says the period, and the strength line stands under it (ruling 281).
    strip: [],
    lastTap: lastTapOf(sport, display),
    sync,
    tools: toolsOf(sport, display),
    ...(settled === null ? {} : { result: settled }),
    card: null,
  };
  return withCard(view, cardOf(display, settled));
}

/**
 * Home's Finished card's score, first side first, the shoot-out's attempts in brackets ("3–2 (3–2)"). Numbers and
 * punctuation only, as a sport's `resultLine` must be. Nothing until the match is decided, nor for an abandoned one the
 * organiser has not settled.
 */
export function periodResultLine(display: PeriodDisplay): string {
  if (display.phase !== 'decided' || isCancelled(display)) return '';
  const { score, shootout } = display;
  const line = `${score.first}–${score.second}`;
  return shootout === null ? line : `${line} (${shootout.scored.first}–${shootout.scored.second})`;
}

/** Abandoned with nothing decided. The engine's phase stays `abandoned` after a settle, so that is asked first. */
const isCancelled = ({ enginePhase, settled }: PeriodDisplay): boolean =>
  enginePhase === 'abandoned' && settled === null;

/** The card over the score once the match is decided: the organiser's settle by name, else a result, or none reached. */
function cardOf(display: PeriodDisplay, settled: Text | null): PadStateCard<PeriodPadKey> | null {
  if (display.phase !== 'decided') return null;
  if (isCancelled(display)) return { kind: 'cancelled' };
  const recorded = { kind: 'resultRecorded', undoLeft: null } as const;
  return settled === null ? recorded : { ...recorded, title: settled };
}

/** The words an event's sentence needs of the match: the teams' names and the config its times are counted in. */
export const periodWords = (sport: PeriodSport, display: PeriodDisplay): PeriodWords => ({
  sport,
  names: { first: display.sides.first.name, second: display.sides.second.name },
  cfg: display.cfg,
});

/** "Harbour won · by lot": the settle that stands, or null. */
const settledText = (sport: PeriodSport, display: PeriodDisplay): Text | null =>
  display.settled === null ? null : doneSaid(periodWords(sport, display), display.settled);

// ---------------------------------------------------------------------------------------------------------------
// The halves
// ---------------------------------------------------------------------------------------------------------------

const half = ({ copy }: PeriodSport, display: PeriodDisplay, seat: PadSide): Half => ({
  side: seat,
  label: display.sides[seat].name,
  value: periodValue(display, seat),
  periods: null,
  sub: null,
  marks: { clock: false, cards: [], said: [] },
  serving: null,
  plate: null,
  action: null,
  // Home carries the lime bar, away the lilac, as the match label does.
  bar: seat === 'first' ? 'lit' : 'dim',
  hint: { key: `scoring.${copy}.hint` },
  tappable: false,
});

/** The score as a screen reader says it ("Score: Riverside 2, Harbour 1"). */
const tallySaid = ({ copy }: PeriodSport, [first, second]: readonly [Half, Half]): Text => ({
  key: `scoring.${copy}.tallySaid`,
  vars: {
    first: first.label,
    firstGoals: first.value,
    second: second.label,
    secondGoals: second.value,
  },
});

// ---------------------------------------------------------------------------------------------------------------
// Before the start, the last tap, the tools
// ---------------------------------------------------------------------------------------------------------------

/** Before the match starts: the two teams and Start match. Who starts with the ball is not asked (design §5). */
function startOf({ copy }: PeriodSport, display: PeriodDisplay): PadStart<PeriodPadKey> | null {
  if (display.phase !== 'notStarted') return null;
  return {
    ask: { key: `scoring.${copy}.start.ask` },
    needsToss: false,
    sides: [
      { side: 'first', label: display.sides.first.name },
      { side: 'second', label: display.sides.second.name },
    ],
  };
}

function lastTapOf(sport: PeriodSport, display: PeriodDisplay): PadLastTap<PeriodPadKey> | null {
  const did = display.lastTap;
  if (did === null) return null;
  const words = periodWords(sport, display);
  if (did.kind === 'undone') return { text: undoneSaid(words, did.tap), undo: false };
  return { text: doneSaid(words, did), undo: display.undoable };
}

/** End of period's id: the one tool held for 3 s (ruling 284). */
export const PERIOD_TOOL = 'period';

const tool = (id: string, label: Text): PadTool<PeriodPadKey> => ({
  id,
  label,
  detail: null,
  kind: 'standard',
  enabled: true,
});

/**
 * The bottom row (design §6.4): End of period, named for what it ends, while the engine names what comes next and
 * anything stands after the start (never tied to the clock, so a match scored without it can still end a period); then
 * More.
 */
function toolsOf(
  sport: PeriodSport,
  { cfg, enginePhase, kickedOff, nextAdvance }: PeriodDisplay,
): readonly PadTool<PeriodPadKey>[] {
  const more = tool('more', { key: `scoring.${sport.copy}.tool.more` });
  if (nextAdvance === null || !kickedOff) return [more];
  return [tool(PERIOD_TOOL, periodEndText({ sport, cfg }, enginePhase)), more];
}
