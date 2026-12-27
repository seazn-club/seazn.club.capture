import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The inert seam (AGENTS §13, failure class 1): `createNativePorts` cannot be built on a laptop. tsc fails if
 * `capabilities` is left out; this pins that it is filled from the wired engine, never a constant or the platform,
 * and that the paste box is asked of its rule.
 */
describe('createNativePorts wiring', () => {
  const source = readFileSync(join(__dirname, 'nativePorts.ts'), 'utf8');

  it('takes liveStream from the engine it wired', () => {
    expect(source).toMatch(/capabilities:\s*\{\s*liveStream:\s*wired\.liveStream\s*\}/);
  });

  it('takes the paste box from the build, by the rule that keeps it out of production', () => {
    expect(source).toMatch(
      /pasteCode:\s*pasteCodeFor\(\{\s*dev:\s*__DEV__,\s*flag:\s*process\.env\.EXPO_PUBLIC_PASTE_CODE,\s*env,?\s*\}\)/,
    );
  });
});
