import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useLanded } from '@/hooks/useLanded';
import type { Route } from '@/services/devicePorts';
import { createFakePorts } from '../../test/fakePorts';
import { wrapperFor } from '../../test/renderWithPorts';

type Shell = { readonly settled: boolean; readonly path: string };

/** The shell as the gate leaves it: `sent` is where the gate asked the router to go, `path` what the router shows. */
function shell(sent: Route, first: Shell) {
  const fakes = createFakePorts();
  fakes.navigation.go(sent);
  const hook = renderHook(({ settled, path }: Shell) => useLanded(settled, path), {
    initialProps: first,
    wrapper: wrapperFor(fakes),
  });
  return { landed: () => hook.result.current, then: hook.rerender };
}

describe('useLanded', () => {
  it('waits for the router to leave Home, however long, when the gate reopened a mode', () => {
    const app = shell('scoring', { settled: true, path: '/' });
    expect(app.landed()).toBe(false);
    app.then({ settled: true, path: '/' });
    expect(app.landed()).toBe(false);
    app.then({ settled: true, path: '/scoring' });
    expect(app.landed()).toBe(true);
  });

  it('is there at once when the gate stayed on Home, and not before the gate has decided', () => {
    const app = shell('home', { settled: false, path: '/' });
    expect(app.landed()).toBe(false);
    app.then({ settled: true, path: '/' });
    expect(app.landed()).toBe(true);
  });

  it('stays so while the app moves on: links are heard from then on', () => {
    const app = shell('scoring', { settled: true, path: '/scoring' });
    app.then({ settled: true, path: '/' });
    expect(app.landed()).toBe(true);
  });
});
