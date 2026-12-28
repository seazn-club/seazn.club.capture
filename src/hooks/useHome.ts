import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { CodeError } from '@/domain/credentials/waitingFields';
import { builtModes } from '@/domain/mode/capabilities';
import { sendingCards, type SendingCard } from '@/domain/matchday/exit';
import { continueCard, type ContinueCopy } from '@/domain/mode/continueCard';
import type { Mode, ModeCode } from '@/domain/mode/Mode';
import { asksBeforeOpening } from '@/domain/mode/otherMode';
import { recognise } from '@/domain/mode/recognise';
import {
  isExpired,
  savedCodeFrom,
  venueZone,
  type SavedCode,
  type SavedScoring,
  type SavedStream,
} from '@/domain/mode/savedCode';
import { scanOutcome, type ScanOutcome } from '@/domain/mode/scanOutcome';
import {
  rowsKey,
  scoringHome,
  type MatchFinish,
  type QueueRow,
  type ScoringHome,
} from '@/domain/mode/scoringHome';
import type { CaptureEnginePort } from '@/engine/CaptureEnginePort';
import type { UnpairReason } from '@/domain/session/Pairing';
import {
  selectEngineStatus,
  selectHeldCode,
  selectHeldSlot,
  selectHeldTokenTag,
  selectCourt,
  selectLabel,
  selectStarting,
  selectStateKind,
  selectUnpairedKey,
  selectUnpairedReason,
} from '@/hooks/engineSelectors';
import { useEngineSelector } from '@/hooks/useCaptureEngine';
import {
  ignoreUnexpected,
  isReady,
  useCodeCheck,
  type OpenCode,
  type OpenOrCheck,
  type SetPanel,
} from '@/hooks/useCodeCheck';
import type { ScoringCode } from '@/hooks/useScoringCheck';
import { codeStays, useUnpair } from '@/hooks/useUnpair';
import { useFormatDay, useFormatTime } from '@/hooks/useFormatTime';
import { useT } from '@/hooks/useLanguage';
import { usePairing } from '@/hooks/usePairing';
import { usePendingLink } from '@/hooks/usePendingLink';
import {
  keepScoringLink,
  letGoOfScoring,
  type KeptLink,
  type ScoringOpen,
} from '@/hooks/scoringOpen';
import {
  useAskDismiss,
  useContinueScoring,
  useDismissScoring,
  useScoringRows,
} from '@/hooks/useScoringHome';
import {
  useCloseNotOpen,
  useDayCheck,
  useMatchDayHint,
  useOpenSavedDay,
  useSendingCourts,
  type DayCode,
} from '@/hooks/useMatchDayHome';
import { usePorts, type Ports } from '@/hooks/usePorts';
import type { MessageKey } from '@/i18n/messages';
import { MODE_NAME } from '@/i18n/modeNames';
import type { Translator } from '@/i18n/translate';
import type { CodeScannerPort, ScanResult, ScanUnavailableReason } from '@/scanner/CodeScannerPort';
import type { Logger } from '@/services/logger';
import type { ModeStore, ModeStoreSnapshot } from '@/services/modeStore';
import { savedStream } from '@/hooks/savedStream';

/** A scan that did not simply open: what the panel explains. */
export type PanelOutcome = Exclude<ScanOutcome, { kind: 'open' }>;
/**
 * The unpairs Home explains. The operator's own Forget on the notification (R6 of the D3 findings design) needs no
 * explanation: the follow forgets the code, and Home just shows.
 */
export type PanelUnpairReason = Exclude<UnpairReason, 'forgotten'>;
export type StreamCode = Extract<ModeCode, { mode: 'stream' }>;

/**
 * What the panel shows: a scan's outcome, the check in flight, the server's
 * refusal, or why native left a pairing the operator did not end.
 */
