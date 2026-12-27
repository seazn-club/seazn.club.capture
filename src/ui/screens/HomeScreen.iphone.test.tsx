import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_CAPABILITIES } from '@/domain/mode/capabilities';
import { encodeSavedCode } from '@/domain/mode/savedCode';
import { useIncomingLink } from '@/hooks/useIncomingLink';
import { useReopenGate } from '@/hooks/useReopenGate';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import { STORE_KEYS } from '@/services/modeStore';
import { HomeScreen } from '@/ui/screens/HomeScreen';
import { readRecord, TEST_NOW } from '../../../test/fakePorts';
import { savedStreamCode } from '../../../test/fixtures/savedStream';
import { captureRaw, epochSeconds, FIXTURE_TOKEN } from '../../../test/fixtures/wire';
import { renderWithPorts } from '../../../test/renderWithPorts';
import { TOKEN } from '../../../test/scoringHomeFixtures';

/**
 * iPhone design §5.1, §5.2, §5.2a: a phone with no capture engine names Live Stream as coming and never starts it.
 * The mode is told by the `capabilities` port, never by the platform.
 */
const NO_STREAM = { capabilities: { liveStream: false } } as const;

function HomeWithLinks() {
  useIncomingLink();
  return <HomeScreen />;
}

async function renderHome(options?: Parameters<typeof renderWithPorts>[1]) {
  const home = renderWithPorts(<HomeWithLinks />, options);
  await act(() => home.ports.modeStore.load());
  return home;
}
type Home = Awaited<ReturnType<typeof renderHome>>;

const liveStream = () => screen.getByRole('button', { name: new RegExp(en['mode.stream']) });
const scoringTile = () => screen.getByRole('button', { name: new RegExp(en['mode.scoring']) });

const streamRaw = () =>
  captureRaw({ exp: epochSeconds(new Date(TEST_NOW.getTime() + 2 * 3600_000)), slot: 1 });
const streamLink = () =>
  `https://stg.seaznsports.com/app/stream#${Buffer.from(streamRaw(), 'utf8').toString('base64url')}`;

const TITLE = 'This is a Live Stream code';
const BODY = 'Live Stream is coming soon.';

/** Nothing of Live Stream happened: no code saved, nothing sent to native, the server never asked, Home still up. */
function expectNothingStarted(home: Home): void {
  expect(home.kv.entries.has(STORE_KEYS.code('stream'))).toBe(false);
  expect(home.kv.entries.has(STORE_KEYS.active)).toBe(false);
  expect(home.engine.intents).toEqual([]);
  expect(home.code.calls).toEqual([]);
  expect(home.navigation.current()).toBe('home');
}

afterEach(() => cleanup());

describe('Home on a phone that cannot stream', () => {
  it('shows the Live Stream tile as coming soon, disabled, and a press opens no scanner', async () => {
    const home = await renderHome(NO_STREAM);
    expect(liveStream().getAttribute('aria-disabled')).toBe('true');
    expect(within(liveStream()).getByText(en['home.tile.comingSoon'])).toBeTruthy();
    expect(screen.queryByText(en['home.tile.stream.hint'])).toBeNull();
    fireEvent.click(liveStream());
    await act(async () => undefined);
    expect(home.scanner.scans).toBe(0);
    expectNothingStarted(home);
  });

  it('opens a pasted scoring link in a test build with no dev tools, and shows no other dev tool', async () => {
    const home = await renderHome({ ...NO_STREAM, devTools: false, pasteCode: true });
    fireEvent.change(screen.getByPlaceholderText(en['home.dev.paste']), {
      target: { value: `https://stg.seaznsports.com/score/${TOKEN}` },
    });
    fireEvent.click(screen.getByRole('button', { name: en['home.dev.use'] }));
    fireEvent.click(await screen.findByRole('button', { name: /open/i }));
    await waitFor(() => expect(home.navigation.current()).toBe('scoring'));
    expect(home.scanner.scans).toBe(0);
  });

  it('keeps the other two tiles open', async () => {
    await renderHome(NO_STREAM);
    expect(scoringTile().getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.getByText(en['home.tile.scoring.hint'])).toBeTruthy();
    expect(screen.getByText(en['home.tile.matchday.hint'])).toBeTruthy();
  });

  it.each([
    ['en', en],
    ['es', es],
    ['fr', fr],
    ['nl', nl],
  ] as const)('says coming soon on one tile only, in %s', async (lang, dictionary) => {
    await renderHome({ ...NO_STREAM, deviceLanguages: [lang] });
    expect(screen.getAllByText(dictionary['home.tile.comingSoon'])).toHaveLength(1);
  });

  it('names a stream code scanned from the Scoring tile, and saves and sends nothing', async () => {
    const home = await renderHome(NO_STREAM);
    home.scanner.queue({ outcome: 'scanned', raw: streamRaw() });
    fireEvent.click(scoringTile());
    expect(await screen.findByText(TITLE)).toBeTruthy();
    expect(screen.getByText(BODY)).toBeTruthy();
    expectNothingStarted(home);
  });

  it('does the same for a tapped stream link, and records it without the token', async () => {
    const home = await renderHome(NO_STREAM);
    const link = streamLink();
    const fragment = link.slice(link.indexOf('#') + 1);
    await act(() => home.incomingLink.deliver(link));
    expect(await screen.findByText(TITLE)).toBeTruthy();
    expectNothingStarted(home);
    const lines = readRecord(home.record).filter((entry) => entry.event === 'link-opened');
    expect(lines).toHaveLength(1);
    // The whole record, not the one line: the link's fragment is the code in base64, so either form leaks the token.
    const written = home.record.lines().join('\n');
    expect(fragment.length).toBeGreaterThan(0);
    expect(written).not.toContain(fragment);
    expect(written).not.toContain(FIXTURE_TOKEN);
  });

  it('closes the panel from its own Close, and opens no scanner', async () => {
    const home = await renderHome(NO_STREAM);
    await act(() => home.incomingLink.deliver(streamLink()));
    const title = await screen.findByText(TITLE);
    fireEvent.click(within(title.parentElement!).getByRole('button', { name: 'Close' }));
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(home.scanner.scans).toBe(0);
    expectNothingStarted(home);
  });

  it('leaves one panel when a second stream link arrives over the first', async () => {
    const home = await renderHome(NO_STREAM);
    await act(() => home.incomingLink.deliver(streamLink()));
    await act(() => home.incomingLink.deliver(streamLink()));
    expect(screen.getAllByText(TITLE)).toHaveLength(1);
    expect(screen.getAllByText(BODY)).toHaveLength(1);
    expectNothingStarted(home);
  });

  // Review focus 1: a stream code already in the store (a restored backup) is never offered for Continue.
  it('shows no Continue card for a stream code already saved', async () => {
    await renderHome({
      ...NO_STREAM,
      kvSeed: { [STORE_KEYS.code('stream')]: encodeSavedCode(savedStreamCode()) },
    });
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forget' })).toBeNull();
  });
});

