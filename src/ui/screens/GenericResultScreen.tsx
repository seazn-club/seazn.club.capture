import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { GenericBoard } from '@/domain/scoring/genericPad';
import { holdsScreen } from '@/domain/scoring/padView';
import type { GenericPadActions, GenericPadModel } from '@/hooks/useGenericMatch';
import { usePadText } from '@/hooks/usePadText';
import { BoardBar } from '@/ui/components/BoardBar';
import { type BoardChoice, ChoiceBoard } from '@/ui/components/ChoiceBoard';
import { KeepScreenOn } from '@/ui/components/KeepScreenOn';
import { PadContent } from '@/ui/components/PadContent';
import { GenericSheets } from '@/ui/screens/GenericSheets';
import { colour, space } from '@/ui/theme/tokens';

type WinLossBoard = Extract<GenericBoard, { readonly mode: 'winLoss' }>;

type GenericResultScreenProps = {
  readonly model: GenericPadModel;
  /** The model's own board, known to be the one only won or lost. */
  readonly board: WinLossBoard;
};

/**
 * The pad of a generic match only won or lost (S2-10 design §6.5; owner ruling 38: a screen per sport), drawn from the
 * model of `useGenericMatch`. Its frame is every pad's (`PadContent`); in the halves' place stand the bar, "Who won?", and
 * the choices filling the board. A choice opens its confirm; nothing here adds a point, and there is no tool. Once the
 * match is over the card stands in the bar's place and scrolls with the choices, which are then as tall as their words.
 */
export function GenericResultScreen({ model, board }: GenericResultScreenProps) {
  const { view, sheet, actions, over } = model;
  const { pick } = actions;
  const body = useMemo(
    () => <WinLossBoardView board={board} over={over} onPick={pick} />,
    [board, over, pick],
  );
  return (
    <View style={styles.screen}>
      {holdsScreen(view.card) ? <KeepScreenOn /> : null}
      <PadContent model={model} covered={sheet !== null} body={body} scrolls={over} />
      <GenericSheets sheet={sheet} actions={actions} />
    </View>
  );
}

type BoardProps = {
  readonly board: WinLossBoard;
  readonly over: boolean;
  readonly onPick: GenericPadActions['pick'];
};

const WinLossBoardView = memo(function WinLossBoardView({ board, over, onPick }: BoardProps) {
  const words = usePadText();
  const { bar, choices } = board;
  const worded = useMemo<readonly BoardChoice[]>(
    () =>
      choices.map(({ id, word, enabled, note }) => ({
        id,
        label: words(word),
        tone: id === 'draw' ? 'outline' : 'plate',
        enabled,
        note: note === null ? null : words(note),
      })),
    [choices, words],
  );
  const choose = useCallback(
    (id: string) => {
      const chosen = choices.find((choice) => choice.id === id);
      if (chosen !== undefined) onPick(chosen.id);
    },
    [choices, onPick],
  );
  return (
    <View testID="generic-board" style={over ? styles.whole : styles.board}>
      {bar === null ? null : (
        <BoardBar title={words(bar.title)} line={words(bar.line)} testID="generic-bar" />
      )}
      <ChoiceBoard choices={worded} onChoose={choose} />
    </View>
  );
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.ground },
  board: { flex: 1, gap: space.sm },
  // In the scroll there is no height to share out: each choice is as tall as its words, a touch target at least.
  whole: { gap: space.sm },
});