export type HomePanel =
  | PanelOutcome
  | { readonly kind: 'checking'; readonly tapped: Mode }
  | {
      readonly kind: 'codeError';
      readonly tapped: Mode;
      readonly error: CodeError;
      readonly code: StreamCode | ScoringCode | DayCode;
      /** A dead scoring link that a queue of unsent taps is stuck on: the match Dismiss lets go (design §4.3). */
      readonly dismiss?: string;
    }
  | { readonly kind: 'unpaired'; readonly tapped: 'stream'; readonly reason: PanelUnpairReason }
  /** S4 design §4: a Match Day code the server has ended, withdrawn or does not know; `line` says which. */
  | { readonly kind: 'dayRefused'; readonly tapped: 'matchday'; readonly line: MessageKey }
  /** Owner, 2026-11-12: a Match Day code kept before its day; `at` is when it opens, null when the server did not say. */
  | { readonly kind: 'dayNotOpen'; readonly tapped: 'matchday'; readonly at: Date | null }
  /** Owner ruling B: a Dismiss that discards taps asks first; `unsent` is null for a queue that cannot be read. */
  | {
      readonly kind: 'dismissConfirm';
      readonly tapped: 'scoring';
      readonly fixtureId: string;
      readonly label: string;
      readonly unsent: number | null;
    }
  /** A7: another mode while paired asks first; its confirm unpairs, forgets, then opens. */
  | {
      readonly kind: 'unpairConfirm';
      readonly tapped: Mode;
      readonly code: ModeCode;
      /** A scoring code's match (a scan's, with its sport, or the saved match's); confirm opens it as it would have. */
      readonly scoring?: ScoringOpen;
    };

export type HomeView = {
  readonly statusText: string;
  readonly panel: HomePanel | null;
  readonly panelTime: string | null;
  readonly continueCode: SavedCode | null;
  /** What the Continue card says (amendment §2, Home); null with no card. */
  readonly continueCopy: ContinueCopy | null;
  /** The Match Day card (S4 design §4), from the saved code's copy of its day; null with no card. */
  /** Remote Scoring's cards (design §5): the saved match, and every other match whose taps are still queued. */
  readonly scoring: ScoringHome;
  /** The matches Exit left with taps still sending (S4 design §4), each a small card of its own; taken out of `scoring`. */
  readonly sending: readonly SendingCard[];
  /** What the Match Day tile's second line says while a code is saved (owner, 2026-11-12); null leaves its own hint. */
  readonly matchDayHint: string | null;
  /**
   * The operator's start is in flight (`pairing.starting`). Native ignores an unpair then, so Home's Forget and A7's
   * Unpair & open are off until it answers (court stream Task 13 fix round 2 m4, the controller's ruling).
   */
  readonly starting: boolean;
};

export type HomeActions = {
  tapTile(mode: Mode): void;
  scanAgain(): void;
  openFromPanel(code: ModeCode): void;
  closePanel(): void;
  /** The not-yet-open sheet's Close (owner, 2026-11-12): forgets the Match Day code and its copy. */
  closeNotOpen(): void;
  /** Try again on the no-connection panel: the same code, checked again (D27). */
  retryCheck(): void;
  continueStream(): void;
  forgetStream(): void;
  /** The saved match's Continue: opens the pad (A7 first while Live Stream holds a pairing). */
  continueScoring(): void;
  /** The Match Day card's Continue: the Match Day tile's own tap, which opens the saved day. */
  /** Development builds only: a pasted code, handled as if scanned from Live Stream. */
  useRaw(raw: string): void;
  /** A7's sheet: unpair, forget the stream code, then open the other mode. */
  confirmUnpair(): void;
  /** A7's sheet: keep the pairing; nothing is sent. */
  cancelUnpair(): void;
  /** Forget, and the sheet's Dismiss: the match goes at once, with its link, files and (if saved) its code. */
  dismissScoring(fixtureId: string): void;
  /** A card's or the bad-link panel's Dismiss: asks first when taps would be discarded (owner ruling B). */
  askDismiss(fixtureId: string): void;
};

/**
 * Home's own line of news: a scanner reason, a refused save, why a Match Day code went, or when its day opens (S4
 * design §3), which is a date to format in the operator's language. Cleared by the next tap.
 */
