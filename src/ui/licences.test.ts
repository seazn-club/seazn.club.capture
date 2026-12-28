import { describe, expect, it } from 'vitest';
import { ALL_CAPABILITIES } from '@/domain/mode/capabilities';
import { licencesFor } from '@/ui/licences';

const names = (liveStream: boolean) => licencesFor({ liveStream }).map((entry) => entry.name);

describe('licencesFor (iPhone design §5.2)', () => {
  it('lists all four where the phone can stream', () => {
    expect(licencesFor(ALL_CAPABILITIES).map((entry) => entry.name)).toEqual([
      'libsrt',
      'StreamPack',
      'React Native',
      'Expo',
    ]);
  });

  it('leaves out what only the capture engine ships where it cannot', () => {
    expect(names(false)).toEqual(['React Native', 'Expo']);
  });
});
