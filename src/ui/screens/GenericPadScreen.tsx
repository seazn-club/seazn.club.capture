import { memo, useCallback, useMemo, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native';
import {
  END_TOOL,
  type GenericBoard,
  type GenericColumn,
  type GenericKey,
} from '@/domain/scoring/genericPad';
import { holdsScreen } from '@/domain/scoring/padView';
import type { GenericPadActions, GenericPadModel } from '@/hooks/useGenericMatch';
import { usePadText } from '@/hooks/usePadText';
import { BoardBar } from '@/ui/components/BoardBar';
import { KeepScreenOn } from '@/ui/components/KeepScreenOn';
import { PadContent } from '@/ui/components/PadContent';
import { TeamColumn, type TeamColumnView } from '@/ui/components/TeamColumn';
import { GenericSheets } from '@/ui/screens/GenericSheets';
import { genericTier } from '@/ui/theme/genericBoard';
import { colour, space } from '@/ui/theme/tokens';

type ScoreBoard = Extract<GenericBoard, { readonly mode: 'score' }>;

type GenericPadScreenProps = {
  readonly model: GenericPadModel;
  /** The model's own board, known to be the scored one. */
  readonly board: ScoreBoard;
};

/**
 * The pad of a scored generic match (S2-10 design §6.2; owner ruling 38: a screen per sport), drawn from the model of
 * `useGenericMatch`. Its frame is every pad's (`PadContent`); in the halves' place stand the bar and two columns, each a
 * side's name, the lime square that adds 1, and the keys that add 2, 3 and 5. End match is a 3 s hold. Once the match is
 * over the card stands in the bar's place and scrolls with the columns, which keep their whole height.
 */
export function GenericPadScreen({ model, board }: GenericPadScreenProps) {
  const { view, sheet, actions, over } = model;
  const { key } = actions;
  const body = useMemo(
    () => <ScoreBoardView board={board} over={over} onKey={key} />,
    [board, over, key],
  );
  return (
    <View style={styles.screen}>
      {holdsScreen(view.card) ? <KeepScreenOn /> : null}
      <PadContent
        model={model}
        covered={sheet !== null}
        body={body}
        scrolls={over}
        brightTools
        holdTool={END_TOOL}
        holdName="scoring.generic.hold.name"
      />
      <GenericSheets sheet={sheet} actions={actions} />
    </View>
  );
}

type BoardProps = {
  readonly board: ScoreBoard;
  readonly over: boolean;
  readonly onKey: GenericPadActions['key'];
};

/** The bar over the two columns; the board's own height picks its tier, but for a match over, which scrolls instead. */
const ScoreBoardView = memo(function ScoreBoardView({ board, over, onKey }: BoardProps) {
  const words = usePadText();
  const [short, setShort] = useState(false);
  const measured = useCallback((event: LayoutChangeEvent) => {
    setShort(genericTier(event.nativeEvent.layout.height) === 'compact');
  }, []);
  const { bar, columns } = board;
  return (
    <View testID="generic-board" onLayout={measured} style={over ? styles.whole : styles.board}>
      {bar === null ? null : (
        <BoardBar title={words(bar.title)} line={words(bar.line)} testID="generic-bar" />
      )}
      <View style={over ? styles.columnsWhole : styles.columns}>
        {columns.map((column) => (
          <SideColumn
            key={column.side}
            column={column}
            whole={over}
            compact={short && !over}
            onKey={onKey}
          />
        ))}
      </View>
    </View>
  );
});

type SideColumnProps = {
  readonly column: GenericColumn;
  /** Its whole height, in the scroll; else it gives way to the board's. */
  readonly whole: boolean;
  readonly compact: boolean;
  readonly onKey: GenericPadActions['key'];
};

/** A side's column in the operator's words. Every button of it, the square too, is known by the points it adds. */
const SideColumn = memo(function SideColumn(props: SideColumnProps) {
  const { column, whole, compact, onKey } = props;
  const { side } = column;
  const view = useColumnView(column);
  const press = useCallback((points: string) => onKey(side, Number(points)), [onKey, side]);
  return (
    <View testID={`column-${side}`} style={whole ? styles.sideWhole : styles.side}>
      <TeamColumn view={view} onAction={press} compact={compact} />
    </View>
  );
});

function useColumnView(column: GenericColumn): TeamColumnView {
  const words = usePadText();
  return useMemo<TeamColumnView>(() => {
    const { label, bar, score, square, keys, enabled } = column;
    const worded = ({ points, word, said }: GenericKey) => ({
      id: String(points),
      label: words(word),
      said: words(said),
      enabled,
    });
    return {
      label,
      bar,
      value: score,
      cards: null,
      said: [],
      tags: [],
      keys: keys.map(worded),
      actions: [{ ...worded(square), primary: true, note: null, mark: null }],
    };
  }, [column, words]);
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.ground },
  board: { flex: 1, gap: space.sm },
  // In the scroll nothing shares out the room's height: the board and its columns are as tall as what they hold.
  whole: { gap: space.sm },
  // The cards hug their content (owner ruling 152); a short board holds them to its height and their squares give way.
  columns: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  columnsWhole: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  side: { flex: 1, minWidth: 0, maxHeight: '100%' },
  sideWhole: { flex: 1, minWidth: 0 },
});