export type HomeNews = MessageKey | { readonly key: 'matchday.opens'; readonly at: Date };
export type SetStatusKey = (key: HomeNews | null) => void;
type HandleScan = (tapped: Mode, result: ScanResult) => Promise<void>;
type ReadyStore = Extract<ModeStoreSnapshot, { status: 'ready' }>;
/** Which of Home's writes the phone refused, as the record names it. */
type SaveAction = 'open' | 'continue' | 'forget';
export type SaveFailed = (action: SaveAction) => void;

const SCANNER_MESSAGE: Readonly<Record<ScanUnavailableReason, MessageKey>> = {
  noPlayServices: 'scanner.noPlayServices',
  installing: 'scanner.installing',
  failed: 'scanner.failed',
  denied: 'scanner.denied',
};

const DID_NOT_OPEN: ScanResult = { outcome: 'unavailable', reason: 'failed' };

/**
 * Home's behaviour (spec §3): tap, scan, recognise, then open or explain.
 */
export function useHome(): { view: HomeView; actions: HomeActions } {
  const { modeStore, homeNews } = usePorts();
  const snapshot = useSyncExternalStore(modeStore.subscribe, modeStore.getSnapshot);
  const [panel, setPanel] = useState<HomePanel | null>(null);
  useUnpairedPanel(panel, setPanel);
  // S4 design §4: a screen that sent the operator Home with news (the Match Day list, when its code went) left the line.
  const [statusKey, setStatusKey] = useState<HomeNews | null>(homeNews.peek);
  useEffect(() => homeNews.clear(), [homeNews]);
  const saveFailed = useSaveFailed(setStatusKey);
  const openCode = useOpenCode(setStatusKey, saveFailed, setPanel);
  const day = useMemo(
    () => ({ openCode, setPanel, setStatusKey, saveFailed }),
    [openCode, setPanel, setStatusKey, saveFailed],
  );
  const { confirm: confirmUnpair, cancel: cancelUnpair } = useUnpairConfirm(
    panel,
    setPanel,
    openCode,
    saveFailed,
  );
  const { openOrCheck, retryCheck } = useCodeCheck(openCode, panel, setPanel, useDayCheck(day));
  const handleRecognised = useHandleRecognised(openOrCheck, setPanel);
  const handle = useHandleScan(handleRecognised, setStatusKey);
  usePendingLink(handleRecognised, setPanel, setStatusKey);
  const { tapTile, scanFrom } = useTapTile(handle, setPanel, setStatusKey, useOpenSavedDay(day));
  const { rows, finish, refresh } = useScoringRows(savedMatchId(snapshot));
  const view = useHomeView(snapshot, panel, statusKey, rows, finish);
  const panelActions = usePanelActions(panel, scanFrom, openOrCheck, setPanel);
  const closeNotOpen = useCloseNotOpen(setPanel, saveFailed);
  const continueStream = useContinue(setStatusKey, saveFailed);
  const forgetStream = useForget(setStatusKey, saveFailed);
  const pasteRaw = usePaste(handle);
  const dismissScoring = useDismissScoring(setPanel, saveFailed, refresh);
  const askDismiss = useAskDismiss(setPanel, dismissScoring);
  const continueScoring = useContinueScoring(setStatusKey, saveFailed, setPanel);
  const actions = {
    tapTile,
    ...panelActions,
    retryCheck,
    continueStream,
    forgetStream,
    useRaw: pasteRaw,
    confirmUnpair,
    cancelUnpair,
    dismissScoring,
    askDismiss,
    continueScoring,
    closeNotOpen,
  };
  return { view, actions };
}

/**
 * Ruling R19: a write the phone refuses is never silent — on screen, and now
 * in the record too (spec §5). It outranks any notice, so the notices are
 * dismissed and the refusal takes the line.
 */
function useSaveFailed(setStatusKey: SetStatusKey): SaveFailed {
  const { modeStore, logger } = usePorts();
  return useCallback(
    (action: SaveAction) => {
      logger.warn('store.write-refused', { action });
      modeStore.dismissNotices();
      setStatusKey('store.saveFailed');
    },
    [modeStore, logger, setStatusKey],
  );
}

/**
 * Save the code and make it active, then open its mode. A code that could not
 * be saved is not opened: the stream screen reads it back from the store. A
 * stream code is paired once it is saved, never before (amendment §2's
 * outcome table: saved, then /stream, then pair).
 */
