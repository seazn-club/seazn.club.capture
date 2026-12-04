import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import { renderViewfinder } from '../../../test/renderViewfinder';

const byId = (id: string) => screen.getByTestId(id);
const message = () => within(byId('status-strip')).getByTestId('strip-message').textContent;

// The heat caption (controller's ruling implementing the owner's, 2026-10-09; final review m2): it names no view (the
// view it once named was removed, owner 2026-12-02), and it must be true in every state native sends `shed` in, which
// is from Armed on (Projection.kt:29). It says "still live" only beside a LIVE plate (Publishing). Before air it says
// the heat alone.
describe('the heat caption', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is the controller’s words in en, and names no view', () => {
    expect(en['stream.advisory.hotLive']).toBe('Phone hot · still live');
    expect(en['stream.advisory.hot']).toBe('Phone hot');
    for (const text of [en['stream.advisory.hotLive'], en['stream.advisory.hot']]) {
      expect(text).not.toMatch(/viewer/i);
    }
  });

  it('live, the plate LIVE: "Phone hot · still live", over the live line', async () => {
    const view = await renderViewfinder({}, { quiet: true });
    act(() => view.engine.scene('shed'));
    expect(byId('tally-plate').textContent).toBe(en['stream.tally.live']);
    expect(message()).toBe(en['stream.advisory.hotLive']);
  });

  it.each([
    ['Armed, the organiser’s start', { kind: 'armed', cause: 'organiser', notReady: null }],
    ['Connecting', { kind: 'connecting', transport: 'srt' }],
  ] as const)('before air, %s: "Phone hot", and never "still live"', async (_name, state) => {
    const view = await renderViewfinder({}, { quiet: true });
    act(() => view.engine.forceState(state));
    act(() => view.engine.patch({ shed: 'viewer-feed' }));
    expect(byId('tally-plate').textContent).toBe(en['stream.tally.connecting']);
    expect(message()).toBe(en['stream.advisory.hot']);
    expect(screen.queryByText(en['stream.advisory.hotLive'])).toBeNull();
  });

  it.each([
    ['es', es],
    ['fr', fr],
    ['nl', nl],
  ] as const)('%s: the live caption and the before-air one', async (lang, d) => {
    const view = await renderViewfinder({ deviceLanguages: [lang] }, { quiet: true });
    act(() => view.engine.scene('shed'));
    expect(message()).toBe(d['stream.advisory.hotLive']);
    act(() => view.engine.forceState({ kind: 'connecting', transport: 'srt' }));
    act(() => view.engine.patch({ shed: 'viewer-feed' }));
    expect(message()).toBe(d['stream.advisory.hot']);
  });

  it('clears when the phone cools: the live line is back', async () => {
    const view = await renderViewfinder({}, { quiet: true });
    act(() => view.engine.scene('shed'));
    expect(message()).toBe(en['stream.advisory.hotLive']);
    act(() => view.engine.patch({ shed: null }));
    expect(message()).toBe(en['stream.status.live']);
  });
});
