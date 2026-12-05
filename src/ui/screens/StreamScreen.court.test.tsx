import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import fr from '@/i18n/fr.json';
import { UNPAIR_GIVE_UP_MS } from '@/hooks/useUnpair';
import { STORE_KEYS } from '@/services/modeStore';
import { readRecord } from '../../../test/fakePorts';
import { layOut } from '../../../test/layOut';
import { renderViewfinder } from '../../../test/renderViewfinder';
import { refusingStore } from '../../../test/refusingStore';
import { encodeSavedCode } from '@/domain/mode/savedCode';
import { holdIntents } from '../../../test/holdIntents';
import { savedCourtCode } from '../../../test/fixtures/savedStream';

// Court stream (spec 2026-11-14 §6.2): the waiting screen on a court code. Copy is read from the dictionaries, the time
// from the made-up fixture: the `court-waiting` scene's next match starts at 2026-11-14 14:00Z, and Europe/London, the
// venue's and the phone's zone, is GMT in November, so it reads 14:00 with no zone named.
const NEXT_AT = 'Next: Example Town v Sample CC · 14:00';
// French sets a no-break space before a colon (the dictionaries' own rule), and `textContent` does not normalise it.
const NBSP = String.fromCodePoint(0x00a0);
const message = () => screen.getByTestId('strip-message').textContent;
const roundLine = () => screen.getByTestId('stage-line').textContent;

/** A court phone with nothing to warn about, waiting on the `court-waiting` scene. */
async function waiting(quiet = true) {
  const view = await renderViewfinder({}, { saved: savedCourtCode(), quiet });
  act(() => view.engine.scene('court-waiting'));
  return view;
}

