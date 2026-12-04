import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import { advanceOf, cutNextLabel } from '@/domain/session/nextLine';
import { font, layout } from '@/ui/theme/tokens';
import { typeScale } from '@/ui/theme/type';
import { loadFont } from '../../../test/fontMetrics';

// Owner, 2026-10-08, "one single line all the time": under the label the strip has ONE message line, the advisory
// caption when one is up and the status line otherwise, and a line that is wider than the strip's text is cut with an
// ellipsis (`numberOfLines` 1), never wrapped. So the copy is MEASURED, in every language, at the strip's text width on
// the screens the strip is tightest on, and the strings that do not fit are written down here, as a ratchet: a new
// long string reds this file, and a shortened one reds it too, so the list below is the list that ships. It was last
// measured at 640 × 360 as laid out (229 dp, NARROW_AS_LAID_OUT) on 2026-12-02: 199 of the 256 lines are cut there, the
// owner has been told, and the copy is unchanged by ruling. A string on the list is a string that is cut, not a defect.
//
// The widths come from the font files the app ships (test/fontMetrics.ts) at the size each type role declares, never
// from the strings being judged. The sum of advances ignores kerning, which only tightens a proportional line, so a
// width here is an UPPER bound. The Chromium measure of 2026-10-08 was of the 57 strings that were on the list at 298 dp
// (this file's narrow width then; see NARROW_AS_LAID_OUT): 48 of them really wider than 298 (8 en, 13 es, 14 fr, 13 nl),
// the other 9 within a few dp of it. No such cross-check exists for the strings that came on at 229, so a few of those,
// 0.5 to 3 dp over, may draw on one line. The list is what MAY be cut.
//
// The strip's text is the camera half less the strip's padding either side. The camera half is the window less the
// controls half (`layout.controlsHalf`).
const textWidth = (window: number) => window - layout.controlsHalf - 2 * layout.stripPadH;
// Spec §1's smallest, 640 × 360, AS IT IS LAID OUT. Until 2026-12-02 this was `textWidth(640)`, 298 dp, which assumed no
// insets and so over-stated the line by 69 dp. Device evidence (NE2211, OxygenOS, 3-button navigation, `wm size
// 1080x1920` at density 480 = 640 × 360 dp): ShellFrame's inset takes about 25 dp on the left and the navigation bar
// 44 dp on the right, so the app is laid out about 571 dp wide. The screenshot at 3 px/dp: left inset 76 px, camera half
// 76 → 858 px (260.7 dp), controls half 858 → 1788 px, navigation 1788 → 1920 px; the strip's text 228.7 dp, and
// "Auto off — start and stop by hand" (235.6) showed cut. AGENTS.md §6 models the owner's phone the same way (804 → 728
// laid out, N35).
const NARROW_AS_LAID_OUT = textWidth(571);
const AT_804 = textWidth(804); // 804 × 332 and 804 × 360, the geometry of the owner's ruling of 2026-10-08
const PHONE = textWidth(728); // the owner's phone as laid out, 728 × 328 (N35: ShellFrame's insets)

const LANGUAGES: readonly (readonly [lang: string, dictionary: Record<string, string>])[] = [
  ['en', en],
  ['es', es],
  ['fr', fr],
  ['nl', nl],
];

/** A destination as the status line prints it: cut to 24 characters, the last an ellipsis (`cutDestination`). */
const DESTINATIONS = {
  fixture: 'YouTube · A Very Long C…', // FAKE_PAIRING's long destination, as the viewfinder tests cut it
  x24: `${'X'.repeat(23)}…`, // 24 of a wide capital
  w24: `${'W'.repeat(23)}…`, // 24 of the widest capital, the worst a destination can be
} as const;

/** The Next line's fills (court stream §6.2): a realistic label as the line cuts it, and a time with its zone. */
const NEXT_LABEL = cutNextLabel('Example Town v Sample Cricket Club'); // "Example Town v Sample Crick…"
const NEXT_TIME = '14:32 CEST';

const geist400 = loadFont('geist-400');
const geist500 = loadFont('geist-500');
/** The widest digit the status font has, so `{remaining}` and `{window}` (up to three digits) are the worst. */
const WIDEST_DIGIT = [...'0123456789'].sort(
  (a, b) => geist400.advance(b.charCodeAt(0)) - geist400.advance(a.charCodeAt(0)),
)[0] as string;

