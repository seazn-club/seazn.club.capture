import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { UploadCredential } from '@/domain/credentials/uploadCredential';
import { LANGS } from '@/i18n/language';
import { createTranslator } from '@/i18n/translate';
import { STORE_KEYS } from '@/services/modeStore';
import { AppSettingsScreen } from '@/ui/screens/AppSettingsScreen';
import { createFakePower, createFakeUploadCredential } from '../../../test/fakePorts';
import { renderWithPorts } from '../../../test/renderWithPorts';
import { restoreWindowSize, setWindowSize } from '../../../test/windowSize';

/**
 * iPhone design §5.2: on a phone with no capture engine the app's Settings is General alone, with Licences as its last
 * row, in one scrolling column whichever way the phone is held. The mode is told by the `capabilities` port.
 */

/** Made up (AGENTS §13): belongs to no code. A phone that cannot stream has none; this one proves the row is gated. */
const CREDENTIAL: UploadCredential = {
  codeUrl: 'https://x/api/v1/capture/codes/c',
  token: 'made-up-token',
  expiresAtMs: null,
};

const { t } = createTranslator('en');
/** The smallest landscape phone (spec §1) and an upright one. */
const PORTRAIT = [360, 640] as const;
const LANDSCAPE = [640, 360] as const;

async function renderSettings(
  options: Parameters<typeof renderWithPorts>[1] = {},
  size: readonly [number, number] = PORTRAIT,
) {
  setWindowSize(...size);
  const view = renderWithPorts(<AppSettingsScreen recordSend />, {
    capabilities: { liveStream: false },
    // An iPhone has no battery mode to read.
    power: createFakePower(null),
    uploadCredential: createFakeUploadCredential(CREDENTIAL),
    ...options,
  });
  view.navigation.go('settings');
  await act(async () => undefined);
  return view;
}

const namesIn = (root: HTMLElement) =>
  [...root.querySelectorAll('[role="button"], [role="switch"], [role="radio"]')].map((control) =>
    control.getAttribute('aria-label'),
  );
const headings = () => screen.getAllByRole('heading').map((heading) => heading.textContent);
const licences = () => screen.getByRole('button', { name: t('settings.licences.label') });
const scrolls = (element: Element) =>
  ['auto', 'scroll'].includes(getComputedStyle(element).overflowY);
const scrollers = () =>
  [...screen.getByTestId('app-settings').querySelectorAll('div')].filter(scrolls);

afterEach(() => {
  cleanup();
  restoreWindowSize();
});

describe.each([
  ['upright', PORTRAIT, 'portrait'],
  ['sideways at 640 × 360', LANDSCAPE, 'landscape'],
] as const)('the app’s Settings on a phone that cannot stream, %s', (_how, size, marker) => {
  it('is General alone: Language, Share record, Licences, in that order', async () => {
    await renderSettings({}, size);
    expect(screen.getByTestId('app-settings').dataset.layout).toBe(marker);
    expect(headings()).toEqual([t('settings.section.general')]);
    const groups = screen.getAllByTestId('settings-group');
    expect(groups).toHaveLength(1);
    expect(namesIn(groups[0] as HTMLElement)).toEqual([
      'Language · English',
      'Share record',
      'Open-source licences',
    ]);
  });

  it('draws nothing of Live Stream and no Send record, even with the switch on and a credential', async () => {
    await renderSettings({}, size);
    expect(screen.queryByText(t('settings.section.stream'))).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByText(t('settings.matchSound.label'))).toBeNull();
    expect(screen.queryByText(t('settings.constantBitrate.label'))).toBeNull();
    expect(screen.queryByRole('button', { name: t('record.send') })).toBeNull();
  });

  // Review focus 4: nothing is clipped because the whole screen is one scroller, header and last row in it.
  it('is one column in one scroller, holding the way back and Licences, which open', async () => {
    await renderSettings({}, size);
    expect(screen.queryByTestId('app-settings-halves')).toBeNull();
    const [scroller, ...others] = scrollers();
    expect(others).toEqual([]);
    expect(scroller?.contains(screen.getByRole('button', { name: t('stream.home') }))).toBe(true);
    expect(scroller?.contains(licences())).toBe(true);
    fireEvent.click(licences());
    const list = screen.getByTestId('licences-list');
    expect(scroller?.contains(list)).toBe(true);
    expect(within(list).getByText('React Native — MIT')).toBeTruthy();
  });
});

describe('the app’s Settings on a phone that cannot stream', () => {
  // The line needs a refused save, so every switch there is gets pressed on a store that refuses. A phone that cannot
  // stream has none; the phone that can proves the presses do bring the line up.
  it.each([
    [false, 0, 0],
    [true, 3, 1],
  ])(
    'says a stream setting was not saved only where there are some (can stream: %s)',
    async (liveStream, switches, lines) => {
      const view = await renderSettings({ capabilities: { liveStream } });
      Object.assign(view.kv, { set: () => Promise.reject(new Error('locked')) });
      const found = screen.queryAllByRole('switch');
      await act(async () => found.forEach((control) => fireEvent.click(control)));
      expect(
        screen.queryAllByText("Couldn't save that. It applies until the app closes."),
      ).toHaveLength(lines);
      expect(found).toHaveLength(switches);
    },
  );

  it('lists the licences of what it ships only, with no libsrt source link', async () => {
    await renderSettings();
    fireEvent.click(licences());
    const list = screen.getByTestId('licences-list');
    expect([...list.children].map((line) => line.textContent)).toEqual([
      'React Native — MIT',
      'Expo — MIT',
    ]);
    expect(screen.queryByText(/libsrt/)).toBeNull();
    expect(screen.queryByText(/github\.com/)).toBeNull();
  });

  it('keeps one column through turns, and the list open', async () => {
    await renderSettings();
    fireEvent.click(licences());
    act(() => setWindowSize(...LANDSCAPE));
    expect(screen.queryByTestId('app-settings-halves')).toBeNull();
    expect(screen.getByTestId('licences-list')).toBeTruthy();
    act(() => setWindowSize(...PORTRAIT));
    expect(screen.getByTestId('app-settings').dataset.layout).toBe('portrait');
    expect(screen.getByTestId('licences-list')).toBeTruthy();
  });

  it.each(LANGS)('reads General and its rows from the dictionary in %s', async (lang) => {
    const word = createTranslator(lang).t;
    await renderSettings({ kvSeed: { [STORE_KEYS.lang]: lang } });
    expect(headings()).toEqual([word('settings.section.general')]);
    expect(screen.getByRole('button', { name: word('diag.share') })).toBeTruthy();
    expect(screen.getByRole('button', { name: word('settings.licences.label') })).toBeTruthy();
    expect(screen.queryByText(word('settings.section.stream'))).toBeNull();
  });
});
