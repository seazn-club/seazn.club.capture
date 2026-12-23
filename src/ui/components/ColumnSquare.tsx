import { memo, type ReactElement, useCallback, useMemo, useState } from 'react';
import {
  type LayoutChangeEvent,
  type PressableStateCallbackType,
  Pressable,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import type { TeamAction } from '@/ui/components/TeamColumn';
import { Text } from '@/ui/components/Text';
import { cardSwatchSize, smallLabelFit } from '@/ui/theme/columnBoard';
import { colour, layout, radius } from '@/ui/theme/tokens';

export type ColumnButtonProps = {
  readonly action: TeamAction;
  readonly onAction: (id: string) => void;
};

/** What a screen reader hears: the sport's words if it gave them, else the label, then the note under it. */
export const nameOf = (action: TeamAction): string => {
  const base = action.said ?? action.label;
  return action.note === null ? base : `${base}, ${action.note}`;
};

/**
 * Yellow, Red or Sub: one of three equal squares outlined on the column's surface. Yellow and Red are the card colour
 * alone, a portrait card as large as the square holds (`cardSwatchSize`, owner ruling 163): no word, the screen-reader name
 * says it. Sub is its two arrows over its word, whose size is computed from the square (`smallLabelFit`). A disabled one is
 * dimmed whole. Card and Corner (S2-8 design §6) are a drawing over its word too, but a cell: half the column is wider than
 * a touch target, and a square that tall would take the board past the height football's row of three leaves it.
 */
export const ColumnSquare = memo(function ColumnSquare({ action, onAction }: ColumnButtonProps) {
  const press = useCallback(() => onAction(action.id), [onAction, action.id]);
  const off = !action.enabled;
  // Sized from the square as laid out, not left to the runtime's shrink, which did not run on the NE2211 (build 1060:
  // "YELLO"); 0 until the first layout.
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const measured = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setRoom({ width: Math.round(width * 10) / 10, height: Math.round(height * 10) / 10 });
  }, []);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={nameOf(action)}
      disabled={off}
      onPress={press}
      onLayout={measured}
      style={cellStyle(action.mark, off)}
    >
      {hasWord(action.mark) ? (
        <WordMark mark={action.mark} label={action.label} side={room.width} />
      ) : (
        <CardSwatch mark={action.mark} room={room} />
      )}
    </Pressable>
  );
});

/** Yellow's or Red's card, in the pad's card colours (AGENTS section 5), sized from its square. */
const CardSwatch = memo(function CardSwatch({
  mark,
  room,
}: {
  readonly mark: TeamAction['mark'];
  readonly room: { readonly width: number; readonly height: number };
}) {
  const style = useMemo(
    () => [
      mark === 'dismissal' ? styles.dismissal : styles.caution,
      styles.swatch,
      cardSwatchSize(room),
    ],
    [mark, room],
  );
  return <View testID="card-swatch" style={style} />;
});

type WordedMark = 'sub' | 'card' | 'corner' | 'word';
const hasWord = (mark: TeamAction['mark']): mark is WordedMark =>
  mark === 'sub' || mark === 'card' || mark === 'corner' || mark === 'word';

/** A mark's drawing over its word, or the word alone, sized from the square. */
const WordMark = memo(function WordMark({
  mark,
  label,
  side,
}: {
  readonly mark: WordedMark;
  readonly label: string;
  readonly side: number;
}) {
  const fit = smallLabelFit(side, label);
  const word = useMemo(
    () => [styles.smallLabel, { fontSize: fit.fontSize, paddingHorizontal: fit.inset }],
    [fit.fontSize, fit.inset],
  );
  return (
    <>
      {GLYPH[mark]}
      <Text variant="diagSection" numberOfLines={1} style={word}>
        {label}
      </Text>
    </>
  );
});

/** Sub's glyph: an arrow right over an arrow left, each a bar and a head made from a box with no width. */
const SubGlyph = memo(function SubGlyph() {
  return (
    <View testID="sub-glyph" style={styles.subGlyph}>
      <View style={styles.subArrow}>
        <View style={styles.subBar} />
        <View style={styles.subHeadRight} />
      </View>
      <View style={styles.subArrow}>
        <View style={styles.subHeadLeft} />
        <View style={styles.subBar} />
      </View>
    </View>
  );
});

/** Any card: one of each of the pad's three colours (AGENTS section 5), since the class is asked next. */
const CardsGlyph = memo(function CardsGlyph() {
  return (
    <View testID="cards-glyph" style={styles.cardsGlyph}>
      <View style={advisoryCard} />
      <View style={cautionCard} />
      <View style={dismissalCard} />
    </View>
  );
});