function useOpenCode(
  setStatusKey: SetStatusKey,
  saveFailed: SaveFailed,
  setPanel: SetPanel,
): OpenCode {
  const ports = usePorts();
  const { modeStore, clock, navigation, engine, logger } = ports;
  const pair = usePairing();
  return useCallback(
    async (code: ModeCode, stream: SavedStream | null, scoring: ScoringOpen | null = null) => {
      if (!isReady(modeStore)) return;
      // A7: another mode while paired asks first; the sheet's confirm opens it.
      if (asksBeforeOpening(code.mode, selectEngineStatus(engine.getSnapshot()))) {
        const part = scoring === null ? {} : { scoring };
        return setPanel({ kind: 'unpairConfirm', tapped: code.mode, code, ...part });
      }
      const replaced = savedScoringId(modeStore);
      const saved = savedCodeFrom(code, clock(), stream, scoring?.match ?? null);
      let kept: KeptLink | null = null;
      try {
        // The link first, with the match's sport, then the code that names it (design §4 step 1): a refused write opens
        // nothing. A resume of the saved match has no link to keep (`useContinueScoring`).
        if (code.mode === 'scoring' && scoring?.kind === 'scan')
          kept = await keepScoringLink(ports, code.token, scoring);
        await modeStore.open(saved);
      } catch {
        // A link kept for a code that was then refused is taken away again: no token without a code behind it.
        kept?.undo().catch(() => logger.warn('scoring.orphan-link-kept', {}));
        return saveFailed('open');
      } finally {
        // The code is in or refused: the match is the saved one, or nobody's, and the hub's clean-ups may see it.
        kept?.release();
      }
      setStatusKey(null);
      if (code.mode === 'scoring')
        return openScoring(ports, replaced, scoring?.match ?? null, logger);
      // S4 design §4: a day code opens the day, never a mode with nothing on screen.
      if (code.mode === 'matchday') return navigation.go('matchday');
      navigation.go('stream');
      pair(saved, 'new');
    },
    [ports, modeStore, clock, navigation, engine, logger, pair, setStatusKey, saveFailed, setPanel],
  );
}

/** The match the saved scoring code names, as the store holds it now (null: none, or the store has not loaded). */
function savedMatchId(snapshot: ModeStoreSnapshot): string | null {
  return snapshot.status === 'ready'
    ? (snapshot.saved.codes.scoring?.scoring?.fixtureId ?? null)
    : null;
}

/** The match the saved scoring code names, read before an open replaces it. */
function savedScoringId(store: ModeStore): string | null {
  const snapshot = store.getSnapshot();
  return snapshot.status === 'ready'
    ? (snapshot.saved.codes.scoring?.scoring?.fixtureId ?? null)
    : null;
}

/**
 * A scoring match is open: the pad, and the match it replaced let go if nothing of it is left to send (design §4.3; a
 * leftover with taps stays, and Home shows it). The letting go is behind the navigation, so a slow disk never holds
 * the scorer back, and a refusal is recorded, never raised.
 */
function openScoring(
  ports: Ports,
  replaced: string | null,
  scoring: SavedScoring | null,
  logger: Logger,
): void {
  ports.navigation.go('scoring');
  if (scoring === null) return;
  letGoOfScoring(ports, replaced, scoring.fixtureId).catch(() => {
    logger.warn('scoring.let-go-refused', {});
  });
}

/**
 * A7's sheet. Confirm unpairs (`useUnpair('otherMode')`), forgets the stream
 * code once the engine is Idle, as the operator's Stop does (Process death and
 * reopen), then opens the other mode. A Go live that raced it holds the
 * broadcast: the code is kept and nothing opens. So does a give-up with the
 * engine not Idle (`codeStays`, ruling RP9): Home stays and the operator can
 * ask again. A Confirm during the operator's start waits for native's answer
 * (`useUnpair`, Task 13 fix round 1). A refused forget is never silent (R19): the line says so, and the
 * other mode does not open. The sheet closes as Cancel when the engine leaves
 * Paired under it; a panel that replaced it in the same moment (Task 29's
 * unpair) is left standing.
 */
