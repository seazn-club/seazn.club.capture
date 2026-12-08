import { memo } from 'react';
import { type StyleProp, StyleSheet, type TextStyle } from 'react-native';
import { useT } from '@/hooks/useLanguage';
import { Text } from '@/ui/components/Text';
import { colour } from '@/ui/theme/tokens';

/**
 * "UNDO (3s)" on a pad's Undo while it waits (owner, 2026-12-08): the word in caps as the button's, the seconds' "s"
 * small, the digit tabular so it holds still. Hidden from a screen reader, which hears the button's own name, "Undo",
 * and is not told each second.
 */
export const UndoCountdown = memo(function UndoCountdown({
  seconds,
  style,
}: {
  readonly seconds: number;
  readonly style?: StyleProp<TextStyle>;
}) {
  const { t } = useT();
  const shown = t('scoring.pad.undoIn', { seconds })
    .toUpperCase()
    .replace(`${seconds}S)`, `${seconds}s)`);
  return (
    <Text
      testID="undo-countdown"
      aria-hidden
      variant="actionSecondary"
      numberOfLines={2}
      style={[styles.countdown, style]}
    >
      {shown}
    </Text>
  );
});

const styles = StyleSheet.create({
  countdown: {
    textTransform: 'none',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
    color: colour.ink3,
  },
});
