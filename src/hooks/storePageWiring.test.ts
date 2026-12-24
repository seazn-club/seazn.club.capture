import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { storePageFor } from '@/hooks/storePageWiring';

describe('the store page this phone updates from (N82)', () => {
  it('is the app’s own page in Google Play on Android', () => {
    expect(storePageFor('android')).toBe(
      'https://play.google.com/store/apps/details?id=com.seazn.capture',
    );
  });

  it('is none on an iPhone, which has no App Store record to open', () => {
    expect(storePageFor('ios')).toBeNull();
  });

  // `createNativePorts` runs in no test, so its source is read (as `scoringPortWiring.test.ts` does).
  it('is what createNativePorts gives the app, for the phone it runs on', () => {
    const source = readFileSync(join(__dirname, 'nativePorts.ts'), 'utf8');
    expect(source).toContain('storePage: storePageFor(Platform.OS),');
  });
});
