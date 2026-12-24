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
import type { PadText, PadTool, PadToolKind } from '@/domain/scoring/padView';
import { useHold } from '@/hooks/useHold';
import { useT } from '@/hooks/useLanguage';
import { usePadText } from '@/hooks/usePadText';
import type { MessageKey } from '@/i18n/messages';
import { HoldFill } from '@/ui/components/HoldFill';
import { Text } from '@/ui/components/Text';
import { NOTE_HEIGHT, PERIOD_FONT_SCALE } from '@/ui/theme/columnBoard';
import { colour, layout, plateInk, pressedOpacity, radius, space } from '@/ui/theme/tokens';

type ToolRowProps = {
  readonly tools: readonly PadTool<MessageKey>[];
  readonly onTool: (id: string) => void;
  /** The pad's own row is `tool-row`; another row of the same buttons (the update banner's) names itself. */
  readonly testID?: string;
  /**
   * Standard tools' words in full cream (`ink`), as the football mockup draws them (owner ruling 152), not the shared
   * `ink2` of `actionSecondary`. Default no: other sports keep `ink2`.
   */
  readonly brightInk?: boolean;
  /**
   * The id of one tool that is held, not tapped: a 3 s hold under the progress fill, as Go live and Stop (football's
   * End of period, owner ruling 160). Default none: other sports' tools are taps.
   */
  readonly holdTool?: string;
  /** What a screen reader hears for the held tool ("Hold for {label}"), in the sport's own words; default football's. */
  readonly holdName?: MessageKey;
  /**
   * How many cells the row is divided into, when a sport keeps them fixed (volleyball): the slots a tool is not offered in
   * are empty, after the tools, so the others keep their place and width. Default none: the tools share the row.
   */
  readonly slots?: number;
};

/**
 * The pad's tools, in one row under the last-tap line, sharing its width equally. A tool's weight is its kind: the
 * lime plate (primary), an outline (standard), or the caution outline (destructive: never red, AGENTS §5). A per-side
 * tool says its side on a second line, as typed; a screen reader hears both. The row draws the tools the pad offers
 * now: one the pad stops offering is not in the list and its cell goes (badminton's Set score, after a game's first
 * rally), while one offered but not usable now (`enabled` false) keeps its place, disabled. A tool with a `note` puts one
 * line under the row, at its own height; with none the row is all there is.
 */
export const ToolRow = memo(function ToolRow({
  tools,
  onTool,
  testID = 'tool-row',
  brightInk = false,
  holdTool,
  holdName = 'scoring.football.hold.name',
  slots,
}: ToolRowProps) {
  const empty = tools.length === 0 || slots === undefined ? 0 : Math.max(0, slots - tools.length);
  const note = tools.find((tool) => tool.note !== undefined)?.note;
  const row = (
    <View testID={testID} style={styles.row}>
      {tools.map((tool) => {
        const button =
          tool.id === holdTool ? (
            <HeldToolButton
              key={tool.id}
              tool={tool}
              name={holdName}
              onTool={onTool}
              brightInk={brightInk}
            />
          ) : (
            <ToolButton key={tool.id} tool={tool} onTool={onTool} brightInk={brightInk} />
          );
        // A fixed row wraps every tool in the same bare slot as an empty one: the cell's padding and border then sit
        // inside a slot whose share of the row is the empty slot's, so a tool keeps its place and width when another
        // goes (device recheck, build 1098: flex shares counted the padding and the cells moved up to 27 px).
        return slots === undefined ? (
          button
        ) : (
          <View key={tool.id} testID={`tool-slot-${tool.id}`} style={styles.slot}>
            {button}
          </View>
        );
      })}
      {Array.from({ length: empty }, (_, i) => (
        <View key={`empty-${i}`} style={styles.slot} />
      ))}
    </View>
  );
  if (note === undefined) return row;
  return (
    <View style={styles.noted}>
      {row}
      <ToolNote note={note} />
    </View>
  );
});

/** The line under the row. Hidden from a screen reader: the tool it is about says it in its own name while it is off. */
const ToolNote = memo(function ToolNote({ note }: { readonly note: PadText<MessageKey> }) {
  const words = usePadText();
  return (
    <Text
      testID="tool-note"
      aria-hidden
      variant="metricUnit"
      maxFontSizeMultiplier={PERIOD_FONT_SCALE}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={layout.noteFloor}
      style={styles.note}
    >
      {words(note)}
    </Text>
  );
});

/** A tool's spoken name, and after it why the tool is off. */
const withNote = (
  name: string,
  { enabled, note }: PadTool<MessageKey>,
  words: (text: PadText<MessageKey>) => string,
): string => (enabled || note === undefined ? name : `${name}, ${words(note)}`);

