import { memo, useCallback, useMemo, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native';
import type { CarromBoard, CarromColumn } from '@/domain/scoring/carromPad';
import { holdsScreen, type PadSide } from '@/domain/scoring/padView';
import type { CarromPadActions, CarromPadModel } from '@/hooks/useCarromMatch';
import type { CarromSheetView } from '@/hooks/useCarromSheets';
import { useT } from '@/hooks/useLanguage';
import { usePadText } from '@/hooks/usePadText';
import { AskSheet } from '@/ui/components/AskSheet';
import { BoardBar } from '@/ui/components/BoardBar';
import { KeepScreenOn } from '@/ui/components/KeepScreenOn';
import { NumberKeysSheet } from '@/ui/components/NumberKeysSheet';
import { PadContent } from '@/ui/components/PadContent';
import {
  DiscardAsk,
  MatchDetailsView,
  MatchHistory,
  StepSheetView,
} from '@/ui/components/PadSheets';
import { TeamColumn, type TeamColumnView } from '@/ui/components/TeamColumn';
import { Text } from '@/ui/components/Text';
import { carromTier } from '@/ui/theme/carromBoard';
import { PERIOD_FONT_SCALE, TAG_HEIGHT } from '@/ui/theme/columnBoard';
import { colour, layout, space } from '@/ui/theme/tokens';

/**
 * The carrom pad (S2-9 design §6; owner ruling 38: a screen per sport), drawn from the model of `useCarromMatch`. Its
 * frame is every pad's (`PadContent`); in the halves' place stand the bar (game, board, format) and two columns, each with
 * its side's name, the Break mark and one lime square, "Won board", which opens the coins sheet. Once the match is over the
 * card stands in the bar's place and scrolls with the squares, which keep their whole height (plan ruling P7).
 */
export function CarromPadScreen({ model }: { readonly model: CarromPadModel }) {
  const { view, sheet, actions, board, over } = model;
  const body = useMemo(
    () => <CarromBoardView board={board} over={over} onSquare={actions.tapHalf} />,
    [board, over, actions],
  );
  return (
    <View style={styles.screen}>
      {holdsScreen(view.card) ? <KeepScreenOn /> : null}
      <PadContent model={model} covered={sheet !== null} body={body} scrolls={over} brightTools />
      <PadSheet sheet={sheet} actions={actions} />
    </View>
  );
}

type BoardProps = {
  readonly board: CarromBoard;
  readonly over: boolean;
  readonly onSquare: (side: PadSide) => void;
};

/** The bar over the two columns; the board's own height picks its tier, but for a match over, which scrolls instead. */
const CarromBoardView = memo(function CarromBoardView({ board, over, onSquare }: BoardProps) {
  const words = usePadText();
  const [short, setShort] = useState(false);
  const measured = useCallback((event: LayoutChangeEvent) => {
    setShort(carromTier(event.nativeEvent.layout.height) === 'compact');
  }, []);
  const { bar, columns } = board;
  return (
    <View testID="carrom-board" onLayout={measured} style={over ? styles.boardWhole : styles.board}>
      {bar === null ? null : (
        <BoardBar title={words(bar.place)} line={words(bar.format)} testID="carrom-bar" />
      )}
      <View style={over ? styles.columnsWhole : styles.columns}>
        {columns.map((column) => (
          <SideColumn
            key={column.side}
            column={column}
            whole={over}
            compact={short && !over}
            onSquare={onSquare}
          />
        ))}
      </View>
    </View>
  );
});

type SideColumnProps = {
  readonly column: CarromColumn;
  /** Its whole height, in the scroll; else it gives way to the board's. */
  readonly whole: boolean;
  readonly compact: boolean;
  readonly onSquare: (side: PadSide) => void;
};

/** A side's column in the operator's words. Its one button is the square, whose tap says whose board it was. */
const SideColumn = memo(function SideColumn(props: SideColumnProps) {
  const { column, whole, compact, onSquare } = props;
  const { side } = column;
  const view = useColumnView(column);
  const press = useCallback(() => onSquare(side), [onSquare, side]);
  return (
    <View testID={`column-${side}`} style={whole ? styles.sideWhole : styles.side}>
      <TeamColumn view={view} onAction={press} compact={compact} reserveNote={false} />
    </View>
  );
});

function useColumnView(column: CarromColumn): TeamColumnView {
  const words = usePadText();
  return useMemo<TeamColumnView>(
    () => ({
      label: column.label,
      bar: column.bar,
      value: column.score,
      second: column.games,
      cards: null,
      said: [],
      tags: [],
      rows: <BreakRow breaks={column.breaks} />,
      actions: [
        {
          id: column.side,
          label: words(column.word),
          said: words(column.said),
          primary: true,
          enabled: column.enabled,
          note: null,
          mark: null,
        },
      ],
    }),
    [column, words],
  );
}

/** Whose break it is: a lime dot, a drawing, before its word. The row's height stands with no mark, so no square moves. */
const BreakRow = memo(function BreakRow({ breaks }: { readonly breaks: boolean }) {
  const { t } = useT();
  return (
    <View testID="carrom-break" style={styles.breakRow}>
      {breaks ? (
        <>
          <View
            aria-hidden
            importantForAccessibility="no-hide-descendants"
            style={styles.breakDot}
          />
          <Text
            variant="diagSection"
            maxFontSizeMultiplier={PERIOD_FONT_SCALE}
            numberOfLines={1}
            style={styles.breakWord}
          >
            {t('scoring.carrom.break')}
          </Text>
        </>
      ) : null}
    </View>
  );
});

type SheetProps<View extends CarromSheetView | null> = {
  readonly sheet: View;
  readonly actions: CarromPadActions;
};

/** The sheet over the pad. A step's choice goes back as `choose`; the hook knows which step is open and what its id means. */
const PadSheet = memo(function PadSheet({ sheet, actions }: SheetProps<CarromSheetView | null>) {
  if (sheet === null) return null;
  switch (sheet.kind) {
    case 'step':
      return <CarromStep sheet={sheet} actions={actions} />;
    case 'details':
      return <MatchDetailsView details={sheet.details} onClose={actions.dismiss} />;
    case 'history':
      // Carrom's sentences are long: a row wraps in full rather than lose the points at its end, as cricket's.
      return <MatchHistory groups={sheet.groups} onClose={actions.cancel} uncapped />;
    case 'ask':
      return (
        <AskSheet
          ask={sheet.ask}
          onSend={actions.sendTaps}
          onDiscard={actions.askDiscard}
          onLeave={actions.home}
        />
      );
    case 'discard':
      return (
        <DiscardAsk
          queued={sheet.ask.queued}
          onKeep={actions.dismiss}
          onDiscard={actions.confirmDiscard}
        />
      );
  }
});

/** A step: number keys for the coins and an adjustment's points, rows for everything else. */
const CarromStep = memo(function CarromStep({
  sheet: { sheet },
  actions,
}: SheetProps<Extract<CarromSheetView, { readonly kind: 'step' }>>) {
  const { t } = useT();
  const words = usePadText();
  if (sheet.kind === 'choices')
    return <StepSheetView sheet={sheet} onChoose={actions.choose} onCancel={actions.cancel} />;
  return (
    <NumberKeysSheet
      title={words(sheet.title)}
      line={words(sheet.line)}
      numbers={sheet.numbers}
      cancelLabel={t('scoring.sheet.cancel')}
      onChoose={actions.choose}
      onCancel={actions.cancel}
    />
  );
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.ground },
  board: { flex: 1, gap: space.sm },
  // In the scroll nothing shares out the room's height: the board and its columns are as tall as what they hold.
  boardWhole: { gap: space.sm },
  // The cards hug their content (owner ruling 152); a short board holds them to its height and their squares give way.
  columns: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  columnsWhole: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  side: { flex: 1, minWidth: 0, maxHeight: '100%' },
  sideWhole: { flex: 1, minWidth: 0 },
  breakRow: { height: TAG_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  breakDot: {
    width: layout.padBall,
    height: layout.padBall,
    borderRadius: layout.padBall / 2,
    backgroundColor: colour.lime,
  },
  breakWord: { flexShrink: 1, color: colour.lime },
});