describe('the court code’s waiting screen', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('names the court on the round line, and the next streamed match with its start on the message line', async () => {
    await waiting();
    expect(roundLine()).toBe('Court 2');
    expect(message()).toBe(NEXT_AT);
    expect(en['stream.status.courtNextAt']).toBe('Next: {label} · {time}');
  });

  it('draws no match label while the court waits, and draws it once the broadcast goes live', async () => {
    const view = await waiting();
    expect(screen.queryByTestId('match-label')).toBeNull();
    act(() => view.engine.scene('live'));
    expect(screen.getByTestId('match-label')).toBeTruthy();
    // The round line still names the court on air.
    expect(roundLine()).toBe('Court 2');
  });

  // P3 review m1, spec §6.2 "the camera half stays as today while waiting": no label row, so the picture is not sized
  // against the worst case (154 dp) that an unmeasured label stands for. 728 x 328 as laid out (N35): the camera half
  // is 418 x 328. Against 154 the box would be 309.3 x 174; with no label row (60 dp) it is the whole half, 418 x 235.125.
  it('sizes the picture for a strip with no label row, then for the label once the match is live', async () => {
    const view = await waiting();
    layOut(screen.getByTestId('camera-half'), { width: 418, height: 328 });
    const box = () => getComputedStyle(screen.getByTestId('camera-box'));
    expect([box().width, box().height]).toEqual(['418px', '235.125px']);
    act(() => view.engine.scene('live'));
    // On air, before the label is measured, the picture is sized against the worst case, as it always was (154 dp).
    expect(Number.parseFloat(box().height)).toBeCloseTo(174, 2);
    layOut(screen.getByTestId('match-label'), { width: 300, height: 44 });
    // A two-line label (44) reserves 110: 387.56 x 218, as it always did on air.
    expect(Number.parseFloat(box().height)).toBeCloseTo(218, 2);
    expect(Number.parseFloat(box().width)).toBeCloseTo(387.5555556, 2);
    // And back to waiting at the end of the match: the label row is gone again, and so is its reserve.
    act(() => view.engine.scene('court-waiting'));
    expect([box().width, box().height]).toEqual(['418px', '235.125px']);
  });

  // Four questions (2): an empty input, each in turn.
  it('says no streamed match yet with no next match', async () => {
    const view = await waiting();
    act(() => view.engine.setPairing({ next: null }));
    expect(message()).toBe(en['stream.status.courtNone']);
  });

  // Owner, 2026-12-04 ("2 Ok"): Go live by hand needs a streamed match to start. Four questions (2) and (4).
  describe('Go live with no streamed match', () => {
    const goLive = () => screen.getByRole('button', { name: /^Go live/ });
    const off = () => goLive().getAttribute('aria-disabled') === 'true';

    it('is off with no next match and no refusal, and on again when a match appears', async () => {
      const view = await waiting();
      expect(off()).toBe(false);
      act(() => view.engine.setPairing({ next: null }));
      expect(off()).toBe(true);
      expect(message()).toBe(en['stream.status.courtNone']);
      act(() => view.engine.scene('court-waiting'));
      expect(off()).toBe(false);
    });

    it('stays on when a stopped-by-hand match stands, though nothing is next', async () => {
      const view = await waiting();
      act(() => view.engine.setPairing({ next: null, autoRefusal: 'match_stopped' }));
      expect(off()).toBe(false);
    });

    it('stays on until the server has answered the pairing, since "no next" is then unknown, not absent', async () => {
      const view = await waiting();
      act(() => view.engine.setPairing({ label: '', next: null }));
      expect(off()).toBe(false);
    });

    it('is not touched on a fixture’s code', async () => {
      await renderViewfinder({}, { quiet: true });
      expect(off()).toBe(false);
    });
  });

  it('says the match with no start time when it has none', async () => {
    const view = await waiting();
    act(() =>
      view.engine.setPairing({ next: { label: 'Example Town v Sample CC', scheduledStart: null } }),
    );
    expect(message()).toBe('Next: Example Town v Sample CC');
  });

  it('says Automatic off when the phone’s automatic mode is off, and the Next line again when it is on', async () => {
    const view = await waiting();
    act(() => view.engine.send({ kind: 'setAutomatic', on: false }));
    expect(message()).toBe(en['stream.status.courtAutomaticOff']);
    act(() => view.engine.send({ kind: 'setAutomatic', on: true }));
    expect(message()).toBe(NEXT_AT);
  });

  it('says there is no destination before the Next line', async () => {
    const view = await waiting();
    act(() => view.engine.setPairing({ destinationName: null }));
    expect(message()).toBe(en['stream.status.waitingDestination']);
  });

  it('cuts a long next label by its width so the start time stays on the line', async () => {
    const view = await waiting();
    act(() =>
      view.engine.setPairing({
        next: {
          label: 'Example Town v Sample Cricket Club',
          scheduledStart: new Date('2026-11-14T14:00:00Z'),
        },
      }),
    );
    expect(message()).toBe('Next: Example Town v Sample Crick… · 14:00');
  });

  // P3 review m2: organisers type names in capitals, which draw half as wide again as the same letters in mixed case.
  it('cuts a label in capitals sooner than the same letters in mixed case, and keeps the time', async () => {
    const view = await waiting();
    const start = new Date('2026-11-14T14:00:00Z');
    act(() =>
      view.engine.setPairing({ next: { label: 'WOLVERHAMPTON WANDERERS', scheduledStart: start } }),
    );
    expect(message()).toBe('Next: WOLVERHAMPTON WANDER… · 14:00');
    act(() =>
      view.engine.setPairing({ next: { label: 'Wolverhampton Wanderers', scheduledStart: start } }),
    );
    expect(message()).toBe('Next: Wolverhampton Wanderers · 14:00');
  });

  // Review Focus 5, after an interruption: a match that ended normally gives way to the Next line all afternoon.
  it('shows the Next line, not "Match finished", after the organiser stopped the match', async () => {
    const view = await renderViewfinder({}, { saved: savedCourtCode(), quiet: true });
    act(() => view.engine.scene('paired-after-organiser-stop'));
    act(() =>
      view.engine.setPairing({
        next: {
          label: 'Example Town v Sample CC',
          scheduledStart: new Date('2026-11-14T14:00:00Z'),
        },
      }),
    );
    expect(view.engine.getSnapshot().lastEnd).toBe('stopped-by-organiser');
    expect(message()).toBe(NEXT_AT);
    expect(screen.queryByText(en['stream.status.stoppedOrganiser'])).toBeNull();
  });

  // Four questions (3): the beat's next match changes while the phone waits, and the line follows.
  it('follows a changed next match', async () => {
    const view = await waiting();
    act(() =>
      view.engine.setPairing({
        next: { label: 'C v D', scheduledStart: new Date('2026-11-14T15:30:00Z') },
      }),
    );
    expect(message()).toBe('Next: C v D · 15:30');
  });

  it('shows no court on a fixture code: its label and its waiting line are unchanged', async () => {
    await renderViewfinder({}, { quiet: true });
    expect(screen.getByTestId('match-label')).toBeTruthy();
    expect(screen.queryByTestId('stage-line')).toBeNull();
    expect(message()).toBe('Waiting for Go live · YouTube · Fake CC');
  });

  // Four questions (4): another language.
  it('reads in Spanish, French and Dutch', async () => {
    for (const [language, line] of [
      ['es', 'Siguiente: Example Town v Sample CC · 14:00'],
      ['fr', `Suivant${NBSP}: Example Town v Sample CC · 14:00`],
      ['nl', 'Volgende: Example Town v Sample CC · 14:00'],
    ] as const) {
      const view = await renderViewfinder(
        { deviceLanguages: [language] },
        { saved: savedCourtCode(), quiet: true },
      );
      act(() => view.engine.scene('court-waiting'));
      expect(message()).toBe(line);
      view.unmount();
    }
  });
});

