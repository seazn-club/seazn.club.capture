import { act, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { StyleSheet } from 'react-native';
import { createLogger } from '@/services/logger';
import { createNativeSurfaces, type SurfacePackages } from '@/services/native/nativeSurfaces';
import { createRingRecord, parseRecordLine } from '@/services/sessionRecord';

type Props = Record<string, unknown>;

/** The engine module's native view (Task 39), recording the props it was given. */
function fakePreview() {
  const renders: Props[] = [];
  function View(props: Props) {
    renders.push(props);
    return createElement('div', { 'data-testid': 'native-preview' });
  }
  return {
    renders,
    View: View as unknown as NonNullable<Awaited<ReturnType<SurfacePackages['preview']>>>,
  };
}

const absent = () => Promise.reject(new Error('native module missing'));

function build(packages: Partial<SurfacePackages> = {}) {
  const record = createRingRecord();
  const preview = fakePreview();
  const loads = { preview: vi.fn(async () => preview.View) };
  const surfaces = createNativeSurfaces({
    logger: createLogger({ record, now: () => 0 }),
    packages: { ...loads, ...packages },
  });
  const entries = () =>
    record.lines().map((line) => {
      const { event, fields } = parseRecordLine(line);
      return { event, fields };
    });
  return { surfaces, preview, loads, entries };
}

/** D2 §4.1 (R1): the phone draws no score, so the port has no overlay surface. The viewers' video went on 2026-12-02. */
describe('the native surfaces port', () => {
  it('has no overlay surface and no viewers’ video: the port is the preview alone', () => {
    const { surfaces } = build();
    expect(Object.keys(surfaces).sort()).toEqual(['Preview']);
  });
});

describe('a native package missing from the binary (m3)', () => {
  it('loads nothing until a surface is drawn', () => {
    const { loads } = build();
    expect(loads.preview).not.toHaveBeenCalled();
  });

  it('loads the preview package once, however many previews are drawn, when it is missing', async () => {
    const preview = vi.fn(async () => {
      throw new Error('CaptureEngine is not in this binary');
    });
    const built = build({ preview });
    const { Preview } = built.surfaces;
    render(createElement(Preview));
    render(createElement(Preview));
    await waitFor(() =>
      expect(built.entries()).toEqual([
        { event: 'surface.unavailable', fields: { kind: 'preview' } },
      ]),
    );
    expect(preview).toHaveBeenCalledTimes(1);
  });

  it('treats a loader that throws before it returns a promise as missing', async () => {
    const built = build({
      preview: () => {
        throw new Error('native module missing');
      },
    });
    const view = render(createElement(built.surfaces.Preview));
    await waitFor(() =>
      expect(built.entries()).toEqual([
        { event: 'surface.unavailable', fields: { kind: 'preview' } },
      ]),
    );
    expect(view.queryByTestId('native-preview')).toBeNull();
  });
});

// Task 39: the engine module's own view, full-bleed, where the module is in the binary; an empty
// stage where it is not (iOS in S1, Expo Go, web), which is no failure, so nothing is said.
describe('the native preview', () => {
  it("draws the engine module's view, full-bleed, loading it once", async () => {
    const built = build();
    render(createElement(built.surfaces.Preview));
    render(createElement(built.surfaces.Preview));
    await waitFor(() => expect(screen.getAllByTestId('native-preview')).toHaveLength(2));
    expect(built.loads.preview).toHaveBeenCalledTimes(1);
    expect(StyleSheet.flatten(built.preview.renders.at(-1)?.style as never)).toEqual(
      StyleSheet.flatten(StyleSheet.absoluteFill),
    );
    expect(built.entries()).toEqual([]);
  });

  it('draws an empty stage when the module is absent, and says nothing', async () => {
    const loader = vi.fn(async () => null);
    const built = build({ preview: loader });
    const view = render(createElement(built.surfaces.Preview));
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(view.queryByTestId('native-preview')).toBeNull();
    expect(view.container.childElementCount).toBe(1);
    expect(built.entries()).toEqual([]);
  });

  it('draws an empty stage when the loader fails, and says why once', async () => {
    const built = build({ preview: absent });
    const view = render(createElement(built.surfaces.Preview));
    await waitFor(() =>
      expect(built.entries()).toEqual([
        { event: 'surface.unavailable', fields: { kind: 'preview' } },
      ]),
    );
    expect(view.queryByTestId('native-preview')).toBeNull();
  });
});