const ToolButton = memo(function ToolButton({
  tool,
  onTool,
  brightInk,
}: {
  readonly tool: PadTool<MessageKey>;
  readonly onTool: (id: string) => void;
  readonly brightInk: boolean;
}) {
  const words = usePadText();
  const press = useCallback(() => onTool(tool.id), [onTool, tool.id]);
  const label = words(tool.label);
  // A label shortened to fit is not what a screen reader says: `said` is the full word.
  const spoken = tool.said === undefined ? label : words(tool.said);
  const name = tool.detail === null ? spoken : `${spoken}, ${tool.detail}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={withNote(name, tool, words)}
      disabled={!tool.enabled}
      onPress={press}
      style={tool.enabled ? CELL[tool.kind] : OFF}
    >
      <Text
        variant="actionSecondary"
        numberOfLines={layout.padToolLines}
        style={tool.enabled ? labelOf(tool.kind, brightInk) : styles.labelOff}
      >
        {label}
      </Text>
      {tool.detail === null ? null : (
        <Text variant="metricUnit" numberOfLines={1}>
          {tool.detail}
        </Text>
      )}
    </Pressable>
  );
});

/**
 * A tool that must be held (ruling 160): the same cell, a 3 s hold under the fill, said in its screen-reader name ("Hold for ..."); no line of its own, so the cell keeps its height in every phase. Letting go
 * early, the app leaving the foreground or the tool going disabled abandons it with nothing sent (`useHold`).
 */
const HeldToolButton = memo(function HeldToolButton({
  tool,
  name,
  onTool,
  brightInk,
}: {
  readonly tool: PadTool<MessageKey>;
  readonly name: MessageKey;
  readonly onTool: (id: string) => void;
  readonly brightInk: boolean;
}) {
  const words = usePadText();
  const { t } = useT();
  const press = useCallback(() => onTool(tool.id), [onTool, tool.id]);
  const hold = useHold(press, tool.enabled);
  const label = words(tool.label);
  const spoken = tool.said === undefined ? label : words(tool.said);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={withNote(t(name, { label: spoken }), tool, words)}
      disabled={!tool.enabled}
      onPressIn={hold.pressIn}
      onPressOut={hold.pressOut}
      style={tool.enabled ? HELD[tool.kind] : HELD_OFF}
    >
      <HoldFill holding={hold.holding} tone="stop" />
      <Text
        variant="actionSecondary"
        numberOfLines={layout.padToolLines}
        style={tool.enabled ? labelOf(tool.kind, brightInk) : styles.labelOff}
      >
        {label}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  held: { overflow: 'hidden' },
  row: { flexDirection: 'row', gap: space.sm },
  noted: { gap: space.xs },
  note: { height: NOTE_HEIGHT, textAlign: 'center', color: colour.ink2 },
  slot: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  cell: {
    flex: 1,
    minWidth: 0,
    minHeight: layout.touch,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.card,
    borderWidth: layout.iconBorder,
  },
  primary: { borderColor: colour.lime, backgroundColor: colour.lime },
  standard: { borderColor: colour.ink3 },
  destructive: { borderColor: colour.caution },
  off: { borderColor: colour.rule },
  pressedPlate: { opacity: pressedOpacity.plate },
  pressedOutline: { backgroundColor: colour.pressFill },
  // Every label is centred, on its second line too.
  labelPlain: { textAlign: 'center' },
  labelPrimary: { textAlign: 'center', color: plateInk },
  labelDestructive: { textAlign: 'center', color: colour.caution },
  labelOff: { textAlign: 'center', color: colour.ink3 },
  labelBright: { textAlign: 'center', color: colour.ink },
});

/** Module-level so render allocates no function. Pressed: the plate dims, an outline fills, as Button and GhostButton. */
function pressable(rest: StyleProp<ViewStyle>, pressedStyle: StyleProp<ViewStyle>) {
  const down = [rest, pressedStyle];
  return ({ pressed }: PressableStateCallbackType) => (pressed ? down : rest);
}

const CELL: Readonly<
  Record<PadToolKind, (state: PressableStateCallbackType) => StyleProp<ViewStyle>>
> = {
  primary: pressable([styles.cell, styles.primary], styles.pressedPlate),
  standard: pressable([styles.cell, styles.standard], styles.pressedOutline),
  destructive: pressable([styles.cell, styles.destructive], styles.pressedOutline),
};

const OFF: StyleProp<ViewStyle> = [styles.cell, styles.off];

/** The held tool's cells: the same, clipping the fill to the rounded corners. */
const HELD: Readonly<
  Record<PadToolKind, (state: PressableStateCallbackType) => StyleProp<ViewStyle>>
> = {
  primary: pressable([styles.cell, styles.primary, styles.held], styles.pressedPlate),
  standard: pressable([styles.cell, styles.standard, styles.held], styles.pressedOutline),
  destructive: pressable([styles.cell, styles.destructive, styles.held], styles.pressedOutline),
};
const HELD_OFF: StyleProp<ViewStyle> = [styles.cell, styles.off, styles.held];

const LABEL: Readonly<Record<PadToolKind, StyleProp<TextStyle>>> = {
  primary: styles.labelPrimary,
  standard: styles.labelPlain,
  destructive: styles.labelDestructive,
};

/** A standard tool's word is `ink2` by its role; bright, it is `ink`. The other kinds keep their own. */
const labelOf = (kind: PadToolKind, bright: boolean): StyleProp<TextStyle> =>
  bright && kind === 'standard' ? styles.labelBright : LABEL[kind];