function useUnpairConfirm(
  panel: HomePanel | null,
  setPanel: SetPanel,
  openCode: OpenCode,
  saveFailed: SaveFailed,
): { confirm: () => void; cancel: () => void } {
  const { engine, modeStore } = usePorts();
  const unpair = useUnpair();
  const status = useEngineSelector(selectEngineStatus);
  const open = panel?.kind === 'unpairConfirm' ? panel : null;
  useEffect(() => {
    if (open !== null && status !== 'paired') setPanel(closeSheet);
  }, [open, status, setPanel]);
  const confirm = useCallback(() => {
    if (open === null) return;
    setPanel(closeSheet);
    unpair('otherMode', (outcome) => {
      if (codeStays(outcome, engine)) return;
      const code = savedStream(modeStore);
      const forgot = code === null ? Promise.resolve(true) : modeStore.forget(code);
      forgot
        .then(
          () => openCode(open.code, null, open.scoring ?? null),
          () => saveFailed('forget'),
        )
        .catch(ignoreUnexpected);
    });
  }, [open, setPanel, unpair, engine, modeStore, openCode, saveFailed]);
  const cancel = useCallback(() => setPanel(null), [setPanel]);
  return { confirm, cancel };
}

/** Closes the sheet, and only the sheet: a panel that replaced it stays. */
const closeSheet = (open: HomePanel | null): HomePanel | null =>
  open?.kind === 'unpairConfirm' ? null : open;

/**
 * What a code's text turned out to be, for the tile that was tapped: an open, or a panel. Settles only once any check
 * and save have, so the scan guard covers both. The one path a scan's result and an opened link both take (Open in app,
 * spec 2026-11-25 §9): a link is a scan that arrives by another route.
 */
function useHandleRecognised(
  openOrCheck: OpenOrCheck,
  setPanel: SetPanel,
): (tapped: Mode, raw: string) => Promise<void> {
  const { clock, hosts, capabilities } = usePorts();
  const built = builtModes(capabilities);
  return useCallback(
    async (tapped: Mode, raw: string) => {
      const outcome = scanOutcome(tapped, recognise(raw, clock(), hosts), built);
      if (outcome.kind === 'open') return openOrCheck(outcome.code);
      setPanel(outcome);
    },
    [clock, hosts, built, openOrCheck, setPanel],
  );
}

/**
 * One scan's result: nothing, a reason on the status line, an open, or a
 * panel. Settles only once any check and save have, so the scan guard covers
 * both.
 */
function useHandleScan(
  handleRecognised: (tapped: Mode, raw: string) => Promise<void>,
  setStatusKey: SetStatusKey,
): HandleScan {
  return useCallback(
    async (tapped: Mode, result: ScanResult) => {
      if (result.outcome === 'cancelled') return;
      if (result.outcome === 'unavailable') return setStatusKey(SCANNER_MESSAGE[result.reason]);
      return handleRecognised(tapped, result.raw);
    },
    [handleRecognised, setStatusKey],
  );
}

/**
 * One scan at a time. A second native `startScan()` cancels the first, or
 * fails with status 204 (Task 8), so taps are ignored while the scanner is up
 * and while its code is being saved. The same flight holds the reopen gate off
 * the return from the scanner (I2). It ends on every outcome, a broken scanner
 * included, so Home can never be left with no way to scan.
 *
 * `tapTile` is a tile's tap: with a Match Day code saved, the Match Day tile
 * opens its day. `scanFrom` always scans: a panel's Scan again (review M3).
 */
function useTapTile(
  handle: HandleScan,
  setPanel: SetPanel,
  setStatusKey: SetStatusKey,
  openSavedDay: (saved: SavedCode, scan: () => Promise<void>) => Promise<void>,
): { tapTile: (mode: Mode) => void; scanFrom: (mode: Mode) => void } {
  const start = useScanFlight(handle, setPanel, setStatusKey, openSavedDay);
  const tapTile = useCallback((mode: Mode) => start(mode, true), [start]);
  const scanFrom = useCallback((mode: Mode) => start(mode, false), [start]);
  return { tapTile, scanFrom };
}

