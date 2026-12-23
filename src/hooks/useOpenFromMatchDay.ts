import { useCallback, useEffect, useRef } from 'react';
import type { Row } from '@/domain/matchday/matchDay';
import { dayCodeOf, type SavedDayCode } from '@/domain/mode/dayCode';
import { recognise } from '@/domain/mode/recognise';
import type { KeptLink } from '@/hooks/scoringOpen';
import { keepScoringLink } from '@/hooks/scoringOpen';
import { usePorts, type Ports } from '@/hooks/usePorts';
import type { MessageKey } from '@/i18n/messages';
import { readScoringLink } from '@/services/scoringLinkStore';
import type { PortAnswer } from '@/services/matchDayPort';
import type { MatchDayStore } from '@/services/matchDayStore';
import type { OpenAnswer } from '@/domain/matchday/openWire';

/** What the list does with the answer: say one line on it (null clears the last), or read the day again. */
export type OpenSink = {
  readonly say: (line: MessageKey | null) => void;
  readonly refresh: () => void;
};

type Opening = {
  readonly row: Row;
  readonly courtName: string;
  readonly code: SavedDayCode;
  /**
   * False once Exit has run since this open began (final review M1), or its list has gone: the open then writes nothing
   * and goes nowhere.
   */
  readonly live: () => boolean;
};

/**
 * How many times Exit has run on this day's store: an open begun under one count is cancelled when it moves, whichever
 * root began it.
 */
const exits = new WeakMap<MatchDayStore, number>();
const exitsOf = (ports: Ports): number => exits.get(ports.matchDayStore) ?? 0;

/**
 * Exit has begun (final review M1): every open in flight is cancelled. Its late answer keeps no link, notes no match,
 * records no `matchday.open` and never navigates; a part it already wrote is taken back. An open begun after is not.
 */
export function cancelOpens(ports: Ports): void {
  exits.set(ports.matchDayStore, exitsOf(ports) + 1);
}

/**
 * A tap on a Match Day row (S4 design §6; MD-2 Task 5): ask the server for the match's scoring link through the day
 * code, keep it exactly as a scan of the match's own code does (`keepScoringLink`, the link first), note the match as
 * opened by Match Day and as the one open, and go to the pad. The active mode stays Match Day.
 *
 * - A link opens it. A `finished` answer carries no link, so it opens only a match whose link this phone already holds
 *   (view only, from the ledger it has); with none there is nothing to open and the record says so.
 * - MD_OUT_OF_SCOPE says "This match isn't on your courts" on the list and goes nowhere. Any other refusal, or the
 *   match gone, is the code's or the day's: the list reads the day again, which forgets what has ended and goes Home.
 * - Offline opens a link already stored, else says "Offline" on the list.
 *
 * A second tap while one is out is ignored. The port never rejects, and one that does is read as offline and recorded.
 * Exit cancels an open in flight (`cancelOpens`), and so does the list going while it is out: Android may replace the
 * root (a font size), whose router is then dead, and an open match the next root never showed must not be set.
 */
export function useOpenFromMatchDay(
  sink: OpenSink,
): (row: Row, courtName: string) => Promise<void> {
  const ports = usePorts();
  const flying = useRef(false);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const { say, refresh } = sink;
  return useCallback(
    async (row, courtName) => {
      if (flying.current) return;
      flying.current = true;
      try {
        say(null);
        const code = savedDayCode(ports);
        if (code === null) {
          // No day code this build can address (none saved, or its host changed): said, never a tap that does nothing.
          ports.logger.warn('matchday.open-no-code');
          return say('matchday.cantOpen');
        }
        const begun = exitsOf(ports);
        const live = (): boolean => shown.current && exitsOf(ports) === begun;
        const answer = await askOpen(ports, code, row.fixtureId);
        if (!live()) return ports.logger.info('matchday.open-cancelled');
        await settle(ports, { row, courtName, code, live }, answer, { say, refresh });
      } catch {
        ports.logger.warn('matchday.open-failed');
        say('store.saveFailed');
      } finally {
        flying.current = false;
      }
    },
    [ports, say, refresh],
  );
}

/** The saved day code, as this build can address it; none when none is saved. */
export function savedDayCode(ports: Ports): SavedDayCode | null {
  const snapshot = ports.modeStore.getSnapshot();
  const saved = snapshot.status === 'ready' ? snapshot.saved.codes.matchday : undefined;
  return saved === undefined ? null : dayCodeOf(saved.raw, ports.hosts);
}

const OFFLINE: PortAnswer<OpenAnswer> = { ok: false, offline: true };

async function askOpen(
  ports: Ports,
  code: SavedDayCode,
  fixtureId: string,
): Promise<PortAnswer<OpenAnswer>> {
  try {
    return await ports.matchDay.open(code, fixtureId);
  } catch {
    ports.logger.warn('matchday.open-threw');
    return OFFLINE;
  }
}