type Row = {
  readonly lang: string;
  readonly key: string;
  readonly kind: 'status' | 'caption';
  readonly destination: string;
  readonly text: string;
  readonly width: number;
};

/** The status line's strings (`stream.status.*`, and Back's refusal over a calm line), every caption, every language. */
const ROWS: readonly Row[] = LANGUAGES.flatMap(([lang, dictionary]) =>
  Object.keys(dictionary).flatMap((key): Row[] => {
    const kind =
      key.startsWith('stream.status.') || key === 'stream.leaveOnAir'
        ? 'status'
        : key.startsWith('stream.advisory.')
          ? 'caption'
          : null;
    if (kind === null) return [];
    const template = dictionary[key] as string;
    const variants = template.includes('{destination}')
      ? Object.entries(DESTINATIONS)
      : ([['-', '']] as const);
    return variants.map(([destination, cut]) => {
      const text = template
        .replaceAll('{remaining}', WIDEST_DIGIT.repeat(3))
        .replaceAll('{window}', WIDEST_DIGIT.repeat(3))
        .replaceAll('{destination}', cut)
        .replaceAll('{label}', NEXT_LABEL)
        .replaceAll('{time}', NEXT_TIME);
      const width =
        kind === 'status'
          ? geist400.width(text, typeScale.body.fontSize)
          : geist500.width(text, typeScale.metricUnit.fontSize);
      return { lang, key, kind, destination, text, width };
    });
  }),
);

/** The realistic rows: no destination at all, or the long one the viewfinder tests use (cut to 24). */
const REALISTIC = ROWS.filter((row) => row.destination === '-' || row.destination === 'fixture');
const name = (row: Row) => `${row.lang} ${row.key}`;

