import { memo, useCallback } from 'react';
import {
  type PressableStateCallbackType,
  Pressable,
  type StyleProp,
  StyleSheet,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native';
import { NameText } from '@/ui/components/NameText';
import { Text } from '@/ui/components/Text';
import { colour, layout, plateInk, pressedOpacity, radius, space } from '@/ui/theme/tokens';

/** One choice, in the operator's words already: its id goes back to the caller. */
export type BoardChoice = {
  readonly id: string;
  readonly label: string;
  /** `plate` is a side's lime plate; `outline` the choice that is neither side's (a draw), 0.6 of a plate's height. */
  readonly tone: 'plate' | 'outline';
  readonly enabled: boolean;
  /** Why a choice is off, under its label (two lines at most) and in its spoken name; nothing while it is on. */
  readonly note: string | null;
};

/** Why a choice is off is a sentence: whole in two lines of a plate at 320 dp, in four languages (genericFit.test.ts). */
const NOTE_LINES = 2;

type ChoiceBoardProps = {
  readonly choices: readonly BoardChoice[];
  readonly onChoose: (id: string) => void;
};

/**
 * A board that is one question: two or three choices filling it, top to bottom, in the place of the columns (S2-10 plan
 * P10). A choice that does not apply is left out by the caller, never drawn off; one that is off says why. It asks nothing
 * twice: the caller's own confirm stands between a tap and a record.
 */
export const ChoiceBoard = memo(function ChoiceBoard({ choices, onChoose }: ChoiceBoardProps) {
  return (
    <View testID="choice-board" style={styles.board}>
      {choices.map((choice) => (
        <ChoiceButton key={choice.id} choice={choice} onChoose={onChoose} />
      ))}
    </View>
  );
});

type ChoiceButtonProps = {
  readonly choice: BoardChoice;
  readonly onChoose: (id: string) => void;
};

const ChoiceButton = memo(function ChoiceButton({ choice, onChoose }: ChoiceButtonProps) {
  const { id, label, tone, enabled } = choice;
  const press = useCallback(() => onChoose(id), [onChoose, id]);
  const note = enabled ? null : choice.note;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={note === null ? label : `${label}, ${note}`}
      disabled={!enabled}
      onPress={press}
      style={enabled ? CELL[tone] : OFF[tone]}
    >
      <NameText
        variant="matchName"
        lines={layout.padNameLines}
        floor={layout.teamNameFloor}
        style={enabled ? LABEL[tone] : styles.labelOff}
      >
        {label}
      </NameText>
      {note === null ? null : (
        <Text variant="control" numberOfLines={NOTE_LINES} style={styles.note}>
          {note}
        </Text>
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  board: { flex: 1, gap: space.sm },
  // Every tone has the same border and no vertical padding, so the shares below are the heights' own ratio (Yoga adds a
  // cell's padding and border to its share).
  cell: {
    minHeight: layout.touch,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    borderRadius: radius.card,
    borderWidth: layout.iconBorder,
  },
  plate: { flex: 1, borderColor: colour.lime, backgroundColor: colour.lime },
  plateOff: { flex: 1, borderColor: colour.surface2, backgroundColor: colour.surface2 },
  outline: { flex: 0.6, borderColor: colour.ink3, backgroundColor: colour.surface },
  outlineOff: { flex: 0.6, borderColor: colour.rule, backgroundColor: colour.surface },
  pressedPlate: { opacity: pressedOpacity.plate },
  pressedOutline: { backgroundColor: colour.pressFill },
  labelPlate: { textAlign: 'center', color: plateInk },
  labelOutline: { textAlign: 'center', color: colour.ink },
  labelOff: { textAlign: 'center', color: colour.ink3 },
  note: { textAlign: 'center' },
});

/** Module-level so render allocates no function. Pressed: the plate dims, the outline fills, as every other button. */
function pressable(rest: StyleProp<ViewStyle>, pressedStyle: StyleProp<ViewStyle>) {
  const down = [rest, pressedStyle];
  return ({ pressed }: PressableStateCallbackType) => (pressed ? down : rest);
}

type Tone = BoardChoice['tone'];
const CELL: Readonly<Record<Tone, ReturnType<typeof pressable>>> = {
  plate: pressable([styles.cell, styles.plate], styles.pressedPlate),
  outline: pressable([styles.cell, styles.outline], styles.pressedOutline),
};
const OFF: Readonly<Record<Tone, StyleProp<ViewStyle>>> = {
  plate: [styles.cell, styles.plateOff],
  outline: [styles.cell, styles.outlineOff],
};
const LABEL: Readonly<Record<Tone, StyleProp<TextStyle>>> = {
  plate: styles.labelPlate,
  outline: styles.labelOutline,
};
