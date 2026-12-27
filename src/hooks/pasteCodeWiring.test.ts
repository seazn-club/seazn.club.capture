import { describe, expect, it } from 'vitest';
import { pasteCodeFor } from '@/hooks/pasteCodeWiring';

describe('pasteCodeFor', () => {
  it('shows the box in every development build', () => {
    expect(pasteCodeFor({ dev: true, flag: undefined, env: undefined })).toBe(true);
  });

  it.each([undefined, 'staging'])('shows it in a release-built test app for %j', (env) => {
    expect(pasteCodeFor({ dev: false, flag: '1', env })).toBe(true);
  });

  it.each([undefined, '', '0', 'true'])('hides it in a release build whose flag is %j', (flag) => {
    expect(pasteCodeFor({ dev: false, flag, env: 'staging' })).toBe(false);
  });

  it('hides it in a production release even when the flag is set', () => {
    expect(pasteCodeFor({ dev: false, flag: '1', env: 'production' })).toBe(false);
  });
});
