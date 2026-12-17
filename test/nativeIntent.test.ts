import { describe, expect, it } from 'vitest';
import { redirectSystemPath } from '../app/+native-intent';

describe('redirectSystemPath (R22)', () => {
  it.each([
    'seazn-capture://stream',
    'seazn-capture:///stream?x=1',
    '/stream',
    'https://stg.seaznsports.com/anything',
    'https://seaznsports.com/app/stream#e30',
    'https://stg.seaznsports.com/app/score#dl_x',
  ])('starts a cold launch from %s at Home', (path) => {
    expect(redirectSystemPath({ path, initial: true })).toBe('/');
  });

  it('never navigates on a link that arrives while the app is running', () => {
    expect(redirectSystemPath({ path: 'seazn-capture://stream', initial: false })).toBeNull();
    expect(redirectSystemPath({ path: '/', initial: false })).toBeNull();
    expect(
      redirectSystemPath({ path: 'https://stg.seaznsports.com/app/day#md_x', initial: false }),
    ).toBeNull();
  });
});
