/** The most lines Adjust clock's floor line takes at the phone's own font size, at 320 dp and wider, in every language. */
export const CLOCK_FLOOR_LINES = 2;

/**
 * The lines Adjust clock's sheet keeps for its floor line, shown or not, at a phone's font scale: larger text wraps to
 * more lines, and its breaks between words can cost one more, so the room grows and no button moves when the line comes
 * or goes (`clockCorrectFit.test.ts`).
 */
export const clockFloorLines = (fontScale: number): number =>
  fontScale <= 1 ? CLOCK_FLOOR_LINES : Math.floor(CLOCK_FLOOR_LINES * fontScale) + 1;
