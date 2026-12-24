import type { Mode } from '@/domain/mode/Mode';

/**
 * What this phone can do, told by the composition root and never read from the platform (iPhone design §5.1).
 * It never ticks, so it may live in `Ports` (AGENTS §8).
 */
export type Capabilities = { readonly liveStream: boolean };

export const ALL_CAPABILITIES: Capabilities = { liveStream: true };

const EVERY_MODE: readonly Mode[] = ['stream', 'scoring', 'matchday'];
const WITHOUT_STREAM: readonly Mode[] = ['scoring', 'matchday'];

/**
 * The modes offered on this phone. A code for any other mode is recognised and named, then told "coming soon"
 * (spec decision 10), never opened. One list per answer, so a hook may depend on it.
 */
export function builtModes(capabilities: Capabilities): readonly Mode[] {
  return capabilities.liveStream ? EVERY_MODE : WITHOUT_STREAM;
}