function useScanFlight(
  handle: HandleScan,
  setPanel: SetPanel,
  setStatusKey: SetStatusKey,
  openSavedDay: (saved: SavedCode, scan: () => Promise<void>) => Promise<void>,
): (mode: Mode, openDay: boolean) => void {
  const { modeStore, scanner, scanFlight, endedNotice } = usePorts();
  return useCallback(
    (mode: Mode, openDay: boolean) => {
      // Ready first: a tap on a loading store must not raise the flag.
      if (!isReady(modeStore)) return;
      if (!scanFlight.begin()) return;
      setPanel(null);
      setStatusKey(null);
      // A new scan clears the Stream ended card (spec §5).
      endedNotice.clear();
      modeStore.dismissNotices();
      const scan = () => scanSafely(scanner).then((result) => handle(mode, result));
      // S4 design §4: with a Match Day code saved, the tile opens its day, and scans only once the code has gone.
      const day = openDay && mode === 'matchday' ? savedDay(modeStore) : null;
      void (day === null ? scan() : openSavedDay(day, scan))
        .catch(ignoreUnexpected)
        .finally(() => scanFlight.end());
    },
    [modeStore, scanner, scanFlight, endedNotice, handle, setPanel, setStatusKey, openSavedDay],
  );
}

function savedDay(store: ModeStore): SavedCode | null {
  const snapshot = store.getSnapshot();
  return snapshot.status === 'ready' ? (snapshot.saved.codes.matchday ?? null) : null;
}

/**
 * A scanner that throws, synchronously or by rejecting, reads as one that
 * didn't open: the status line says so, and nothing is left unhandled.
 */
async function scanSafely(scanner: CodeScannerPort): Promise<ScanResult> {
  try {
    return await scanner.scan();
  } catch {
    return DID_NOT_OPEN;
  }
}

function useHomeView(
  snapshot: ModeStoreSnapshot,
  panel: HomePanel | null,
  statusKey: HomeNews | null,
  rows: readonly QueueRow[],
  finish: MatchFinish | null,
): HomeView {
  const { t } = useT();
  const { clock, capabilities } = usePorts();
  const format = useFormatTime();
  const formatDay = useFormatDay();
  const ready = snapshot.status === 'ready' ? snapshot : null;
  const stream = ready?.saved.codes.stream ?? null;
  // A stream code saved before (a restored backup) is never offered where Live Stream is not built.
  const offered = builtModes(capabilities).includes('stream');
  const continueCode = offered && stream !== null && !isExpired(stream, clock()) ? stream : null;
  // Never null for an expired panel, which would read "expired at ." (Task 10 carry).
  const panelTime = panel?.kind === 'expired' ? format(panel.at, null) : null;
  const continueCopy = useContinueCopy(continueCode);
  const match = ready?.saved.codes.scoring ?? null;
  const all = useMemo(() => scoringHome(match, rows, finish), [match, rows, finish]);
  const matchDayHint = useMatchDayHint(ready?.saved.codes.matchday ?? null, panel === null);
  const courts = useSendingCourts(rowsKey(rows));
  const { cards: sending, leftovers } = useMemo(() => sendingCards(courts, all), [courts, all]);
  const scoring = useMemo(() => ({ current: all.current, leftovers }), [all, leftovers]);
  const starting = useEngineSelector(selectStarting);
  return {
    statusText: statusText(ready, statusKey, t, { time: format, day: formatDay }),
    panel,
    panelTime,
    continueCode,
    continueCopy,
    scoring,
    sending,
    matchDayHint,
    starting,
  };
}

/**
 * The Continue card's words (amendment §2, Home), from the engine's status
 * and the held name as primitives (Task 23's selectors), so a 1 Hz snapshot
 * that changes none of them changes nothing.
 */
function useContinueCopy(code: SavedCode | null): ContinueCopy | null {
  const format = useFormatTime();
  const engine = useEngineSelector(selectEngineStatus);
  const pairing = useEngineSelector(selectStateKind) === 'pairing';
  const heldCode = useEngineSelector(selectHeldCode);
  const heldSlot = useEngineSelector(selectHeldSlot);
  const heldTag = useEngineSelector(selectHeldTokenTag);
  const heldLabel = useEngineSelector(selectLabel);
  const heldCourt = useEngineSelector(selectCourt);
  if (code === null) return null;
  const held = { code: heldCode, slot: heldSlot, tokenTag: heldTag };
  const validTill = code.expiresAt === null ? null : format(code.expiresAt, venueZone(code));
  return continueCard({ pairing, saved: code, engine, held, heldLabel, heldCourt, validTill });
}

