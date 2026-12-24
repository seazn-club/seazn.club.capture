import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The inert seam (AGENTS §13, failure class 1): `createNativePorts` cannot be built on a laptop. tsc fails if
 * `capabilities` is left out; this pins that it is filled from the wired engine, never a constant or the platform.
 */
describe('createNativePorts wiring', () => {
  const source = readFileSync(join(__dirname, 'nativePorts.ts'), 'utf8');

  it('takes liveStream from the engine it wired', () => {
    expect(source).toMatch(/capabilities:\s*\{\s*liveStream:\s*wired\.liveStream\s*\}/);
  });
});