// iPhone design §5.3: a refused camera permission has its own line, since trying again never helps. The words are the
// design's (§6), written out in English; the other three are pinned to their dictionaries.
describe('a scan refused by the camera permission', () => {
  const DENIED = { outcome: 'unavailable', reason: 'denied' } as const;

  it('says to allow the camera in Settings, saves nothing, and scans again when asked', async () => {
    const home = await renderHome(NO_STREAM);
    home.scanner.queue(DENIED);
    fireEvent.click(scoringTile());
    expect(
      await screen.findByText("Allow camera access in your iPhone's Settings to scan a code."),
    ).toBeTruthy();
    expect(screen.queryByText(en['scanner.failed'])).toBeNull();
    expectNothingStarted(home);
    fireEvent.click(scoringTile());
    await act(async () => undefined);
    expect(home.scanner.scans).toBe(2);
  });

  it.each([
    ['es', es],
    ['fr', fr],
    ['nl', nl],
  ] as const)('says it in %s', async (lang, dictionary) => {
    const home = await renderHome({ ...NO_STREAM, deviceLanguages: [lang] });
    home.scanner.queue(DENIED);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(dictionary['mode.scoring']) }));
    expect(await screen.findByText(dictionary['scanner.denied'])).toBeTruthy();
    expect(dictionary['scanner.denied']).not.toBe(en['scanner.denied']);
  });
});

// iPhone design §5.3: the iOS scanner is a sheet inside our own app, so the app can leave with a scan up and come back
// by a link. The sheet ends the scan as `cancelled` when the app leaves; what is tested here is that Home then takes the
// link. The sheet's own half is Swift and unproven (N81).
describe('a link tapped while the scanner is up', () => {
  /** Home under the reopen gate, whose foreground return ends a flight that left the app. */
  function GatedHome() {
    useReopenGate(true);
    return <HomeWithLinks />;
  }

  async function scanningHome() {
    const home = renderWithPorts(<GatedHome />, NO_STREAM);
    await act(async () => undefined);
    const answer = home.scanner.deferNext();
    fireEvent.click(scoringTile());
    expect(home.scanner.scans).toBe(1);
    act(() => home.foreground.leave());
    return { home, cancel: () => act(async () => answer({ outcome: 'cancelled' })) };
  }

  const scoreLink = `https://stg.seaznsports.com/app/score#${TOKEN}`;
  const comeBack = (home: Home) => act(async () => home.foreground.fire());

  it('opens the match once the scan has ended and the app is back', async () => {
    const { home, cancel } = await scanningHome();
    await cancel();
    await act(() => home.incomingLink.deliver(scoreLink));
    expect(home.navigation.current()).toBe('home');
    await comeBack(home);
    await waitFor(() => expect(home.navigation.current()).toBe('scoring'));
    expect(home.kv.entries.get(STORE_KEYS.active)).toBe('scoring');
    expect(home.scanner.scans).toBe(1);
  });

  it('opens it as well when the scan’s end is heard only after the link and the return', async () => {
    const { home, cancel } = await scanningHome();
    await act(() => home.incomingLink.deliver(scoreLink));
    await comeBack(home);
    expect(home.navigation.current()).toBe('home');
    await cancel();
    await waitFor(() => expect(home.navigation.current()).toBe('scoring'));
  });

  it('says coming soon for a stream link, and starts nothing', async () => {
    const { home, cancel } = await scanningHome();
    await cancel();
    await act(() => home.incomingLink.deliver(streamLink()));
    expect(screen.queryByText(TITLE)).toBeNull();
    await comeBack(home);
    expect(await screen.findByText(TITLE)).toBeTruthy();
    expect(screen.getByText(BODY)).toBeTruthy();
    expectNothingStarted(home);
  });
});

describe('Home on a phone that can stream', () => {
  it('has an enabled Live Stream tile and nothing coming soon', async () => {
    const home = await renderHome({ capabilities: ALL_CAPABILITIES });
    expect(liveStream().getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.queryByText(en['home.tile.comingSoon'])).toBeNull();
    fireEvent.click(liveStream());
    await act(async () => undefined);
    expect(home.scanner.scans).toBe(1);
  });

  it('offers Continue for a saved stream code', async () => {
    await renderHome({
      kvSeed: { [STORE_KEYS.code('stream')]: encodeSavedCode(savedStreamCode()) },
    });
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
  });
});