// E2 (2026-11-17): the server refused the court's automatic start, and the waiting line says why instead of the Next
// line or "No streamed match yet". Copy is read from the dictionaries.
describe('a court whose automatic start the server refused', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('says why on the message line, each word in turn, and the Next line again once it clears', async () => {
    const view = await waiting();
    for (const [autoRefusal, key] of [
      ['no_destination', 'stream.status.courtRefusedDestination'],
      ['destination_in_use', 'stream.status.courtDestinationBusy'],
      ['competition_frozen', 'stream.status.courtFrozen'],
      ['unavailable', 'stream.status.courtStartRetrying'],
      ['no_credit', 'stream.status.refusedCredit'],
      ['not_entitled', 'stream.status.refusedEntitlement'],
    ] as const) {
      act(() => view.engine.setPairing({ autoRefusal }));
      expect(message(), autoRefusal).toBe(en[key]);
    }
    act(() => view.engine.setPairing({ autoRefusal: null }));
    expect(message()).toBe(NEXT_AT);
  });

  // An urgent refusal keeps the line over a caption; the retrying line is routine, so a caption beats it.
  it('keeps the line over Not charging for a refusal, and gives it to the caption while the server retries', async () => {
    const view = await waiting(false);
    act(() => view.engine.setPairing({ autoRefusal: 'destination_in_use' }));
    expect(message()).toBe(en['stream.status.courtDestinationBusy']);
    act(() => view.engine.setPairing({ autoRefusal: 'unavailable' }));
    expect(message()).toBe(en['stream.advisory.notCharging']);
  });

  it('reads in French', async () => {
    const view = await renderViewfinder(
      { deviceLanguages: ['fr'] },
      { saved: savedCourtCode(), quiet: true },
    );
    act(() => view.engine.scene('court-waiting'));
    act(() => view.engine.setPairing({ autoRefusal: 'no_destination' }));
    expect(message()).toBe(fr['stream.status.courtRefusedDestination']);
    expect(message()).toBe(`Destination à régler${NBSP}: voyez avec l'organisateur`);
  });
});

describe('a court phone on air', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('names the next match on the live line, and says Live with none', async () => {
    const view = await renderViewfinder({}, { saved: savedCourtCode(), quiet: true });
    act(() => view.engine.scene('live'));
    expect(message()).toBe(en['stream.status.live']);
    act(() => view.engine.setPairing({ next: { label: 'C v D', scheduledStart: null } }));
    expect(message()).toBe('Next: C v D');
  });

  it('gives the line to a caption: Not charging beats the Next line, which is routine', async () => {
    const view = await renderViewfinder({}, { saved: savedCourtCode() });
    act(() => view.engine.scene('live'));
    act(() => view.engine.setPairing({ next: { label: 'C v D', scheduledStart: null } }));
    expect(message()).toBe(en['stream.advisory.notCharging']);
    expect(screen.queryByText('Next: C v D')).toBeNull();
  });

  it('keeps an urgent line over the Next line', async () => {
    const view = await renderViewfinder({}, { saved: savedCourtCode() });
    act(() => view.engine.setPairing({ next: { label: 'C v D', scheduledStart: null } }));
    act(() => view.engine.scene('fell-back'));
    expect(message()).toBe(en['stream.status.fellBack']);
  });
});