// What may be cut at 229 dp (640 × 360 as laid out, NARROW_AS_LAID_OUT), by language: the ratchet. Each list is the
// strings wider than the text, sorted. 71 of the 199 were already on it at the 298 dp this file assumed until
// 2026-12-02; the other 128 came on with the laid-out width (most of the copy is longer than 229 dp, so on a
// 640 × 360 phone the strip's line is the exception that fits, not the rule). The spec's heat caption, which named
// What viewers see, left it on 2026-12-02 with the view: 3 of the 202 (es, fr, nl; the en one fitted).
const OVER_NARROW: Readonly<Record<string, readonly string[]>> = {
  en: [
    'stream.advisory.keepOpen',
    'stream.leaveOnAir',
    'stream.status.cameraReopening',
    'stream.status.cameraTaken',
    'stream.status.courtAutomaticOff',
    'stream.status.courtDestinationBusy',
    'stream.status.courtFrozen',
    'stream.status.courtMatchStopped',
    'stream.status.courtNext',
    'stream.status.courtNextAt',
    'stream.status.courtNone',
    'stream.status.courtRefusedDestination',
    'stream.status.courtWaitingForMatch',
    'stream.status.endedFatal',
    'stream.status.engineSilent',
    'stream.status.fellBack',
    'stream.status.goingLiveMatch',
    'stream.status.goingLiveOrganiser',
    'stream.status.holding',
    'stream.status.holdingNotDelivered',
    'stream.status.holdingStalled',
    'stream.status.live',
    'stream.status.notDelivered',
    'stream.status.notReadyCamera',
    'stream.status.notReadyHeld',
    'stream.status.notReadySound',
    'stream.status.refusedCredit',
    'stream.status.refusedDestination',
    'stream.status.refusedEntitlement',
    'stream.status.refusedNoMatch',
    'stream.status.rejoinRetrying',
    'stream.status.scoreStale',
    'stream.status.scoreUnavailable',
    'stream.status.startDraining',
    'stream.status.startFailed',
    'stream.status.startRetrying',
    'stream.status.stopped',
    'stream.status.stoppedBySeazn',
    'stream.status.stoppedHoldWindow',
    'stream.status.stoppedMatch',
    'stream.status.stoppedNoSignal',
    'stream.status.stoppedOrganiser',
    'stream.status.stoppedPhoneLost',
    'stream.status.stoppedRefused',
    'stream.status.viewersPending',
    'stream.status.viewersUnconfirmed',
    'stream.status.waitingDestination',
    'stream.status.waitingGoLive',
  ],
  es: [
    'stream.advisory.keepOpen',
    'stream.advisory.notCharging',
    'stream.leaveOnAir',
    'stream.status.cameraReopening',
    'stream.status.cameraTaken',
    'stream.status.courtAutomaticOff',
    'stream.status.courtDestinationBusy',
    'stream.status.courtFrozen',
    'stream.status.courtMatchStopped',
    'stream.status.courtNext',
    'stream.status.courtNextAt',
    'stream.status.courtRefusedDestination',
    'stream.status.courtStartRetrying',
    'stream.status.courtWaitingForMatch',
    'stream.status.endedFatal',
    'stream.status.engineSilent',
    'stream.status.fellBack',
    'stream.status.goingLiveMatch',
    'stream.status.goingLiveOrganiser',
    'stream.status.holding',
    'stream.status.holdingNotDelivered',
    'stream.status.holdingStalled',
    'stream.status.live',
    'stream.status.notReadyCamera',
    'stream.status.notReadyHeld',
    'stream.status.notReadySound',
    'stream.status.refusedCredit',
    'stream.status.refusedDestination',
    'stream.status.refusedEntitlement',
    'stream.status.refusedNoMatch',
    'stream.status.refusedUnknown',
    'stream.status.rejoinRetrying',
    'stream.status.scoreStale',
    'stream.status.scoreUnavailable',
    'stream.status.startFailed',
    'stream.status.startRetrying',
    'stream.status.stopped',
    'stream.status.stoppedBySeazn',
    'stream.status.stoppedHoldWindow',
    'stream.status.stoppedMatch',
    'stream.status.stoppedMaxDuration',
    'stream.status.stoppedNoSignal',
    'stream.status.stoppedOrganiser',
    'stream.status.stoppedPhoneLost',
    'stream.status.viewersDelayed',
    'stream.status.viewersPending',
    'stream.status.viewersUnconfirmed',
    'stream.status.waitingDestination',
    'stream.status.waitingGoLive',
  ],
  fr: [
    'stream.advisory.keepOpen',
    'stream.advisory.notCharging',
    'stream.leaveOnAir',
    'stream.status.cameraInUse',
    'stream.status.cameraReopening',
    'stream.status.cameraTaken',
    'stream.status.courtAutomaticOff',
    'stream.status.courtDestinationBusy',
    'stream.status.courtFrozen',
    'stream.status.courtMatchStopped',
    'stream.status.courtNext',
    'stream.status.courtNextAt',
    'stream.status.courtNone',
    'stream.status.courtRefusedDestination',
    'stream.status.courtStartRetrying',
    'stream.status.courtWaitingForMatch',
    'stream.status.endedFatal',
    'stream.status.engineSilent',
    'stream.status.fellBack',
    'stream.status.goingLiveMatch',
    'stream.status.goingLiveOrganiser',
    'stream.status.holding',
    'stream.status.holdingNotDelivered',
    'stream.status.holdingStalled',
    'stream.status.notReadyCamera',
    'stream.status.notReadyHeld',
    'stream.status.notReadyNetwork',
    'stream.status.notReadySound',
    'stream.status.refusedCredit',
    'stream.status.refusedDestination',
    'stream.status.refusedEntitlement',
    'stream.status.refusedNoMatch',
    'stream.status.refusedUnknown',
    'stream.status.rejoinRetrying',
    'stream.status.scoreStale',
    'stream.status.scoreUnavailable',
    'stream.status.startDraining',
    'stream.status.startFailed',
    'stream.status.startRetrying',
    'stream.status.stopped',
    'stream.status.stoppedBySeazn',
    'stream.status.stoppedHoldWindow',
    'stream.status.stoppedMaxDuration',
    'stream.status.stoppedNoSignal',
    'stream.status.stoppedOrganiser',
    'stream.status.stoppedPhoneLost',
    'stream.status.viewersPending',
    'stream.status.viewersUnconfirmed',
    'stream.status.waitingDestination',
    'stream.status.waitingGoLive',
  ],
  nl: [
    'stream.advisory.keepOpen',
    'stream.advisory.notCharging',
    'stream.leaveOnAir',
    'stream.status.cameraInUse',
    'stream.status.cameraReopening',
    'stream.status.cameraTaken',
    'stream.status.courtAutomaticOff',
    'stream.status.courtDestinationBusy',
    'stream.status.courtFrozen',
    'stream.status.courtMatchStopped',
    'stream.status.courtNext',
    'stream.status.courtNextAt',
    'stream.status.courtNone',
    'stream.status.courtRefusedDestination',
    'stream.status.courtStartRetrying',
    'stream.status.courtWaitingForMatch',
    'stream.status.endedFatal',
    'stream.status.engineSilent',
    'stream.status.fellBack',
    'stream.status.goingLiveMatch',
    'stream.status.goingLiveOrganiser',
    'stream.status.holding',
    'stream.status.holdingNotDelivered',
    'stream.status.holdingStalled',
    'stream.status.live',
    'stream.status.micSilenced',
    'stream.status.notReadyCamera',
    'stream.status.notReadyHeld',
    'stream.status.notReadySound',
    'stream.status.refusedCredit',
    'stream.status.refusedDestination',
    'stream.status.refusedEntitlement',
    'stream.status.refusedNoMatch',
    'stream.status.refusedUnknown',
    'stream.status.rejoinRetrying',
    'stream.status.scoreStale',
    'stream.status.scoreUnavailable',
    'stream.status.startDraining',
    'stream.status.startFailed',
    'stream.status.startRetrying',
    'stream.status.stopped',
    'stream.status.stoppedBySeazn',
    'stream.status.stoppedHoldWindow',
    'stream.status.stoppedMatch',
    'stream.status.stoppedMaxDuration',
    'stream.status.stoppedNoSignal',
    'stream.status.stoppedOrganiser',
    'stream.status.stoppedPhoneLost',
    'stream.status.stoppedRefused',
    'stream.status.viewersPending',
    'stream.status.viewersUnconfirmed',
    'stream.status.waitingDestination',
    'stream.status.waitingGoLive',
  ],
};