/** The corner's flag: a pole, and a pennant made as Sub's arrow head is. */
const CornerGlyph = memo(function CornerGlyph() {
  return (
    <View testID="corner-glyph" style={styles.flag}>
      <View style={styles.flagPole} />
      <View style={styles.subHeadRight} />
    </View>
  );
});

const styles = StyleSheet.create({
  // Equal shares of the row, each a touch target tall at least.
  cell: {
    flex: 1,
    minWidth: 0,
    minHeight: layout.touch,
    alignItems: 'center',
    justifyContent: 'center',
    gap: layout.padSubGap,
    borderRadius: radius.card,
    // Outlined as the mockup's `.pb.outl`, on the column's own surface (owner ruling 152).
    borderWidth: layout.iconBorder,
    borderColor: colour.ink3,
  },
  // Three equal squares: a third of the column each, as tall as they are wide, but never under a touch target, so a column
  // under about 160 dp keeps 48 dp and they are near-square (controller ruling 145).
  square: { aspectRatio: 1 },
  // A disabled square is the whole square dimmed (the mockup's `.pb.dim`), by the token.
  smallDim: { opacity: layout.disabledMark },
  swatch: { borderRadius: layout.padCardRadius },
  smallLabel: {
    alignSelf: 'stretch',
    textAlign: 'center',
    letterSpacing: layout.padSquareLabelSpacing,
    color: colour.ink,
  },
  subGlyph: { gap: layout.padSubGap },
  subArrow: { flexDirection: 'row', alignItems: 'center' },
  subBar: { width: layout.padSubBar, height: layout.padSubThickness, backgroundColor: colour.ink },
  // An arrow's head: a box with no width whose one side's border is the point and whose top and bottom are clear.
  subHeadRight: {
    width: 0,
    height: 0,
    borderTopWidth: layout.padSubHalf,
    borderBottomWidth: layout.padSubHalf,
    borderLeftWidth: layout.padSubHead,
    borderTopColor: colour.clear,
    borderBottomColor: colour.clear,
    borderLeftColor: colour.ink,
  },
  subHeadLeft: {
    width: 0,
    height: 0,
    borderTopWidth: layout.padSubHalf,
    borderBottomWidth: layout.padSubHalf,
    borderRightWidth: layout.padSubHead,
    borderTopColor: colour.clear,
    borderBottomColor: colour.clear,
    borderRightColor: colour.ink,
  },
  cardsGlyph: { flexDirection: 'row', gap: layout.padSubGap },
  card: {
    width: layout.padCardWidth,
    height: layout.padCardHeight,
    borderRadius: layout.padCardRadius,
  },
  advisory: { backgroundColor: colour.cardAdvisory },
  caution: { backgroundColor: colour.cardCaution },
  dismissal: { backgroundColor: colour.cardDismissal },
  flag: { flexDirection: 'row', alignItems: 'flex-start', height: layout.padFlagHeight },
  flagPole: {
    width: layout.padFlagPole,
    height: layout.padFlagHeight,
    backgroundColor: colour.ink,
  },
  pressed: { backgroundColor: colour.pressFill },
});

const advisoryCard = [styles.card, styles.advisory];
const cautionCard = [styles.card, styles.caution];
const dismissalCard = [styles.card, styles.dismissal];
const GLYPH: Readonly<Record<WordedMark, ReactElement | null>> = {
  sub: <SubGlyph />,
  card: <CardsGlyph />,
  corner: <CornerGlyph />,
  word: null,
};

/** Module-level so render allocates no function. */
const pressable =
  (...rest: ViewStyle[]) =>
  ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> =>
    pressed ? [rest, styles.pressed] : rest;

/** Yellow, Red and Sub are squares; Card and Corner, two to a row or one, are as tall as a touch target alone. */
const WIDE: ReadonlySet<TeamAction['mark']> = new Set(['card', 'corner', 'word']);
const CELL = {
  square: {
    on: pressable(styles.cell, styles.square),
    off: [styles.cell, styles.square, styles.smallDim],
  },
  wide: { on: pressable(styles.cell), off: [styles.cell, styles.smallDim] },
} as const;
const cellStyle = (mark: TeamAction['mark'], off: boolean) =>
  CELL[WIDE.has(mark) ? 'wide' : 'square'][off ? 'off' : 'on'];
