import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The navigation port is fed by its own root's router (`test/rootRelaunch.test.tsx` says why, and renders the layout
 * that hands it over). `createNativePorts` imports every native module, so its half is pinned in its source.
 */
const root = join(__dirname, '..', '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const SHARED_ROUTER = /import\s*(?:type\s*)?\{[^}]*\brouter\b[^}]*\}\s*from\s*['"]expo-router['"]/;

const sources = ['app', 'src'].flatMap((folder) =>
  readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => join(folder, file)),
);

describe('createNativePorts wiring', () => {
  it('gives the navigation port the router it was handed', () => {
    expect(read('src/hooks/nativePorts.ts')).toMatch(
      /navigation:\s*createExpoRouterNavigation\(options\.router\)/,
    );
  });

  // `rootPorts.test.ts` holds what goes wrong when each root has a set of its own (N80).
  it('makes the process’s ports once for every root, and each root’s own beside them', () => {
    expect(read('src/hooks/nativePorts.ts')).toMatch(
      /export const nativePortsFor = portsForRoots<[^(]*>\(\{\s*process: createNativePorts,\s*root: createNativeRootPorts,?\s*\}\);/,
    );
  });

  it('knows the shared router by its import', () => {
    expect(SHARED_ROUTER.test("import { Stack, router } from 'expo-router';")).toBe(true);
    expect(SHARED_ROUTER.test("import { Stack, useRouter } from 'expo-router';")).toBe(false);
  });

  it('no file takes Expo Router’s shared router, which goes dead when the activity is relaunched', () => {
    expect(sources.length).toBeGreaterThan(300);
    expect(sources.filter((file) => SHARED_ROUTER.test(read(file)))).toEqual([]);
  });
});
