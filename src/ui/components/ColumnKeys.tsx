import { memo, useCallback } from 'react';
import {
  type PressableStateCallbackType,
  Pressable,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import type { TeamKey } from '@/ui/components/TeamColumn';
import { Text } from '@/ui/components/Text';
import { KEYS_HEIGHT, PERIOD_FONT_SCALE } from '@/ui/theme/columnBoard';
import { colour, layout, radius, space } from '@/ui/theme/tokens';

type ColumnKeysProps = {
  readonly keys: readonly TeamKey[];
  readonly onAction: (id: string) => void;
};

/**
 * One row of keys under a column's square, each worth more than the square's one tap (S2-10 plan P8): equal shares of the
 * column, a touch target tall. Outlined, never lime: the square stays the one plate, so the eye goes to the usual tap.
 */
export const ColumnKeys = memo(function ColumnKeys({ keys, onAction }: ColumnKeysProps) {
  return (
    <View testID="column-keys" style={styles.row}>
      {keys.map((one) => (
        <ColumnKey key={one.id} view={one} onAction={onAction} />
      ))}
    </View>
  );
});

type ColumnKeyProps = {
  readonly view: TeamKey;
  readonly onAction: (id: string) => void;
};

/** A key's room is fixed and under 48 dp wide on a small phone, so its word does not grow with the phone's font scale. */
const ColumnKey = memo(function ColumnKey({ view, onAction }: ColumnKeyProps) {
  const { id, label, said, enabled } = view;
  const press = useCallback(() => onAction(id), [onAction, id]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={said}
      disabled={!enabled}
      onPress={press}
      style={enabled ? keyStyle : keyOff}
    >
      <Text
        variant="goalWord"
        maxFontSizeMultiplier={PERIOD_FONT_SCALE}
        numberOfLines={1}
        style={enabled ? styles.word : styles.wordOff}
      >
        {label}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.xs },
  key: {
    flex: 1,
    minWidth: 0,
    height: KEYS_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.card,
    borderWidth: layout.iconBorder,
    borderColor: colour.ink3,
  },
  off: { borderColor: colour.rule },
  pressed: { backgroundColor: colour.pressFill },
  word: { color: colour.ink },
  wordOff: { color: colour.ink3 },
});

/** Module-level so render allocates no function. */
const pressedKey: StyleProp<ViewStyle> = [styles.key, styles.pressed];
const keyStyle = ({ pressed }: PressableStateCallbackType) => (pressed ? pressedKey : styles.key);
const keyOff: StyleProp<ViewStyle> = [styles.key, styles.off];