describe('the strip’s one message line, measured in every language (owner, 2026-10-08)', () => {
  it('is set in the roles it declares: the status line Geist 400 at 15, the caption Geist 500 at 12', () => {
    expect(typeScale.body.fontFamily).toBe(font.body);
    expect(font.body).toBe('Geist_400Regular');
    expect(typeScale.body.fontSize).toBe(15);
    expect(typeScale.metricUnit.fontFamily).toBe(font.bodyMedium);
    expect(font.bodyMedium).toBe('Geist_500Medium');
    expect(typeScale.metricUnit.fontSize).toBe(12);
  });

  it('has a text width of 229 dp at 640 × 360 as laid out (571 wide), 386 at 728 wide and 462 at 804 wide: the half less 2 × 16', () => {
    expect(layout.controlsHalf).toBe(310);
    expect(layout.stripPadH).toBe(16);
    expect(NARROW_AS_LAID_OUT).toBe(229);
    expect(PHONE).toBe(386);
    expect(AT_804).toBe(462);
  });

  // The laid-out 571 is the device's measure, not a number this file derived: the NE2211 at 640 × 360 (2026-12-02) laid
  // the camera half out 260.7 dp wide (76 → 858 px at 3 px/dp), so the window the app got is that and the controls
  // half, and the strip's text is the half less its padding, 228.7. The old 298 assumed the whole 640.
  it('takes its narrow width from the device’s measured camera half, not from the unlaid 640', () => {
    const measuredCameraHalf = 260.7;
    expect(Math.round(measuredCameraHalf + layout.controlsHalf)).toBe(571);
    expect(measuredCameraHalf - 2 * layout.stripPadH).toBeCloseTo(228.7, 1);
    expect(Math.abs(NARROW_AS_LAID_OUT - (measuredCameraHalf - 2 * layout.stripPadH))).toBeLessThan(
      0.5,
    );
    expect(NARROW_AS_LAID_OUT).toBeLessThan(textWidth(640));
  });

  it('measures 60 status strings and 4 captions in each of the four languages, and every glyph is in the font', () => {
    // Anti-vacuity: the table is the whole copy, not a sample. 59 `stream.status.*` keys and Back's refusal; the
    // captions are keep the app open, not charging, and heat's two ("Phone hot · still live" and "Phone hot"; a third,
    // which named What viewers see, went with the view: the owner, 2026-12-02).
    for (const [lang] of LANGUAGES) {
      const rows = REALISTIC.filter((row) => row.lang === lang);
      expect(
        rows.filter((row) => row.kind === 'status'),
        lang,
      ).toHaveLength(60);
      expect(
        rows.filter((row) => row.kind === 'caption'),
        lang,
      ).toHaveLength(4);
    }
    expect(REALISTIC).toHaveLength(4 * 64);
    // The destination variants add two rows to the waiting line in each language.
    expect(ROWS).toHaveLength(4 * 64 + 4 * 2);
    // A code point the font lacks is measured as its .notdef: the width would be wrong. None is missing.
    const missing = new Set<string>();
    for (const row of ROWS) {
      const face = row.kind === 'status' ? geist400 : geist500;
      for (const char of row.text) if (!face.has(char.codePointAt(0) as number)) missing.add(char);
    }
    expect([...missing]).toEqual([]);
    // No placeholder is left in a measured string.
    expect(ROWS.filter((row) => /[{}]/.test(row.text))).toEqual([]);
  });

  it('fits ONE line at 462 dp (804 × 332, 804 × 360), every language, with any destination but a row of the widest capital', () => {
    const over = REALISTIC.filter((row) => row.width > AT_804);
    expect(over.map(name)).toEqual([]);
    // 24 characters of the widest capital in the destination is the pathological case: the waiting line, in each
    // language, would be cut (an ellipsis at the end of the destination, the owner's rule).
    const x24 = ROWS.filter((row) => row.destination === 'x24' && row.width > AT_804);
    expect(x24.map(name)).toEqual([]);
    const w24 = ROWS.filter((row) => row.destination === 'w24' && row.width > AT_804);
    expect(w24.map(name)).toEqual([
      'en stream.status.waitingGoLive',
      'es stream.status.waitingGoLive',
      'fr stream.status.waitingGoLive',
      'nl stream.status.waitingGoLive',
    ]);
  });

  // N35: the owner's phone lays the strip out 418 - 32 = 386 wide, not 462. The widest realistic line is the Dutch
  // waiting-for-a-destination one, and nothing realistic is cut there either.
  it('fits ONE line at 386 dp (728 × 328, the owner’s phone as laid out), every language, with any destination but a row of the widest capital', () => {
    const over = REALISTIC.filter((row) => row.width > PHONE);
    expect(over.map(name)).toEqual([]);
    const x24 = ROWS.filter((row) => row.destination === 'x24' && row.width > PHONE);
    expect(x24.map(name)).toEqual([]);
    const w24 = ROWS.filter((row) => row.destination === 'w24' && row.width > PHONE);
    expect(w24.map(name)).toEqual([
      'en stream.status.waitingGoLive',
      'es stream.status.waitingGoLive',
      'fr stream.status.waitingGoLive',
      'nl stream.status.waitingGoLive',
    ]);
  });

  it('does not fit one line at 229 dp (640 × 360 as laid out) for exactly the strings pinned, which are cut with an ellipsis', () => {
    const over = REALISTIC.filter((row) => row.width > NARROW_AS_LAID_OUT);
    const byLanguage: Record<string, string[]> = { en: [], es: [], fr: [], nl: [] };
    for (const row of over) byLanguage[row.lang]?.push(row.key);
    for (const keys of Object.values(byLanguage)) keys.sort();
    expect(byLanguage).toEqual(OVER_NARROW);
    // 200 strings (the court's "No streamed match on this court", owner 2026-12-04, is 0.6 dp over in en): 48 en, 49 es, 50 fr, 53 nl. At the 298 dp this file assumed until 2026-12-02 it was 71 (11 en,
    // 19 es, 20 fr, 21 nl: Stage A's stale score line, cut in all four; its unavailable line fits in all four since
    // final review M5's "camera only"; court stream added the Next line with its time, one per language, and the
    // start's no_match refusal, cut in es, fr and nl; E2 the court's refused automatic start, three lines cut in nl and
    // the destination one in fr), and every one of them is wider than 229 too.
    expect(over).toHaveLength(200);
    expect(Object.values(OVER_NARROW).map((keys) => keys.length)).toEqual([48, 49, 50, 53]);
  });

  // The ratchet's edge, as measured: the six strings within 4 dp of 229 on either side, so a font or size change that
  // moves the line by a few dp moves these first, and by name. (The sum of advances is an upper bound, no kerning: a
  // string cut by under 3 dp here may draw on one line on a phone; the list is what MAY be cut.)
  it('pins the strings nearest 229 dp: two fit by under 2 dp, five are cut by under 3', () => {
    const near = REALISTIC.filter((row) => Math.abs(row.width - NARROW_AS_LAID_OUT) <= 4);
    expect(
      near
        .map((row) => [name(row), Math.round(row.width * 10) / 10])
        .sort(([a], [b]) => (a as string).localeCompare(b as string)),
    ).toEqual([
      ['en stream.status.courtNone', 229.6],
      ['en stream.status.fellBack', 231.2],
      ['en stream.status.refusedUnknown', 227.5],
      ['es stream.status.courtDestinationBusy', 230.5],
      ['es stream.status.micSilenced', 228.2],
      ['es stream.status.scoreUnavailable', 231.2],
      ['fr stream.status.scoreUnavailable', 231.7],
    ]);
  });

  it('has strings on BOTH sides of 229 dp, so the line above can neither be everything nor nothing (anti-vacuity)', () => {
    const fits = REALISTIC.filter((row) => row.width <= NARROW_AS_LAID_OUT);
    expect(fits.length).toBeGreaterThan(0);
    expect(REALISTIC.length - fits.length).toBeGreaterThan(0);
    // 56 fit (16 en, 15 es, 14 fr, 11 nl) and 200 do not.
    expect(fits).toHaveLength(56);
    // The captions: the widest is the Dutch keep-the-app-open, past 229 and well inside 462.
    const widest = (kind: Row['kind']) =>
      REALISTIC.filter((row) => row.kind === kind).reduce((a, b) => (b.width > a.width ? b : a));
    expect(name(widest('caption'))).toBe('nl stream.advisory.keepOpen');
    expect(name(widest('status'))).toBe('nl stream.status.courtNextAt');
    expect(widest('caption').width).toBeGreaterThan(NARROW_AS_LAID_OUT);
    expect(widest('caption').width).toBeLessThan(AT_804);
    expect(widest('status').width).toBeGreaterThan(NARROW_AS_LAID_OUT);
    expect(widest('status').width).toBeLessThan(AT_804);
    // N35: both are inside the owner's phone's 386 too.
    expect(widest('caption').width).toBeLessThan(PHONE);
    expect(widest('status').width).toBeLessThan(PHONE);
  });

  // E2 (2026-11-17): the five lines that say why the server refused a court's automatic start are each ONE line at the
  // owner's phone's 386 dp in all four languages, named here so the sweep above can never miss them. The widest, as
  // measured, is the French destination one at 325.6. The fifth, the stopped match, is N46's (2026-11-19).
  it('fits the court’s refused automatic start lines on ONE line at 386 dp in all four languages', () => {
    const keys = [
      'stream.status.courtRefusedDestination',
      'stream.status.courtDestinationBusy',
      'stream.status.courtFrozen',
      'stream.status.courtStartRetrying',
      'stream.status.courtMatchStopped',
    ];
    const rows = REALISTIC.filter((row) => keys.includes(row.key));
    expect(rows).toHaveLength(20);
    for (const row of rows) expect(row.width, name(row)).toBeLessThanOrEqual(PHONE);
    const widest = rows.reduce((a, b) => (b.width > a.width ? b : a));
    expect([name(widest), Math.round(widest.width * 10) / 10]).toEqual([
      'fr stream.status.courtRefusedDestination',
      325.6,
    ]);
  });

  // N46 (court device check, 2026-11-19): the stopped match's line is the one thing a court phone can say that asks for
  // the hold, and it was pinned ONE line "even at 298 dp (640 × 360)". 298 assumed no insets (NARROW_AS_LAID_OUT): as
  // laid out, 640 × 360 gives the strip 229 dp, and the line, as measured en 283.9, es 284.7, fr 290.4, nl 294.1, is
  // cut there in all four languages (so it is on the ratchet above). It is still ONE line at the owner's phone's 386.
  // Copy is not changed: one line and an ellipsis is the house rule (AGENTS.md §6).
  it('fits the stopped match’s line on ONE line at 386 dp, and is cut at 229 dp (640 × 360 as laid out), in all four languages', () => {
    const rows = REALISTIC.filter((row) => row.key === 'stream.status.courtMatchStopped');
    expect(rows.map((row) => row.lang)).toEqual(['en', 'es', 'fr', 'nl']);
    expect(rows.map((row) => Math.round(row.width * 10) / 10)).toEqual([
      283.9, 284.7, 290.4, 294.1,
    ]);
    for (const row of rows) expect(row.width, row.lang).toBeLessThanOrEqual(PHONE);
    for (const row of rows) expect(row.width, row.lang).toBeGreaterThan(NARROW_AS_LAID_OUT);
    for (const [lang, keys] of Object.entries(OVER_NARROW))
      expect(keys, lang).toContain('stream.status.courtMatchStopped');
  });

  // Court stream (capture-start.v1's 409 no_match): the start's refusal refusal is ONE line at the owner's phone's 386 dp in all four languages, named
  // here so the sweep above can never miss it. As measured: en 278.7, es 315.8, fr 304.9, nl 334.4.
  it('fits the no_match refusal on ONE line at 386 dp in all four languages', () => {
    const rows = REALISTIC.filter((row) => row.key === 'stream.status.refusedNoMatch');
    expect(rows.map((row) => row.lang)).toEqual(['en', 'es', 'fr', 'nl']);
    expect(rows.map((row) => Math.round(row.width * 10) / 10)).toEqual([
      278.7, 315.8, 304.9, 334.4,
    ]);
    for (const row of rows) expect(row.width, row.lang).toBeLessThanOrEqual(PHONE);
  });

  // Owner, 2026-12-01 (R-VQTS): a court's no_match refusal is the calm waiting line, and Automatic off now says the match
  // is started and stopped by hand. This was pinned ONE line "even at 298 dp (640 × 360)"; 298 assumed no insets
  // (NARROW_AS_LAID_OUT). Device evidence, 2026-12-02: at 640 × 360 as laid out the strip's text is 228.7 dp and "Auto off
  // — start and stop by ha…" showed cut. So both lines fit at the owner's phone's 386 dp and are CUT at 229 dp, in all
  // four languages, on the ratchet above. Copy is not changed: one line and an ellipsis is the house rule (AGENTS.md §6).
  // As measured: waiting en 274.5, es 257.0, fr 265.9, nl 283.7; Auto off en 235.6, es 280.3, fr 290.1, nl 256.1.
  it('fits the court’s waiting-for-the-match and Auto off lines on ONE line at 386 dp, and cuts them at 229 dp (640 × 360 as laid out), in all four languages', () => {
    for (const [key, widths] of [
      ['stream.status.courtWaitingForMatch', [274.5, 257.0, 265.9, 283.7]],
      ['stream.status.courtAutomaticOff', [235.6, 280.3, 290.1, 256.1]],
    ] as const) {
      const rows = REALISTIC.filter((row) => row.key === key);
      expect(rows.map((row) => row.lang)).toEqual(['en', 'es', 'fr', 'nl']);
      expect(rows.map((row) => Math.round(row.width * 10) / 10)).toEqual(widths);
      for (const row of rows) expect(row.width, name(row)).toBeLessThanOrEqual(PHONE);
      for (const row of rows) expect(row.width, name(row)).toBeGreaterThan(NARROW_AS_LAID_OUT);
      for (const [lang, keys] of Object.entries(OVER_NARROW)) expect(keys, lang).toContain(key);
    }
  });

  // Court stream (spec 2026-11-14 §6.2): what a court phone says while it waits is ONE line at the owner's phone's 386 dp, in
  // all four languages, the time visible (I4): the label is cut by how wide it draws (`cutNextLabel`), so the time is
  // never the part an ellipsis eats.
  it('fits the court waiting lines on ONE line at 386 dp in all four languages, the time visible', () => {
    const KEYS = [
      'stream.status.courtNextAt',
      'stream.status.courtNext',
      'stream.status.courtNone',
      'stream.status.courtAutomaticOff',
    ];
    const rows = REALISTIC.filter((row) => KEYS.includes(row.key));
    expect(rows).toHaveLength(16);
    expect(NEXT_LABEL).toBe('Example Town v Sample Crick…');
    expect(
      rows.filter(
        (row) => row.key === 'stream.status.courtNextAt' && !row.text.endsWith(NEXT_TIME),
      ),
    ).toEqual([]);
    expect(rows.filter((row) => row.width > PHONE).map(name)).toEqual([]);
  });

  // P3 review m2: the label's CHARACTER count is not its width, and organisers type team names in capitals. Every label
  // below, as the line cuts it, leaves the whole line (with the widest time and zone) inside 386 dp in every language:
  // realistic ones in capitals and not, then the worst a label can be of each kind of glyph.
  describe('the Next line keeps its time at 386 dp whatever the label is', () => {
    const lineWidth = (dictionary: Record<string, string>, label: string, key: string) =>
      geist400.width(
        (dictionary[key] as string)
          .replaceAll('{label}', cutNextLabel(label))
          .replaceAll('{time}', NEXT_TIME),
        typeScale.body.fontSize,
      );
    const REAL_LABELS = [
      'WOLVERHAMPTON WANDERERS',
      'MANCHESTER UNITED FC U12',
      'EXAMPLE TOWN V SAMPLE CRICKET CLUB',
      'Wolverhampton Wanderers',
      'Atlético Madrid v Málaga CF',
      'Example Town v Sample Cricket Club',
      'Centre Court, Show Arena',
    ];
    // The worst of each class: the widest capital, the widest lower-case, the widest digit, a symbol, a wide ligature,
    // a glyph the font lacks, and a mix of the widest of each.
    const WORST_LABELS = [
      'W'.repeat(60),
      'm'.repeat(60),
      '0'.repeat(60),
      '@'.repeat(60),
      'Œ'.repeat(60),
      '字'.repeat(60),
      'WmW@mW0WmW@mW0WmW@mW0WmW@mW0',
    ];

    it.each(LANGUAGES)(
      '%s: every label leaves the time on the line, with and without a time',
      (_lang, dictionary) => {
        for (const label of [...REAL_LABELS, ...WORST_LABELS])
          for (const key of ['stream.status.courtNextAt', 'stream.status.courtNext']) {
            const width = lineWidth(dictionary, label, key);
            expect({ label, key, fits: width <= PHONE }).toEqual({ label, key, fits: true });
          }
      },
    );

    // Anti-vacuity: the cut is what saves it, a 24-character count would not (24 of the widest capital is 340 dp
    // of label), and a realistic capitals label is cut only where the line would otherwise not fit.
    it('is the cut that fits it: uncut, a row of 24 capitals is wider than the line in every language', () => {
      for (const [lang, dictionary] of LANGUAGES) {
        const uncut = (dictionary['stream.status.courtNextAt'] as string)
          .replaceAll('{label}', 'W'.repeat(24))
          .replaceAll('{time}', NEXT_TIME);
        expect(geist400.width(uncut, typeScale.body.fontSize) > PHONE, lang).toBe(true);
        expect(cutNextLabel('W'.repeat(24)), lang).not.toBe('W'.repeat(24));
      }
    });

    it('does not cut a label that fits: 24 characters of mixed case and of capitals with room, in the tightest language', () => {
      for (const label of [
        'Example Town v Sample CC',
        'MANCHESTER UNITED FC U12',
        'Centre Court, Show Arena',
      ])
        expect(cutNextLabel(label)).toBe(label);
    });

    // The advances written in nextLine.ts are an upper bound of the font file's, glyph by glyph over U+0020 to U+017F
    // (the Latin letters, digits and punctuation a team's name has), so the sums above bound the real line.
    it('has an advance for every glyph of U+0020 to U+017F no smaller than the font’s own', () => {
      const size = typeScale.body.fontSize;
      const short: string[] = [];
      let checked = 0;
      for (let code = 0x20; code <= 0x17f; code += 1) {
        if (code >= 0x7f && code < 0xa0) continue;
        const letter = String.fromCodePoint(code);
        checked += 1;
        if ((geist400.width(letter, size) / size) * 1000 > advanceOf(letter))
          short.push(`${letter} U+${code.toString(16)}`);
      }
      expect(short).toEqual([]);
      expect(checked).toBe(319);
    });
  });

  // The heat caption (the controller's ruling, 2026-10-09): both wordings are ONE line at 229 dp (640 × 360 as laid out)
  // in every language, with room to spare (the widest is fr's at 206.9), so neither is ever cut.
  it('fits the heat captions, "Phone hot · still live" and "Phone hot", at 229 dp in all four languages', () => {
    const widths = (key: string) =>
      LANGUAGES.map(
        ([, dictionary]) =>
          Math.round(geist500.width(dictionary[key] ?? '', typeScale.metricUnit.fontSize) * 10) /
          10,
      );
    const live = widths('stream.advisory.hotLive');
    const before = widths('stream.advisory.hot');
    expect(live).toEqual([110.6, 179.4, 206.9, 194.6]);
    expect(before).toEqual([58.0, 79.7, 97.3, 99.9]);
    for (const width of [...live, ...before]) expect(width).toBeLessThan(NARROW_AS_LAID_OUT);
  });

  // The ellipsis case: the line is a body line of ONE row. A string wider than the text must not become a second row,
  // which is what the strip's reserve (one message line) cannot hold. Rendered in Hud.test.tsx; here, that the layout's
  // line count is the one the arithmetic above assumes.
  it('assumes exactly one line, the number the strip reserves', () => {
    expect(layout.messageLines).toBe(1);
  });
});
