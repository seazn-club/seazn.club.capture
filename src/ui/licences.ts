import type { Capabilities } from '@/domain/mode/capabilities';

/**
 * D22: shipped and linked native code, and the one source link MPL-2.0 asks for. `captureOnly` marks what only the
 * capture engine brings, which a phone without it does not ship (iPhone design §5.2).
 */
export const LICENCES: readonly {
  readonly name: string;
  readonly licence: string;
  readonly captureOnly: boolean;
}[] = [
  { name: 'libsrt', licence: 'MPL-2.0', captureOnly: true },
  { name: 'StreamPack', licence: 'Apache-2.0', captureOnly: true },
  { name: 'React Native', licence: 'MIT', captureOnly: false },
  { name: 'Expo', licence: 'MIT', captureOnly: false },
];
export const LIBSRT_SOURCE = 'https://github.com/Haivision/srt';

export function licencesFor(capabilities: Capabilities): typeof LICENCES {
  return capabilities.liveStream ? LICENCES : LICENCES.filter((entry) => !entry.captureOnly);
}
