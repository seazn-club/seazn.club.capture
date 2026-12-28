import { describe, expect, it } from 'vitest';
import { ALL_CAPABILITIES, builtModes } from '@/domain/mode/capabilities';

describe('builtModes', () => {
  it('builds all three modes where Live Stream can run', () => {
    expect([...builtModes({ liveStream: true })]).toEqual(['stream', 'scoring', 'matchday']);
  });

  it('leaves Live Stream out where it cannot', () => {
    expect([...builtModes({ liveStream: false })]).toEqual(['scoring', 'matchday']);
  });

  it('has everything by default', () => {
    expect(ALL_CAPABILITIES).toEqual({ liveStream: true });
  });

  // Home passes the list on to hooks' dependencies, so a second call must not make a new one.
  it.each([true, false])('gives one list per answer (liveStream: %s)', (liveStream) => {
    expect(builtModes({ liveStream })).toBe(builtModes({ liveStream }));
  });
});
