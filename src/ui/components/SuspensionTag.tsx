import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { PeriodClassMark } from '@/domain/scoring/periodTypes';
import { Text } from '@/ui/components/Text';
import { colour, layout, space } from '@/ui/theme/tokens';

type SuspensionTagProps = {
  /** Its card's colour, or `word` for a class with none, which draws `word` in the card's place. */
  readonly mark: PeriodClassMark;
  readonly word: string;
  /** Whose it is: the shirt number, a name where there is none, or empty. */
  readonly label: string;
  /** The time left ("1:55"), or null where there is none to show. */
  readonly left: string | null;
  /** The whole mark as a screen reader hears it, the card's colour in words: the colour is never the only sign. */
  readonly said: string;
};

/**
 * A running suspension on its team's column (S2-8 design §6.2): the card, whose it is and the time left, on one line of
 * the marks' height. A name, or an organiser's class drawn by its key, is cut where it is too long for the line; a shirt
 * number and the time never are. A drawing, not a button. A kit part with no sport named: the caller judges what is over
 * and ticks.
 */
export const SuspensionTag = memo(function SuspensionTag({
  mark,
  word,
  label,
  left,
  said,
}: SuspensionTagProps) {
  return (
    <View testID="suspension-tag" accessible accessibilityLabel={said} style={styles.tag}>
      {mark === 'word' ? (
        <Text aria-hidden variant="periodScore" numberOfLines={1} style={styles.word}>
          {word}
        </Text>
      ) : (
        <View testID="suspension-card" style={CARD[mark]} />
      )}
      {label === '' ? null : (
        <Text
          aria-hidden
          variant="periodScore"
          numberOfLines={1}
          style={SHIRT.test(label) ? styles.shirt : styles.label}
        >
          {label}
        </Text>
      )}
      {left === null ? null : (
        <Text aria-hidden variant="periodScore" numberOfLines={1} style={styles.left}>
          {left}
        </Text>
      )}
    </View>
  );
});

/** A shirt number as the marks write it ("#10"): short, and all that says whose the mark is. */
const SHIRT = /^#\d+$/;

const styles = StyleSheet.create({
  tag: { flexShrink: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  // The pad's card icon (AGENTS §5), its hairline reading against the night surface.
  card: {
    flexShrink: 0,
    width: layout.padCardWidth,
    height: layout.padCardHeight,
    borderRadius: layout.padCardRadius,
    borderWidth: layout.iconBorder,
    borderColor: colour.ink3,
  },
  advisory: { backgroundColor: colour.cardAdvisory },
  caution: { backgroundColor: colour.cardCaution },
  dismissal: { backgroundColor: colour.cardDismissal },
  word: { flexShrink: 1, minWidth: 0, color: colour.ink2 },
  label: { flexShrink: 1, minWidth: 0, color: colour.ink2 },
  shirt: { flexShrink: 0, color: colour.ink2 },
  left: { flexShrink: 0, color: colour.ink },
});

const CARD = {
  advisory: [styles.card, styles.advisory],
  caution: [styles.card, styles.caution],
  dismissal: [styles.card, styles.dismissal],
} as const;
