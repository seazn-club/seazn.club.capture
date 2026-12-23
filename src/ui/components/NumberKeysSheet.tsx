import { memo, useCallback, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { GhostButton } from '@/ui/components/GhostButton';
import { SheetFrame } from '@/ui/components/SheetFrame';
import { sheetRow, sheetRowLabel, sheetRowStyles } from '@/ui/components/sheetRow';
import { Text } from '@/ui/components/Text';
import { layout, space } from '@/ui/theme/tokens';

type NumberKeysSheetProps = {
  readonly title: string;
  /** The question the number answers, under the title. */
  readonly line: string;
  /** The keys, in the order they are drawn. */
  readonly numbers: readonly number[];
  readonly cancelLabel: string;
  /** The number as text, "4": the one tap both picks it and answers, as a step sheet's row. */
  readonly onChoose: (id: string) => void;
  readonly onCancel: () => void;
};

/** Five to a row: at 320 dp a key is 51.2 wide, over a touch target; a sixth would take it under. */
const PER_ROW = 5;

/**
 * A bottom sheet that asks for a number: a grid of keys, one tap. Cancel, the dim and Back (the caller's
 * `useBackCloses`) close it with nothing chosen. The grid scrolls past `layout.sheetListMax`, as a step sheet's rows, so a
 * long run of numbers never pushes the title or Cancel off the screen. It debounces nothing: the caller's sheet closes on
 * the first tap. A kit part: no sport named.
 */
export const NumberKeysSheet = memo(function NumberKeysSheet({
  title,
  line,
  numbers,
  cancelLabel,
  onChoose,
  onCancel,
}: NumberKeysSheetProps) {
  const rows = useMemo(() => rowsOf(numbers), [numbers]);
  return (
    <SheetFrame testID="number-keys-sheet" dimTestID="number-keys-dim" onDim={onCancel}>
      <Text variant="title">{title}</Text>
      <Text variant="body">{line}</Text>
      {/* A question is its title: a new one is a new grid, which opens at its top (as StepSheet's list). */}
      <ScrollView
        key={title}
        testID="number-keys"
        style={styles.grid}
        contentContainerStyle={styles.rows}
      >
        {rows.map((row, at) => (
          <KeyRow key={at} row={row} onChoose={onChoose} />
        ))}
      </ScrollView>
      <GhostButton label={cancelLabel} onPress={onCancel} />
    </SheetFrame>
  );
});

/** The numbers five to a row, the last filled out with empty places so its keys keep a key's width. */
function rowsOf(numbers: readonly number[]): readonly (readonly (number | null)[])[] {
  return Array.from({ length: Math.ceil(numbers.length / PER_ROW) }, (_, row) =>
    Array.from({ length: PER_ROW }, (__, at) => numbers[row * PER_ROW + at] ?? null),
  );
}

type KeyRowProps = {
  readonly row: readonly (number | null)[];
  readonly onChoose: (id: string) => void;
};

const KeyRow = memo(function KeyRow({ row, onChoose }: KeyRowProps) {
  return (
    <View style={styles.row}>
      {row.map((number, at) =>
        number === null ? (
          <View key={at} style={styles.place} />
        ) : (
          <NumberKey key={at} number={number} onChoose={onChoose} />
        ),
      )}
    </View>
  );
});

type NumberKeyProps = { readonly number: number; readonly onChoose: (id: string) => void };

/** One key, named by its number: lime-edged as every sheet control that takes a tap (owner ruling 85). */
const NumberKey = memo(function NumberKey({ number, onChoose }: NumberKeyProps) {
  const choose = useCallback(() => onChoose(String(number)), [onChoose, number]);
  return (
    <Pressable accessibilityRole="button" onPress={choose} style={KEY}>
      <Text variant="tallyCompact" numberOfLines={1} style={sheetRowLabel.standard}>
        {number}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  grid: { flexGrow: 0, maxHeight: layout.sheetListMax },
  rows: { gap: space.sm },
  row: { flexDirection: 'row', gap: space.sm },
  // An equal share of the row, a touch target at least.
  place: { flex: 1, minWidth: layout.touch },
  // The sheet row's side padding is for a sentence; two digits need the width.
  key: { minHeight: layout.padNumberKey, alignItems: 'center', paddingHorizontal: space.xs },
});

/** A key is a sheet row (`sheetRow.ts`: lime border, the press fill), a fifth of the row wide. */
const KEY = sheetRowStyles([sheetRow.row, styles.place, styles.key]).standard;
