import { memo, useCallback } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useT } from '@/hooks/useLanguage';
import { Button } from '@/ui/components/Button';
import { GhostButton } from '@/ui/components/GhostButton';
import { SheetFrame } from '@/ui/components/SheetFrame';
import { sheetRow, sheetRowLabel, sheetRowStyles } from '@/ui/components/sheetRow';
import { Text } from '@/ui/components/Text';
import { clockFloorLines } from '@/ui/theme/clockFloorRoom';
import { space } from '@/ui/theme/tokens';

/** A stepper's move, in seconds: back a minute, back ten seconds, on ten, on a minute (the web's four, design §7.5). */
export type ClockStep = -60 | -10 | 10 | 60;

/** The pair of steppers that takes the match back in time. */
type EarlierSteps = 'back' | 'on';

/** The sheet's words, the sport's own: the title, Set, and each stepper's word. */
export type ClockCorrectWords = {
  readonly title: string;
  readonly set: string;
  readonly steps: Readonly<Record<ClockStep, string>>;
};

type ClockCorrectSheetProps = {
  /** The time the clock will be set to, as the match counts it ("34:12"), the caller's: the sheet holds none. */
  readonly time: string;
  /** Whether the time is at the last event's: the steppers that go earlier are then disabled and the floor line shows, in room it always has. */
  readonly atFloor: boolean;
  /** Which steppers go earlier in the period: back, the default, on a face counting up; on, on one counting down. */
  readonly earlier?: EarlierSteps;
  readonly floorLine: string;
  readonly words: ClockCorrectWords;
  readonly onStep: (step: ClockStep) => void;
  readonly onSet: () => void;
  readonly onCancel: () => void;
};

const BACK: readonly ClockStep[] = [-60, -10];
const ON: readonly ClockStep[] = [10, 60];

/**
 * Correct, a match clock's sheet (S2-5 design §7.5): the time it will be set to, four steppers (−1 min, −10 s, +10 s,
 * +1 min) and Set. A clock cannot be set before the last event (the web would refuse it), so at that floor the
 * steppers that go earlier are disabled and the sheet says so. Cancel, the dim and Back (the caller's) close it with nothing set. A
 * `SheetFrame` over the pad, modal to a screen reader, as every pad sheet. A kit part: no sport named.
 */
export const ClockCorrectSheet = memo(function ClockCorrectSheet(props: ClockCorrectSheetProps) {
  const { time, atFloor, earlier = 'back', floorLine, words, onStep, onSet, onCancel } = props;
  const { t } = useT();
  return (
    <SheetFrame testID="clock-correct-sheet" dimTestID="clock-correct-dim" onDim={onCancel}>
      <Text variant="title">{words.title}</Text>
      <Text variant="tally" style={styles.time}>
        {time}
      </Text>
      <Steppers steps={words.steps} off={atFloor ? earlier : null} onStep={onStep} />
      <FloorLine line={atFloor ? floorLine : null} />
      <Button label={words.set} onPress={onSet} />
      <GhostButton label={t('scoring.sheet.cancel')} onPress={onCancel} />
    </SheetFrame>
  );
});

/**
 * The floor line, in a room that is there without it too: the sheet stands on the bottom edge, so a line that came and
 * went would move the steppers under the thumb. What keeps the room is lines of nothing beside it, in the line's own
 * type, so they grow with the phone's font as it does.
 */
const FloorLine = memo(function FloorLine({ line }: { readonly line: string | null }) {
  const { fontScale } = useWindowDimensions();
  return (
    <View testID="clock-correct-floor" style={styles.floor}>
      <Text aria-hidden variant="status">
        {Array(clockFloorLines(fontScale)).fill(EMPTY_LINE).join('\n')}
      </Text>
      {line === null ? null : (
        <Text variant="status" style={styles.floorLine}>
          {line}
        </Text>
      )}
    </View>
  );
});

/** A line with a height and no width (a zero-width space): it takes nothing from the floor line beside it. */
const EMPTY_LINE = '\u200b';

type SteppersProps = {
  readonly steps: ClockCorrectWords['steps'];
  /** The pair that is off, or null. */
  readonly off: EarlierSteps | null;
  readonly onStep: (step: ClockStep) => void;
};

/** The four steppers in a row: the pair that goes earlier is off at the floor, the other always live. */
function Steppers({ steps, off, onStep }: SteppersProps) {
  return (
    <View style={styles.steps}>
      {BACK.map((step) => (
        <Stepper key={step} step={step} word={steps[step]} off={off === 'back'} onStep={onStep} />
      ))}
      {ON.map((step) => (
        <Stepper key={step} step={step} word={steps[step]} off={off === 'on'} onStep={onStep} />
      ))}
    </View>
  );
}

/** One stepper, a quarter of the row: lime-edged as every sheet control that takes a tap (owner ruling 85). */
const Stepper = memo(function Stepper({
  step,
  word,
  off,
  onStep,
}: {
  readonly step: ClockStep;
  readonly word: string;
  readonly off: boolean;
  readonly onStep: (step: ClockStep) => void;
}) {
  const press = useCallback(() => onStep(step), [onStep, step]);
  return (
    <Pressable
      accessibilityRole="button"
      disabled={off}
      onPress={press}
      style={STEPPER[off ? 'off' : 'standard']}
    >
      <Text variant="controlInk" numberOfLines={1} style={sheetRowLabel[off ? 'off' : 'standard']}>
        {word}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  time: { alignSelf: 'center' },
  floor: { flexDirection: 'row' },
  floorLine: { flex: 1, minWidth: 0 },
  steps: { flexDirection: 'row', gap: space.sm },
  stepper: { flex: 1, minWidth: 0, alignItems: 'center' },
});

/** A stepper is a sheet row (`sheetRow.ts`: lime border, greyed when off, the press fill), a quarter of the row wide. */
const STEPPER = sheetRowStyles([sheetRow.row, styles.stepper]);
