import { memo } from 'react';
import { View } from 'react-native';
import { SheetFloor } from '@/ui/components/SheetFloor';
import { useT } from '@/hooks/useLanguage';
import { Button } from '@/ui/components/Button';
import { GhostButton } from '@/ui/components/GhostButton';
import { padSheet } from '@/ui/components/padSheet';
import { SheetLeave } from '@/ui/components/SheetLeave';
import { Text } from '@/ui/components/Text';

type EndingPromptProps = {
  /** The disqualified person, as typed. */
  readonly person: string;
  readonly onRecord: () => void;
  readonly onVoid: () => void;
  /** The pad's way home: the ending still waits, and the prompt is up on the return. */
  readonly onLeave: () => void;
};

/**
 * After a disqualification is recorded (owner rulings, 2026-10-31): record the ending, which ends the match, or void
 * the sanction, if it was a mistake. Nothing on the pad closes it: the dim takes no tap. Back, and the button under the two
 * (`SheetLeave`), still leave the pad for Home (owner ruling 10), and the prompt is up again on the return while the
 * ending waits (the caller's). A plain
 * View, as every pad sheet (`padSheet.ts`).
 */
export const EndingPrompt = memo(function EndingPrompt({
  person,
  onRecord,
  onVoid,
  onLeave,
}: EndingPromptProps) {
  const { t } = useT();
  return (
    <View style={padSheet.overlay}>
      <View testID="ending-dim" aria-hidden style={padSheet.dim} />
      <View testID="ending-prompt" accessibilityViewIsModal aria-modal style={padSheet.sheet}>
        <SheetFloor />
        <Text variant="title">{t('scoring.ending.title', { person })}</Text>
        <Text variant="body">{t('scoring.ending.body')}</Text>
        <Button label={t('scoring.ending.record')} onPress={onRecord} />
        <GhostButton label={t('scoring.ending.void')} onPress={onVoid} />
        <SheetLeave onLeave={onLeave} />
      </View>
    </View>
  );
});
