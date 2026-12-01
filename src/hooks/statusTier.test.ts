import { describe, expect, it } from 'vitest';
import { columnLineKey, LINE_TIER, type LineKey, type StatusKey } from '@/hooks/statusKey';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';

// Owner ruling, 2026-10-08 (coordinator): the strip's one message line has TWO tiers. Tier 1, URGENT, always wins the
// line: any status that needs action or reports a failure, that is refusals, a stopped or ended stream, a silent
// engine, trouble and degraded reasons, a blocked start, and Back's "hold Stop" line. Tier 2, ROUTINE: plain progress
// ("Live. Sound and picture going out.", "Waiting for Go live"). An advisory caption beats only a ROUTINE line.
//
// The expected tiers are written out here from that rule, key by key, and NOT read from the table under test.
// Every status key is in exactly one list, so a new key in the dictionary reds this file until somebody chooses.
const ROUTINE: readonly LineKey[] = [
  'stream.status.starting', // the camera is opening
  'stream.status.pairing', // pairing is under way
  'stream.status.waitingGoLive', // ready, nothing to do but go live
  'stream.status.goingLiveOrganiser', // going live, started by the organiser
  'stream.status.goingLiveMatch', // going live, the match has started
  'stream.status.rejoining', // rejoining the live stream
  'stream.status.connecting', // opening the link
  'stream.status.live', // live, sound and picture going out
  // Court stream (spec 2026-11-14 §6.2): a court phone between matches, waiting like Waiting for Go live.
  'stream.status.courtNextAt', // the next streamed match and its start
  'stream.status.courtNext', // the next streamed match, no start yet
  'stream.status.courtNone', // no streamed match yet
  'stream.status.courtAutomaticOff', // automatic is off: nothing will go live by itself
  // Owner, 2026-12-01 (R-VQTS): the start was refused for no match in play, and the server starts it by itself.
  'stream.status.courtWaitingForMatch', // waiting for the match to start
  // E2 (2026-11-17): the server's automatic start failed for a passing reason and it retries every 60 s by itself.
  'stream.status.courtStartRetrying', // can't start yet, retrying
  // Owner, 2026-11-25: the phone's own last session still ends on the server; native asks once more by itself.
  'stream.status.startDraining', // getting ready, going live shortly
  // Owner, 2026-11-26: the upload is connected and the viewers' picture is being confirmed; nobody needs to act yet.
  'stream.status.viewersPending', // connected, getting viewers' picture ready
  // Stall fix C (R-S1, owner 2026-11-30): Cloudflare is behind on a clean upload, and the phone waits it out, up to 3
  // minutes, then restarts once (owner, 2026-12-01). Nothing is lost while it waits and nobody can act on it.
  // Progress, said in caution orange.
  'stream.status.viewersDelayed', // viewers' picture is delayed
];

const URGENT: readonly LineKey[] = [
  // Needs somebody to act: the organiser must pick a destination.
  'stream.status.waitingDestination',
  // Refusals and a start that failed or cannot reach Seazn.
  'stream.status.refusedDestination',
  'stream.status.refusedCredit',
  'stream.status.refusedEntitlement',
  // Court stream (capture-start.v1's 409 no_match): the court has no streamed match in play; nothing will go live until one is.
  'stream.status.refusedNoMatch',
  'stream.status.refusedUnknown',
  'stream.status.startFailed',
  'stream.status.startRetrying',
  // E2 (2026-11-17): the server refused the court's automatic start, and nothing goes live until the organiser acts.
  'stream.status.courtRefusedDestination',
  'stream.status.courtDestinationBusy',
  'stream.status.courtFrozen',
  // N46 (court device check, 2026-11-19): the match was stopped by hand, and nothing starts it until a person does.
  'stream.status.courtMatchStopped',
  // The phone is not ready: the operator has to do something.
  'stream.status.notReadyCamera',
  'stream.status.notReadySound',
  'stream.status.notReadyNetwork',
  'stream.status.notReadyHeld',
  // Trouble and degraded reasons, on air.
  'stream.status.fellBack',
  'stream.status.weakSignal',
  'stream.status.notDelivered',
  'stream.status.cameraTaken',
  'stream.status.cameraInUse',
  'stream.status.cameraReopening',
  'stream.status.micSilenced',
  'stream.status.holding',
  'stream.status.holdingStalled',
  'stream.status.holdingNotDelivered',
  'stream.status.rejoinRetrying',
  'stream.status.engineSilent',
  // Stage A task 4: the score drawn into the video is stale or cannot be drawn; the operator should know.
  'stream.status.scoreStale',
  'stream.status.scoreUnavailable',
  // Owner, 2026-11-26: 60 s on air and nothing confirms the viewers' picture: the operator should check the match page.
  'stream.status.viewersUnconfirmed',
  // A stopped or ended stream: stopped, and how it ended.
  'stream.status.stoppedOrganiser',
  'stream.status.stoppedMatch',
  'stream.status.stoppedHoldWindow',
  'stream.status.stoppedNoSignal',
  'stream.status.stoppedMaxDuration',
  'stream.status.stoppedRefused',
  'stream.status.stoppedPhoneLost',
  'stream.status.stoppedBySeazn',
  'stream.status.stopped',
  'stream.status.endedOperator',
  'stream.status.endedFatal',
  // Back's refusal over a calm line.
  'stream.leaveOnAir',
];

const isLineKey = (key: string) => key.startsWith('stream.status.') || key === 'stream.leaveOnAir';
const dictionaryKeys = (dictionary: Record<string, string>) =>
  Object.keys(dictionary).filter(isLineKey).sort();

describe('the strip’s two tiers of line (owner ruling, 2026-10-08)', () => {
  it('chooses a tier for every status key in every language, and for nothing else (exhaustive over the keys)', () => {
    const chosen = [...ROUTINE, ...URGENT].sort();
    // No key is on both lists, and none twice.
    expect(new Set(chosen).size).toBe(chosen.length);
    for (const [lang, dictionary] of [
      ['en', en],
      ['es', es],
      ['fr', fr],
      ['nl', nl],
    ] as const) {
      expect(dictionaryKeys(dictionary), lang).toEqual(chosen);
    }
    // Anti-vacuity: the lists are the whole copy, 59 status keys and Back's line.
    expect(chosen).toHaveLength(60);
    expect(ROUTINE).toHaveLength(17);
    expect(URGENT).toHaveLength(43);
    // And the table has an entry for exactly those keys.
    expect(Object.keys(LINE_TIER).sort()).toEqual(chosen);
  });

  it.each([
    ['routine', ROUTINE],
    ['urgent', URGENT],
  ] as const)('puts every key of the %s list in that tier', (tier, keys) => {
    let checked = 0;
    for (const key of keys) {
      expect({ key, tier: LINE_TIER[key] }).toEqual({ key, tier });
      checked += 1;
    }
    expect(checked).toBe(keys.length);
    expect(checked).toBeGreaterThan(0);
  });

  it('makes Back’s line urgent: it replaces a calm line, and then beats every caption', () => {
    const calm: StatusKey = 'stream.status.live';
    expect(LINE_TIER[calm]).toBe('routine');
    const refused = columnLineKey(calm, true);
    expect(refused).toBe('stream.leaveOnAir');
    expect(LINE_TIER[refused]).toBe('urgent');
    // Not refused: the status line itself, and its own tier.
    expect(LINE_TIER[columnLineKey(calm, false)]).toBe('routine');
  });
});