/**
 * The unpair Home last named, per engine (review C5 m-11): kept across Home's
 * own remounts, as `useUnpair`'s clearings are, so a panel already shown or
 * closed does not come back when Home mounts again. Keyed by the engine, which
 * is built once with the ports, so a test's engine never meets another's.
 */
const named = new WeakMap<CaptureEnginePort, string>();

/**
 * PV31: native's next pair clears the unpair, and the memory with it, whether
 * Home is mounted or not (a scan pairs from /stream, with Home gone).
 */
function rememberNamed(engine: CaptureEnginePort, key: string): void {
  named.set(engine, key);
  const unsubscribe = engine.subscribe(() => {
    if (engine.getSnapshot().unpaired !== null) return;
    named.delete(engine);
    unsubscribe();
  });
}

/**
 * Amendment §2, Unpaired without asking: Home names why, once per unpair.
 * `unpaired` is a new object on every snapshot, so it is compared by value
 * (`selectUnpairedKey`); the one named is remembered (`rememberNamed`), so the
 * same code unpaired again after a pair says so again. A scan in flight keeps its "Checking code…" panel; the unpair
 * panel follows it on the next change.
 */
function useUnpairedPanel(panel: HomePanel | null, setPanel: SetPanel): void {
  const { engine } = usePorts();
  const key = useEngineSelector(selectUnpairedKey);
  // The same snapshot's reason, as its own primitive: no parse of the key, no cast.
  const reason = useEngineSelector(selectUnpairedReason);
  useEffect(() => {
    if (key === null || reason === null) return;
    if (key === named.get(engine) || panel?.kind === 'checking') return;
    rememberNamed(engine, key);
    // R6: the operator's own Forget needs no explanation; the code is forgotten by the follow, and Home just shows.
    if (reason === 'forgotten') return;
    setPanel({ kind: 'unpaired', tapped: 'stream', reason });
  }, [engine, key, reason, panel, setPanel]);
}

/**
 * What the one status line says, most important first (AGENTS §6: always
 * something true). A refused save outranks the notices by dismissing them.
 */
function statusText(
  ready: ReadyStore | null,
  news: HomeNews | null,
  t: Translator['t'],
  format: { time: FormatAt; day: FormatAt },
): string {
  const notice = ready?.notice ?? null;
  if (notice !== null) {
    const mode = t(MODE_NAME[notice.mode]);
    return t('reopen.expired', { mode, time: format.time(notice.expiredAt, notice.venueTz) });
  }
  if (ready?.dropped) return t('store.unreadable');
  if (news === null) return t('home.status.idle');
  // The refusal names no zone (MD-1's B2 shape), so the day is the phone's (spec decision 13).
  return typeof news === 'string' ? t(news) : t(news.key, { date: format.day(news.at, null) });
}

type FormatAt = (at: Date, zone: string | null) => string;

/**
 * The panel's buttons: open the code it named, scan again from the same tile
 * (a scan, even with a Match Day code saved), or close. Open closes the panel first, so a refused save replaces it. A
 * stream code opened here is checked like a scanned one. "Checking code…"
 * never closes (D27): the fetch's own deadline ends it.
 */
function usePanelActions(
  panel: HomePanel | null,
  scanFrom: (mode: Mode) => void,
  openOrCheck: OpenOrCheck,
  setPanel: SetPanel,
): Pick<HomeActions, 'scanAgain' | 'openFromPanel' | 'closePanel'> {
  const scanAgain = useCallback(() => {
    if (panel !== null) scanFrom(panel.tapped);
  }, [panel, scanFrom]);
  const openFromPanel = useCallback(
    (code: ModeCode) => {
      setPanel(null);
      void openOrCheck(code).catch(ignoreUnexpected);
    },
    [openOrCheck, setPanel],
  );
  const closePanel = useCallback(
    () => setPanel((open) => (open?.kind === 'checking' ? open : null)),
    [setPanel],
  );
  return { scanAgain, openFromPanel, closePanel };
}