async function settle(
  ports: Ports,
  opening: Opening,
  answer: PortAnswer<OpenAnswer>,
  sink: OpenSink,
): Promise<void> {
  if (answer.ok) {
    const { value } = answer;
    if (value.kind === 'refused') return sink.say('matchday.outOfScope');
    if (value.kind === 'link') return openLink(ports, opening, value, sink);
    return openStored(ports, opening, sink, 'matchday.open-finished-no-link');
  }
  if ('offline' in answer) return openStored(ports, opening, sink, null, 'matchday.offlineOpen');
  // A refusal of the code itself (ended, withdrawn, not open yet) or a match that is gone: the day decides.
  sink.refresh();
}

/** The match's own link, kept as a scan's is; then the match is the one open and the pad shows. */
async function openLink(
  ports: Ports,
  { row, courtName, live }: Opening,
  link: Extract<OpenAnswer, { kind: 'link' }>,
  sink: OpenSink,
): Promise<void> {
  const scanned = recognise(link.url, ports.clock(), ports.hosts);
  if (scanned.outcome !== 'code' || scanned.code.mode !== 'scoring') {
    ports.logger.warn('matchday.open-foreign-link');
    return sink.say('matchday.cantOpen');
  }
  let kept: KeptLink | null = null;
  try {
    kept = await keepScoringLink(ports, scanned.code.token, {
      kind: 'scan',
      match: { fixtureId: row.fixtureId, label: '' },
      sportKey: link.sportKey,
    });
    const entering = live();
    if (entering) await enter(ports, row.fixtureId, courtName);
    if (!live()) {
      if (entering) await takeBack(ports, row.fixtureId);
      await undoLink(ports, kept);
      return ports.logger.info('matchday.open-cancelled');
    }
  } catch {
    // The link kept for a match that did not open is taken away again, as a refused scan's is.
    await undoLink(ports, kept);
    return sink.say('store.saveFailed');
  } finally {
    kept?.release();
  }
  opened(ports, link.sportKey);
}

const undoLink = (ports: Ports, kept: KeptLink | null): Promise<void> =>
  kept === null
    ? Promise.resolve()
    : kept.undo().catch(() => ports.logger.warn('scoring.orphan-link-kept', {}));

/**
 * An open cancelled after it noted the match (Exit landed meanwhile): the open match goes again, so Exit's clearing
 * stands whichever landed first. The note stays: the match is Match Day's like any other it opened, and the hub lets go
 * of it with the rest once the day is gone (`letGoOfOpened`), so a link Exit could not take is never left unnamed. A
 * refusal is recorded.
 */
async function takeBack(ports: Ports, fixtureId: string): Promise<void> {
  try {
    if (ports.matchDayStore.openMatch()?.fixtureId === fixtureId)
      await ports.matchDayStore.clearOpen();
  } catch {
    ports.logger.warn('matchday.open-cancel-refused');
  }
}

/**
 * A link already held for the match (offline, or a finished match): the pad opens from it. With none, `silent` is the
 * record's line for a state the list has no words for, or `line` is what the list says.
 */
async function openStored(
  ports: Ports,
  { row, courtName, live }: Opening,
  sink: OpenSink,
  silent: string | null,
  line: MessageKey | null = null,
): Promise<void> {
  const stored = await readScoringLink(ports.kv, row.fixtureId, ports.hosts[0] ?? '');
  if (stored.kind !== 'link') {
    if (silent !== null) ports.logger.warn(silent);
    if (line !== null) sink.say(line);
    return;
  }
  const entering = live();
  try {
    if (entering) await enter(ports, row.fixtureId, courtName);
  } catch {
    return sink.say('store.saveFailed');
  }
  if (!live()) {
    if (entering) await takeBack(ports, row.fixtureId);
    return ports.logger.info('matchday.open-cancelled');
  }
  opened(ports, stored.sportKey);
}

/** Match Day holds the match (the hub's sweep spares it) and it is the one open, before anything shows it. */
async function enter(ports: Ports, fixtureId: string, courtName: string): Promise<void> {
  await ports.matchDayStore.addOpened(fixtureId);
  await ports.matchDayStore.setOpen({ fixtureId, courtName });
}

/**
 * The open stands: the record gets one line, `matchday.open {kind}`, the match's sport (a closed word, `kind` is on the
 * scrub allow-list and `sport` is not: it would read "***"), never the fixture, the link or the token; the pad shows.
 */
function opened(ports: Ports, sportKey: string): void {
  ports.logger.info('matchday.open', { kind: sportKey });
  ports.navigation.go('scoring');
}
