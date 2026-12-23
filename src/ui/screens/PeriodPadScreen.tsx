import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { minutesAndSeconds } from '@/domain/scoring/matchClock';
import { holdsScreen, type PadHalf, type PadSide } from '@/domain/scoring/padView';
import {
  markSaid,
  markWord,
  offersSuspension,
  SHOWN_MARKS,
  type PeriodAction,
  type PeriodMark,
} from '@/domain/scoring/periodBoard';
import { PERIOD_TOOL } from '@/domain/scoring/periodPad';
import type { PeriodPadKey } from '@/domain/scoring/periodPadTypes';
import type { PeriodCfg, PeriodSport } from '@/domain/scoring/periodTypes';
import { useClockTick } from '@/hooks/useClockTick';
import { usePadText } from '@/hooks/usePadText';
import type { PeriodPadBoard, PeriodPadModel } from '@/hooks/usePeriodMatch';
import type { PeriodNow } from '@/hooks/usePeriodNow';
import { useBoardFaces, type BoardFaces } from '@/ui/components/boardFaces';
import { ClockBar } from '@/ui/components/ClockBar';
import { KeepScreenOn } from '@/ui/components/KeepScreenOn';
import { KickRow } from '@/ui/components/KickRow';
import { PadContent } from '@/ui/components/PadContent';
import { SuspensionTag } from '@/ui/components/SuspensionTag';
import { TeamColumn, type TeamAction, type TeamColumnView } from '@/ui/components/TeamColumn';
import { Text } from '@/ui/components/Text';
import { PeriodPadSheet } from '@/ui/screens/PeriodPadSheets';
import { MARKS_HEIGHT } from '@/ui/theme/columnBoard';
import { colour, layout, space } from '@/ui/theme/tokens';

/**
 * The pad of a sport played in periods with timed suspensions (S2-8 design §6), on one sport's facts: each such sport's
 * own screen (owner ruling 38) is this with its facts, and no condition here names one. Its frame is every pad's
 * (`PadContent`); in the halves' place, the clock bar with the players each team has, then the two team columns, home on
 * the left, each with its suspensions and buttons, and in the shoot-out each team's attempts. What moves with the clock
 * is in leaves that tick by themselves (the clock, a column's marks): nothing else is drawn again each second (AGENTS §8).
 */
export function PeriodPadScreen({ sport, model }: PeriodPadProps) {
  const { view, sheet, actions, board, now, display } = model;
  const { cfg } = display;
  const body = useMemo(
    () => (
      <PeriodBoardView
        sport={sport}
        cfg={cfg}
        board={board}
        halves={view.halves}
        now={now}
        covered={view.card !== null}
        onClock={actions.clock}
        onColumn={actions.column}
      />
    ),
    [sport, cfg, board, view.halves, view.card, now, actions],
  );
  return (
    <View style={styles.screen}>
      {holdsScreen(view.card) ? <KeepScreenOn /> : null}
      <PadContent
        model={model}
        covered={sheet !== null}
        body={body}
        brightTools
        holdTool={PERIOD_TOOL}
        holdName={`scoring.${sport.copy}.hold.name`}
      />
      <PeriodPadSheet copy={sport.copy} sheet={sheet} running={now.running} actions={actions} />
    </View>
  );
}

type PeriodPadProps = { readonly sport: PeriodSport; readonly model: PeriodPadModel };

type BoardProps = {
  readonly sport: PeriodSport;
  readonly cfg: PeriodCfg;
  readonly board: PeriodPadBoard;
  readonly halves: readonly [PadHalf<PeriodPadKey>, PadHalf<PeriodPadKey>];
  readonly now: PeriodNow;
  /** A card is over the score: nothing on the board takes a press, the clock's plate too. */
  readonly covered: boolean;
  readonly onClock: () => void;
  readonly onColumn: (id: string) => void;
};

/** The clock bar over the two columns; the board's own height picks its tier, as every clock hero's (`columnBoard.ts`). */
const PeriodBoardView = memo(function PeriodBoardView(props: BoardProps) {
  const { board, halves, now, covered, onClock, ...rest } = props;
  const [{ compact, heroSize }, measured] = useBoardFaces(keptHeight(rest.cfg));
  return (
    <View testID="period-board" onLayout={measured} style={styles.board}>
      <ClockLeaf
        now={now}
        covered={covered}
        onClock={onClock}
        compact={compact}
        heroSize={heroSize}
      />
      <View style={styles.columns}>
        {board.columns.map((column, at) => (
          <SideColumn
            key={column.side}
            {...rest}
            now={now}
            column={column}
            half={halves[at]!}
            kicks={board.kicks?.[at] ?? null}
            compact={compact}
          />
        ))}
      </View>
    </View>
  );
});

/**
 * The shoot-out's attempts stand under columns that keep two lines of marks (football's keep one), so a match that can go
 * to one keeps their row's height from the start: its board does not change faces when the shoot-out begins.
 */
const ATTEMPTS_HEIGHT = layout.kickMark + space.xs;
const keptHeight = (cfg: PeriodCfg): number => (cfg.shootout === null ? 0 : ATTEMPTS_HEIGHT);

type ClockLeafProps = BoardFaces & Pick<BoardProps, 'now' | 'covered' | 'onClock'>;

