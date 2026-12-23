import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionState } from '@/domain/session/SessionState';
import { createNativeCaptureEngine } from '@/engine/nativeCaptureEngine';
import { FakeNativeModule } from '@/engine/testing/FakeNativeModule';
import { vectorWire } from '@/engine/wire/vectorWire';
import { selectAudioLevel, selectStateKind } from '@/hooks/engineSelectors';
import { useEngineSelector } from '@/hooks/useCaptureEngine';
import { noteLanguage, resetLastLanguage } from '@/hooks/lastLanguage';
import { STORE_KEYS } from '@/services/modeStore';
import { RootBoundary } from '@/ui/components/RootBoundary';
import { createFakePorts, readRecord, TEST_NOW, type FakePorts } from '../../../test/fakePorts';
import { captureRaw, epochSeconds } from '../../../test/fixtures/wire';
import { pressIn, pressOut } from '../../../test/press';
import {
  backgroundAndBack,
  flush,
  intentKinds,
  launchApp,
  scanFromHome,
} from '../../../test/routedApp';

vi.mock('react-native-safe-area-context', () => import('../../../test/safeArea'));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));

function Boom(): ReactElement {
  throw new Error('render failed at fake-token-0001');
}

function Fine(): null {
  return null;
}

const MAY_BE_LIVE = 'The broadcast may still be live. Try again to get back to Stop.';
const SCORES_SAVED = 'Your scores are saved. Try again to carry on.';
const GO_LIVE = 'Go live. Press and hold for 3 seconds.';
const STOP = 'Hold to stop and unpair';

/** Holds an action for its 3 s, as the operator does. */
async function hold(name: string) {
  const button = screen.getByRole('button', { name });
  pressIn(button);
  await flush(3050);
  pressOut(button);
  await flush(1100);
}

/** A part of the app that crashes on its next render while `on`; it re-renders on every state change. */
const crash = { on: false };
function HudPart(): null {
  const kind = useEngineSelector(selectStateKind);
  if (crash.on) throw new Error(`render failed while ${kind}`);
  return null;
}

/** The same, re-rendered by the sound level: a crash while paired, with no change of state. */
function MeterPart(): null {
  const level = useEngineSelector(selectAudioLevel);
  if (crash.on) throw new Error(`render failed at ${level}`);
  return null;
}

/**
 * M4 (final review): a render crash outside the preview's own boundary
 * replaced the whole app, LIVE plate and Stop with it, while native kept
 * publishing, and the record never heard of it.
 */