/**
 * The Continue button: makes the code active, opens Live Stream, and pairs by
 * the identity rules (the same code paired is adopted). The card renders only
 * from a `ready` snapshot (R12).
 * Expiry is judged again on the press, against the current clock: a code that
 * ran out while Home sat open is expired the way the reopen gate does it, which
 * removes the card and says so on the status line.
 *
 * Ruling R21: an expired code the phone won't delete is still expired. The
 * store has already published the notice, which is the true message, so a
 * refused expiry raises no `store.saveFailed` — it is only recorded, and the
 * next launch expires it again.
 */
function useContinue(setStatusKey: SetStatusKey, saveFailed: SaveFailed): () => void {
  const { modeStore, navigation, clock, logger, endedNotice } = usePorts();
  const pair = usePairing();
  return useCallback(() => {
    const code = savedStream(modeStore);
    if (code === null) return;
    if (code.expiresAt !== null && isExpired(code, clock())) {
      const notice = {
        mode: 'stream' as const,
        expiredAt: code.expiresAt,
        venueTz: venueZone(code),
      };
      return void modeStore
        .expire(['stream'], notice)
        .catch(() => logger.warn('store.write-refused', { action: 'expire' }));
    }
    void modeStore
      .setActive('stream')
      .then(
        () => {
          setStatusKey(null);
          // D16 (F14 b): Continue re-pairs, so it is a new broadcast and the last one's card goes (spec §5).
          endedNotice.clear();
          navigation.go('stream');
          pair(code, 'new');
        },
        () => saveFailed('continue'),
      )
      .catch(ignoreUnexpected);
  }, [modeStore, navigation, clock, logger, endedNotice, pair, setStatusKey, saveFailed]);
}

/**
 * The Forget button: immediate, with no confirmation (spec §4). I1 (final
 * review, owner-visible): the code's pairing goes with it, paired or ended,
 * so nothing is left to reopen or go live on. The amendment (Identity rules
 * in JS): unpair first, and forget the code once the engine is Idle. If a
 * remote Go live raced the tap, the broadcast stands, the code is kept, and
 * the route rule shows /stream. A give-up (CD26) with the engine still not
 * Idle keeps the code too (`codeStays`, P4 review I1): the engine may yet arm,
 * and the card still offers Forget. A tap during the operator's start waits for
 * native's answer (`useUnpair`, Task 13 fix round 1). A refused forget keeps the code, with the engine
 * already Idle.
 */
function useForget(setStatusKey: SetStatusKey, saveFailed: SaveFailed): () => void {
  const { engine, modeStore, navigation } = usePorts();
  const unpair = useUnpair();
  return useCallback(() => {
    // C4b-I2: the code on the card when Forget was pressed. A code scanned
    // before the unpair ends is a new scan, which the forget leaves, and Home
    // does not follow it Home.
    const code = savedStream(modeStore);
    if (code === null) return;
    unpair('forget', (outcome) => {
      if (codeStays(outcome, engine)) return;
      void modeStore.forget(code).then(
        (forgot) => {
          if (!forgot) return;
          setStatusKey(null);
          navigation.go('home');
        },
        () => saveFailed('forget'),
      );
    });
  }, [engine, modeStore, navigation, setStatusKey, saveFailed, unpair]);
}

/**
 * Development and staging test builds only (`pasteCodeFor`): a pasted code goes where a Live Stream scan would,
 * under a scan flight of its own as Try again is, so a second press or a tile
 * tap cannot start a second check.
 */
function usePaste(handle: HandleScan): (raw: string) => void {
  const { pasteCode, scanFlight } = usePorts();
  return useCallback(
    (raw: string) => {
      if (!pasteCode || !scanFlight.begin()) return;
      void handle('stream', { outcome: 'scanned', raw })
        .catch(ignoreUnexpected)
        .finally(() => scanFlight.end());
    },
    [pasteCode, scanFlight, handle],
  );
}