/** The clock and the players each team has, once a second while the clock runs. */
const ClockLeaf = memo(function ClockLeaf(props: ClockLeafProps) {
  const { now, covered, onClock, compact, heroSize } = props;
  useClockTick(now.running);
  const view = now.clockBar();
  return (
    <ClockBar
      view={covered ? { ...view, action: null } : view}
      strength={now.strength()}
      onAction={onClock}
      compact={compact}
      heroSize={heroSize}
    />
  );
});

type SideColumnProps = Omit<BoardProps, 'board' | 'halves' | 'covered' | 'onClock'> & {
  readonly column: PeriodPadBoard['columns'][number];
  readonly half: PadHalf<PeriodPadKey>;
  readonly kicks: readonly boolean[] | null;
  readonly compact: boolean;
};

/** A team's column in the operator's words, and in the shoot-out its attempts under it. */
const SideColumn = memo(function SideColumn(props: SideColumnProps) {
  const { column, kicks, compact, onColumn } = props;
  const view = useColumnView(props);
  return (
    <View testID={`column-${column.side}`} style={styles.side}>
      {/* No button here says why it is off, so no column keeps a line for a note. */}
      <TeamColumn view={view} onAction={onColumn} compact={compact} reserveNote={false} />
      {kicks === null ? null : <KickRow kicks={kicks} />}
    </View>
  );
});

/** The column's view: the team's name, score and buttons, and its marks' rows where the match gives suspensions at all. */
function useColumnView({ sport, cfg, column, half, now }: SideColumnProps): TeamColumnView {
  const words = usePadText();
  return useMemo<TeamColumnView>(
    () => ({
      label: half.label,
      bar: half.bar,
      value: half.value,
      cards: null,
      said: [],
      tags: [],
      rows: offersSuspension(sport, cfg) ? (
        <SuspensionMarks sport={sport} cfg={cfg} side={column.side} now={now} />
      ) : null,
      actions: column.actions.map((action) => teamAction(sport, cfg, action, words)),
    }),
    [sport, cfg, column, half, now, words],
  );
}

type Words = ReturnType<typeof usePadText>;

function teamAction(
  sport: PeriodSport,
  cfg: PeriodCfg,
  { id, label, said, primary, enabled }: PeriodAction,
  words: Words,
): TeamAction {
  return {
    id,
    label: words(label),
    said: words(said),
    primary,
    enabled,
    note: null,
    mark: squareMark(sport, cfg, id),
  };
}

/**
 * What a button's cell draws over its word: the corner's flag, and cards where the match's classes have card colours. With
 * no colour Card is its word alone, still a cell where the sport has a corner: a row of its own under Corner would take the
 * column past a short window. Null is a full-width row, as Goal's, for a sport with no corner beside it.
 */
function squareMark(sport: PeriodSport, cfg: PeriodCfg, id: string): TeamAction['mark'] {
  if (id.startsWith('corner.')) return 'corner';
  const coloured = Object.keys(cfg.suspensions?.classes ?? {}).some(
    (each) => sport.markOf(each) !== 'word',
  );
  if (!id.startsWith('suspension.')) return null;
  if (coloured) return 'card';
  return sport.corner === null ? null : 'word';
}

type MarksProps = {
  readonly sport: PeriodSport;
  readonly cfg: PeriodCfg;
  readonly side: PadSide;
  readonly now: PeriodNow;
};

/**
 * A team's running suspensions (design §6.2), one to a line, the soonest to end first and how many more there are at the
 * end of the last. It ticks by itself while the clock runs, so a mark goes, and the next takes its place, with no event.
 * Its lines' room stands with none running too, so a card or its end never moves a button.
 */
const SuspensionMarks = memo(function SuspensionMarks({ sport, cfg, side, now }: MarksProps) {
  const words = usePadText();
  useClockTick(now.running);
  const { shown, more } = now.marks(side);
  return (
    <View testID="suspension-marks" style={styles.marks}>
      {shown.map(({ mark, left }, at) => (
        <View key={at} style={styles.markRow}>
          <SuspensionTag {...tagOf(sport, cfg, mark, left, words)} />
          {more > 0 && at === shown.length - 1 ? (
            <Text
              testID="suspension-more"
              accessibilityLabel={words({
                key: `scoring.${sport.copy}.mark.more`,
                vars: { count: more },
              })}
              variant="periodScore"
              numberOfLines={1}
              style={styles.more}
            >
              {`+${more}`}
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
});

const tagOf = (
  sport: PeriodSport,
  cfg: PeriodCfg,
  mark: PeriodMark,
  left: number | null,
  words: Words,
) => ({
  mark: mark.mark,
  word: words(markWord(sport, cfg, mark.class)),
  label: mark.label,
  numbered: mark.numbered,
  left: left === null ? null : minutesAndSeconds(left),
  said: words(markSaid(sport, mark, left)),
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.ground },
  // Up into the pad's gap under the top bar, as football's: the same clock hero over the same columns.
  board: { flex: 1, gap: space.sm, marginTop: -layout.footballBoardLift },
  // The cards hug their content (owner ruling 152); a short board holds them to its height and their Goal squares give way.
  columns: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  side: { flex: 1, minWidth: 0, maxHeight: '100%', gap: space.xs },
  marks: { height: SHOWN_MARKS * MARKS_HEIGHT },
  markRow: { height: MARKS_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  more: { flexShrink: 0, color: colour.ink2 },
});