describe('RootBoundary', () => {
  // React reports every caught render error on console.error; keep the run quiet.
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Each test starts as a cold launch: no language resolved yet (P1).
    resetLastLanguage();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records the crash, with no message text, and lifts the splash (R15)', () => {
    const fakes = createFakePorts();
    render(
      <RootBoundary ports={fakes.ports}>
        <Boom />
      </RootBoundary>,
    );
    const crashes = readRecord(fakes.record).map(({ level, event, fields }) => ({
      level,
      event,
      fields,
    }));
    expect(crashes).toEqual([{ level: 'error', event: 'ui.crash', fields: {} }]);
    expect(fakes.record.lines().join('')).not.toContain('render failed');
    expect(fakes.splash.hides).toBe(1);
  });

  // The crash path itself may meet what broke the app: neither part may take the screen, or the other part, with it.
  it.each<[string, (fakes: FakePorts) => void, { hides: number; events: string[] }]>([
    [
      'a splash that throws',
      (fakes) =>
        vi.spyOn(fakes.ports.splash, 'hide').mockImplementation(() => {
          throw new Error('no splash');
        }),
      { hides: 0, events: ['ui.crash'] },
    ],
    [
      'a logger that throws',
      (fakes) =>
        vi.spyOn(fakes.ports.logger, 'error').mockImplementation(() => {
          throw new Error('no record');
        }),
      { hides: 1, events: [] },
    ],
  ])('%s leaves the crash screen up and does the rest', (_what, breaks, left) => {
    const fakes = createFakePorts();
    breaks(fakes);
    render(
      <RootBoundary ports={fakes.ports}>
        <Boom />
      </RootBoundary>,
    );
    expect(screen.getByText('Something broke')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(fakes.splash.hides).toBe(left.hides);
    expect(readRecord(fakes.record).map((line) => line.event)).toEqual(left.events);
  });

  it('says the scores are saved, offers Try again, and nothing of the error', () => {
    const fakes = createFakePorts();
    const view = render(
      <RootBoundary ports={fakes.ports}>
        <Boom />
      </RootBoundary>,
    );
    expect(view.container.textContent).toBe(`Something broke${SCORES_SAVED}Try again`);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  // On the phone (2026-12-23) the heading was half under the status bar.
  it('keeps clear of the system bars on every side', () => {
    const view = render(
      <RootBoundary ports={createFakePorts().ports}>
        <Boom />
      </RootBoundary>,
    );
    const frame = screen.getByTestId('safe-area');
    expect(frame.dataset.edges).toBe('top right bottom left');
    expect(frame.textContent).toBe(view.container.textContent);
  });

  it('shows a developer the error too, with `details`', () => {
    const fakes = createFakePorts();
    render(
      <RootBoundary ports={fakes.ports} details>
        <Boom />
      </RootBoundary>,
    );
    expect(screen.getByText('render failed at fake-token-0001')).toBeTruthy();
    expect(fakes.record.lines().join('')).not.toContain('render failed');
  });

  describe('which line it says', () => {
    /** The app crashes with the engine in `state`, which the boundary did not see it mount in. */
    function crashIn(state: SessionState): FakePorts {
      const fakes = createFakePorts();
      const view = (child: ReactElement) => (
        <RootBoundary ports={fakes.ports}>{child}</RootBoundary>
      );
      const { rerender } = render(view(<Fine />));
      act(() => fakes.engine.forceState(state));
      rerender(view(<Boom />));
      return fakes;
    }
    const AT = TEST_NOW.getTime();

    it.each<[SessionState['kind'], SessionState]>([
      ['arming', { kind: 'arming', cause: 'operator', retrying: false }],
      ['armed', { kind: 'armed', cause: 'organiser', notReady: null }],
      ['connecting', { kind: 'connecting', transport: 'srt' }],
      ['publishing', { kind: 'publishing', transport: 'srt', sinceEpochMs: AT }],
    ])('%s: the broadcast may still be live', (_kind, state) => {
      crashIn(state);
      expect(screen.getByText(MAY_BE_LIVE)).toBeTruthy();
      expect(screen.queryByText(SCORES_SAVED)).toBeNull();
    });

    it.each<[SessionState['kind'], SessionState]>([
      ['idle', { kind: 'idle' }],
      ['pairing', { kind: 'pairing' }],
      ['paired', { kind: 'paired' }],
      ['ended', { kind: 'ended', reason: 'operator-stopped', durationMs: 60_000 }],
    ])('%s holds no broadcast: the scores are saved', (_kind, state) => {
      crashIn(state);
      expect(screen.getByText(SCORES_SAVED)).toBeTruthy();
      expect(screen.queryByText(MAY_BE_LIVE)).toBeNull();
    });

    // Native publishes through a crash (AGENTS §2), and the organiser may start it while the screen is up (A2).
    it('follows the broadcast while the crash screen is up, with no Try again', () => {
      const fakes = crashIn({ kind: 'paired' });
      expect(screen.getByText(SCORES_SAVED)).toBeTruthy();
      act(() => fakes.engine.forceState({ kind: 'arming', cause: 'organiser', retrying: false }));
      expect(screen.getByText(MAY_BE_LIVE)).toBeTruthy();
      expect(screen.queryByText(SCORES_SAVED)).toBeNull();
      act(() =>
        fakes.engine.forceState({ kind: 'ended', reason: 'operator-stopped', durationMs: 60_000 }),
      );
      expect(screen.getByText(SCORES_SAVED)).toBeTruthy();
      expect(screen.queryByText(MAY_BE_LIVE)).toBeNull();
    });

    // What the real adapter gives with nothing readable from native: idle at rest, never reported.
    it.each([
      ['has said nothing', null],
      ['has said nothing that reads', { state: { kind: 'exploded' } }],
    ])('is the broadcast’s while native %s, until it does', (_why, current) => {
      const native = new FakeNativeModule({ current });
      const engine = createNativeCaptureEngine(native, {
        onRecordLine: () => undefined,
        onRecordPins: () => undefined,
      });
      const { ports } = createFakePorts();
      render(
        <RootBoundary ports={{ ...ports, engine }}>
          <Boom />
        </RootBoundary>,
      );
      expect(screen.getByText(MAY_BE_LIVE)).toBeTruthy();
      const says = (body: unknown) =>
        act(() => {
          native.emit('onSnapshot', body);
          native.deliver();
        });
      says({ state: { kind: 'exploded' } });
      expect(screen.getByText(MAY_BE_LIVE)).toBeTruthy();
      says(vectorWire('paired-after-organiser-stop'));
      expect(screen.getByText(SCORES_SAVED)).toBeTruthy();
    });

    it('is asked again at the next crash', () => {
      const fakes = crashIn({ kind: 'publishing', transport: 'srt', sinceEpochMs: AT });
      act(() =>
        fakes.engine.forceState({ kind: 'ended', reason: 'fatal-error', durationMs: 60_000 }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(screen.getByText(SCORES_SAVED)).toBeTruthy();
    });
  });

  // Outside every provider, it reads in the phone's language.
  it.each([
    {
      lang: 'es',
      title: 'Algo falló',
      saved: 'Tu marcador está guardado. Toca Reintentar para continuar.',
      live: 'Puede que la emisión siga en directo. Toca Reintentar para volver al botón Detener.',
      retry: 'Reintentar',
    },
    {
      lang: 'fr',
      title: 'Un problème est survenu',
      saved: 'Vos scores sont enregistrés. Touchez Réessayer pour continuer.',
      live: 'Le direct est peut-être encore en cours. Touchez Réessayer pour revenir au bouton Arrêter.',
      retry: 'Réessayer',
    },
    {
      lang: 'nl',
      title: 'Er ging iets mis',
      saved: 'Je scores zijn opgeslagen. Tik op Opnieuw proberen om verder te gaan.',
      live: 'De stream is mogelijk nog live. Tik op Opnieuw proberen om terug te gaan naar de knop Stoppen.',
      retry: 'Opnieuw proberen',
    },
  ])('reads in the phone’s language: $lang', ({ lang, title, saved, live, retry }) => {
    for (const [scene, note] of [
      ['paired-ready', saved],
      ['live', live],
    ] as const) {
      const fakes = createFakePorts({ deviceLanguages: [lang] });
      fakes.engine.scene(scene);
      const view = render(
        <RootBoundary ports={fakes.ports}>
          <Boom />
        </RootBoundary>,
      );
      expect(view.container.textContent).toBe(`${title}${note}${retry}`);
      view.unmount();
    }
  });

  it('P1 a crash after the operator picked French reads in French, though the phone is English', () => {
    noteLanguage('fr');
    const fakes = createFakePorts({ deviceLanguages: ['en'] });
    render(
      <RootBoundary ports={fakes.ports}>
        <Boom />
      </RootBoundary>,
    );
    expect(screen.getByText('Un problème est survenu')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });

  it('P1 a crash before any language resolved reads in the phone language', () => {
    const fakes = createFakePorts({ deviceLanguages: ['nl'] });
    render(
      <RootBoundary ports={fakes.ports}>
        <Boom />
      </RootBoundary>,
    );
    expect(screen.getByText('Er ging iets mis')).toBeTruthy();
  });

  // The seam through its real producer: the language provider notes the operator's saved pick.
  it('P1 a crash in the app reads the pick the language provider resolved', async () => {
    vi.useFakeTimers();
    try {
      const app = await launchApp({
        kvSeed: { [STORE_KEYS.lang]: 'nl' },
        extra: <HudPart />,
        around: (ui, fakes) => <RootBoundary ports={fakes.ports}>{ui}</RootBoundary>,
      });
      // The phone is English; the operator's saved pick is Dutch, and the app reads it.
      expect(app.ports.deviceLanguages).toEqual(['en']);
      expect(screen.getByRole('button', { name: /Livestream/ })).toBeTruthy();
      crash.on = true;
      act(() => app.engine.forceState({ kind: 'pairing' }));
      await flush();
      expect(screen.getByText('Er ging iets mis')).toBeTruthy();
      expect(screen.queryByText('Something broke')).toBeNull();
    } finally {
      crash.on = false;
      vi.useRealTimers();
    }
  });

  describe('on air', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
      crash.on = false;
      vi.useRealTimers();
    });

    it('a crash in the HUD, then Try again, puts Stop back under the operator’s thumb', async () => {
      const app = await launchApp({
        extra: <HudPart />,
        around: (ui, fakes) => <RootBoundary ports={fakes.ports}>{ui}</RootBoundary>,
      });
      await scanFromHome(
        app,
        captureRaw({ exp: epochSeconds(new Date(TEST_NOW.getTime() + 7_200_000)) }),
      );
      await hold(GO_LIVE);
      expect(app.engine.getSnapshot().state.kind).toBe('publishing');

      // The HUD crashes as native reports the fall-back to RTMPS.
      crash.on = true;
      act(() => app.engine.scene('fell-back'));
      expect(screen.getByText(MAY_BE_LIVE)).toBeTruthy();
      expect(screen.queryByRole('button', { name: STOP })).toBeNull();
      // Native never heard of the crash: the broadcast goes on.
      expect(app.engine.getSnapshot().state.kind).toBe('degraded');
      expect(intentKinds(app)).toEqual(['pair', 'start']);
      expect(readRecord(app.record).map((entry) => entry.event)).toContain('ui.crash');

      crash.on = false;
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await flush();
      expect(app.nav.current()).toBe('stream');
      await hold(STOP);
      // Spec §5: the Stop ends the broadcast, and the viewfinder leaves for Home, clearing the ended session (one
      // reset) and leaving the card that says the operator stopped it.
      expect(intentKinds(app)).toEqual(['pair', 'start', 'stop', 'reset']);
      expect(app.nav.current()).toBe('home');
      expect(app.ports.endedNotice.getSnapshot()).toMatchObject({ reason: 'operator-stopped' });
      expect(screen.getByRole('region', { name: 'Stream ended' })).toBeTruthy();
      expect(screen.getByText('You stopped the broadcast.')).toBeTruthy();
    });

    // Final fix round 2, I-A: the Stack starts afresh at Home after Try again,
    // while the navigation port outlives the remount. The port must not
    // believe it is still on the viewfinder.
    it('Try again never leaves the port believing the old route', async () => {
      const app = await launchOnAirThenCrash();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await flush();
      expect(app.nav.current()).toBe('stream');
      expect(app.ports.navigation.current()).toBe('stream');
      expect(app.nav.history.slice(-1)).toEqual(['stream']);
      expect(screen.getByRole('button', { name: STOP })).toBeTruthy();
    });

    it('after Try again, the next foreground keeps the viewfinder and its Stop', async () => {
      const app = await launchOnAirThenCrash();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await flush();
      await backgroundAndBack(app);
      expect(app.nav.current()).toBe('stream');
      expect(screen.getByRole('button', { name: STOP })).toBeTruthy();
    });

    it('a fresh scan after Try again opens the viewfinder', async () => {
      const app = await launchOnAirThenCrash();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await flush();
      await hold(STOP);
      // Spec §5: the Stop leaves for Home by itself; there is no Home button to press on an Ended.
      expect(app.nav.current()).toBe('home');
      await scanFromHome(app, CODE);
      expect(app.nav.current()).toBe('stream');
      expect(screen.getByRole('button', { name: GO_LIVE })).toBeTruthy();
    });
  });

  describe('paired', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
      crash.on = false;
      vi.useRealTimers();
    });

    it('a crash before air: Try again returns to Ready, and Home then Continue still opens it', async () => {
      const app = await launchApp({
        extra: <MeterPart />,
        around: (ui, fakes) => <RootBoundary ports={fakes.ports}>{ui}</RootBoundary>,
      });
      await scanFromHome(app, CODE);
      crash.on = true;
      act(() => app.engine.patch({ audioLevel: 0.31 }));
      expect(screen.getByText(SCORES_SAVED)).toBeTruthy();
      crash.on = false;
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await flush();
      expect(app.nav.current()).toBe('stream');
      expect(screen.getByRole('button', { name: GO_LIVE })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Home' }));
      await flush();
      expect(app.nav.current()).toBe('home');
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await flush();
      expect(app.nav.current()).toBe('stream');
      expect(screen.getByRole('button', { name: GO_LIVE })).toBeTruthy();
      // Adopted every time, never paired again: the same code's pairing.
      expect(intentKinds(app)).toEqual(['pair']);
    });
  });
});

const CODE = captureRaw({ exp: epochSeconds(new Date(TEST_NOW.getTime() + 7_200_000)) });

/** Scan, hold Go live, then crash the HUD as native reports the fall-back. */
async function launchOnAirThenCrash() {
  const app = await launchApp({
    extra: <HudPart />,
    around: (ui, fakes) => <RootBoundary ports={fakes.ports}>{ui}</RootBoundary>,
  });
  await scanFromHome(app, CODE);
  await hold(GO_LIVE);
  crash.on = true;
  act(() => app.engine.scene('fell-back'));
  crash.on = false;
  expect(screen.getByText(MAY_BE_LIVE)).toBeTruthy();
  return app;
}
