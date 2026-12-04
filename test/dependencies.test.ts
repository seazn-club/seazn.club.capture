import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  dependencies: Record<string, string>;
  devDependencies?: Record<string, string>;
};

/**
 * Two native dependencies went with the UI that was their only user: the WebView with the score preview (D2 §4.1) and
 * expo-video with What viewers see (owner, 2026-12-02). A native peer that autolinks is a decision, so neither may
 * come back by accident.
 */
describe('native dependencies', () => {
  it.each(['react-native-webview', 'expo-video'])('carries no %s', (name) => {
    expect(Object.keys(pkg.dependencies)).not.toContain(name);
    expect(Object.keys(pkg.devDependencies ?? {})).not.toContain(name);
  });

  // Anti-vacuity: this is the app's own manifest, not an empty object, and its native base is still in it.
  it('reads the app’s own manifest', () => {
    expect(Object.keys(pkg.dependencies)).toEqual(expect.arrayContaining(['expo', 'react-native']));
  });
});