// Court stream (spec 2026-11-14 §6.4, O5, O12): Exit via ⋯ on the waiting screen. Every name is read from the dictionaries.
describe('Exit on the court code’s waiting screen', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const more = () => screen.queryByRole('button', { name: en['stream.court.more'] });
  const leaveTitle = () => screen.queryByText('Leave Court 2?');
  const stay = () => screen.getByRole('button', { name: en['stream.court.stay'] });
  const leave = () => screen.getByRole('button', { name: en['stream.court.leave'] });
  const sent = (view: Awaited<ReturnType<typeof waiting>>, kind: string) =>
    view.engine.intents.filter((intent) => intent.kind === kind);
  const flush = () => act(() => vi.advanceTimersByTimeAsync(10));
  const hidden = () => screen.getByTestId('viewfinder').getAttribute('aria-hidden');

  it('shows a More button on a court code while it waits, and asks first when it is pressed', async () => {
    const view = await waiting();
    expect(more()).not.toBeNull();
    expect(leaveTitle()).toBeNull();
    fireEvent.click(more() as HTMLElement);
    expect(leaveTitle()).not.toBeNull();
    expect(screen.getByText(en['stream.court.leaveBody'])).toBeTruthy();
    // Nothing is sent to the engine by asking.
    expect(sent(view, 'unpair')).toEqual([]);
  });

  it('puts More last in the row of five', async () => {
    await waiting();
    const names = Array.from(
      screen.getByTestId('icon-row').querySelectorAll('[role="button"]'),
    ).map((button) => button.getAttribute('aria-label'));
    expect(names).toHaveLength(5);
    expect(names.at(-1)).toBe(en['stream.court.more']);
  });

  it('has no More on a fixture code, on air on a court code, or while arming', async () => {
    await renderViewfinder({}, { quiet: true });
    expect(more()).toBeNull();
    const view = await waiting();
    expect(more()).not.toBeNull();
    act(() => view.engine.hear({ word: 'go-live', cause: 'organiser' }));
    expect(view.engine.getSnapshot().state.kind).not.toBe('paired');
    expect(more()).toBeNull();
    act(() => view.engine.scene('live'));
    expect(more()).toBeNull();
  });

  it('Stay closes the question and sends nothing to the engine', async () => {
    const view = await waiting();
    fireEvent.click(more() as HTMLElement);
    fireEvent.click(stay());
    expect(leaveTitle()).toBeNull();
    expect(view.engine.intents.map((intent) => intent.kind)).toEqual(['pair']);
    expect(view.navigation.current()).toBe('stream');
  });

  it('Back means Stay while it is open', async () => {
    const view = await waiting();
    fireEvent.click(more() as HTMLElement);
    let handled = false;
    act(() => {
      handled = view.back.press();
    });
    expect(handled).toBe(true);
    expect(leaveTitle()).toBeNull();
    expect(view.navigation.current()).toBe('stream');
  });

  it('Leave unpairs, forgets the saved code, then goes Home; a second press sends one unpair', async () => {
    const view = await waiting();
    fireEvent.click(more() as HTMLElement);
    fireEvent.click(leave());
    await flush();
    expect(sent(view, 'unpair')).toHaveLength(1);
    expect(view.kv.entries.has(STORE_KEYS.code('stream'))).toBe(false);
    expect(view.navigation.current()).toBe('home');
  });

  // P4 review I1: native ignores an unpair while the operator's start is in flight (Pairings.kt), so Leave gives up at
  // 5 s with the engine still paired. The code and the screen stay, Exit with them, and a start that is then accepted
  // arms with its code; a second Leave tries again.
  it('keeps the code and the screen when native never answers the unpair, so an accepted start arms with its code', async () => {
    const view = await waiting();
    const native = holdIntents(view.engine, ['unpair']);
    fireEvent.click(more() as HTMLElement);
    fireEvent.click(leave());
    await flush();
    await act(() => vi.advanceTimersByTimeAsync(UNPAIR_GIVE_UP_MS));
    expect(readRecord(view.record).map((line) => line.event)).toContain('unpair.gave-up');
    expect(view.kv.entries.has(STORE_KEYS.code('stream'))).toBe(true);
    expect(view.navigation.current()).toBe('stream');
    expect(more()).not.toBeNull();
    // One more Leave: a second unpair, since this clearing is a new one.
    fireEvent.click(more() as HTMLElement);
    fireEvent.click(leave());
    await flush();
    expect(native.held()).toEqual(['unpair', 'unpair']);
    // The start is accepted before that one gives up: the broadcast arms, with its code, on this screen.
    act(() => view.engine.hear({ word: 'go-live', cause: 'organiser' }));
    await act(() => vi.advanceTimersByTimeAsync(UNPAIR_GIVE_UP_MS));
    expect(view.engine.getSnapshot().state.kind).not.toBe('paired');
    expect(view.engine.getSnapshot().state.kind).not.toBe('idle');
    expect(view.kv.entries.has(STORE_KEYS.code('stream'))).toBe(true);
    expect(view.navigation.current()).toBe('stream');
  });

  // Whole-branch review I2: Back during a Leave native has not answered is a leave of the screen, which would end the
  // clearing as `left` and forget the code while native stays paired (its start perhaps in flight). Back is swallowed
  // until the clearing ends, so the 5 s give-up keeps the code and the screen.
  it('ignores Back while a Leave is under way, so a start accepted meanwhile still arms with its code', async () => {
    const view = await waiting();
    const native = holdIntents(view.engine, ['unpair']);
    fireEvent.click(more() as HTMLElement);
    fireEvent.click(leave());
    await flush();
    expect(native.held()).toEqual(['unpair']);
    let handled = false;
    act(() => {
      handled = view.back.press();
    });
    expect(handled).toBe(true);
    expect(view.navigation.current()).toBe('stream');
    expect(view.kv.entries.has(STORE_KEYS.code('stream'))).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(UNPAIR_GIVE_UP_MS));
    act(() => view.engine.hear({ word: 'go-live', cause: 'organiser' }));
    await flush();
    expect(view.kv.entries.has(STORE_KEYS.code('stream'))).toBe(true);
    expect(view.navigation.current()).toBe('stream');
  });

  it('lets Back leave again once the Leave has given up, keeping the code', async () => {
    const view = await waiting();
    holdIntents(view.engine, ['unpair']);
    fireEvent.click(more() as HTMLElement);
    fireEvent.click(leave());
    await flush();
    await act(() => vi.advanceTimersByTimeAsync(UNPAIR_GIVE_UP_MS));
    act(() => {
      view.back.press();
    });
    await flush();
    expect(view.navigation.current()).toBe('home');
    expect(view.kv.entries.has(STORE_KEYS.code('stream'))).toBe(true);
  });

  // Review Focus 4: a remote Go live arrives while the Leave sheet is open.
  it('closes the Leave sheet when the engine arms, and never unpairs', async () => {
    const view = await waiting();
    fireEvent.click(more() as HTMLElement);
    expect(leaveTitle()).not.toBeNull();
    act(() => view.engine.hear({ word: 'go-live', cause: 'organiser' }));
    expect(leaveTitle()).toBeNull();
    expect(sent(view, 'unpair')).toEqual([]);
    await flush();
    expect(sent(view, 'unpair')).toEqual([]);
    expect(view.navigation.current()).toBe('stream');
  });

  it('hides the halves from a screen reader while the sheet is open, and shows them once it closes', async () => {
    await waiting();
    const halves = () => screen.getByTestId('viewfinder');
    expect(halves().getAttribute('aria-hidden')).not.toBe('true');
    fireEvent.click(more() as HTMLElement);
    expect(hidden()).toBe('true');
    fireEvent.click(stay());
    expect(hidden()).not.toBe('true');
  });

  describe('a refused forget', () => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    beforeEach(() => {
      rejections.length = 0;
      process.on('unhandledRejection', onRejection);
    });
    afterEach(() => process.off('unhandledRejection', onRejection));

    it('says so in the record and on Home, and goes Home with the code kept', async () => {
      const seed = {
        [STORE_KEYS.active]: 'stream',
        [STORE_KEYS.code('stream')]: encodeSavedCode(savedCourtCode()),
      };
      const modeStore = refusingStore(seed, (key) => key === STORE_KEYS.code('stream'));
      const view = await renderViewfinder(
        { modeStore, kvSeed: {} },
        { saved: savedCourtCode(), quiet: true },
      );
      act(() => view.engine.scene('court-waiting'));
      fireEvent.click(more() as HTMLElement);
      fireEvent.click(leave());
      await flush();
      await act(() => vi.advanceTimersByTimeAsync(UNPAIR_GIVE_UP_MS));
      expect(
        readRecord(view.record).filter((line) => line.event === 'store.write-refused'),
      ).toEqual([expect.objectContaining({ level: 'warn', fields: { action: 'court-leave' } })]);
      // Never silent (S0 R19): Home is told, and its card still offers Forget for the code the phone kept.
      expect(view.ports.homeNews.peek()).toBe('store.saveFailed');
      expect(en['store.saveFailed']).toBe("Couldn't save on this phone. Try again.");
      expect(view.navigation.current()).toBe('home');
      const snapshot = modeStore.getSnapshot();
      expect(snapshot.status === 'ready' && snapshot.saved.codes.stream !== undefined).toBe(true);
      expect(rejections).toEqual([]);
    });
  });

  it('reads in French', async () => {
    const view = await renderViewfinder(
      { deviceLanguages: ['fr'] },
      { saved: savedCourtCode(), quiet: true },
    );
    act(() => view.engine.scene('court-waiting'));
    fireEvent.click(screen.getByRole('button', { name: fr['stream.court.more'] }));
    expect(screen.getByText('Quitter Court 2 ?')).toBeTruthy();
  });
});
