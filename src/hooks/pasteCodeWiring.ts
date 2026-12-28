import { seaznEnvironment } from '@/services/seaznHosts';

/**
 * Whether Home shows the paste box: every development build, and a release-built test app that asks for it
 * (`EXPO_PUBLIC_PASTE_CODE=1`, eas.json's `ios-test`), which runs on a rented iPhone where the scanner may see no code.
 * Never in a build for seaznsports.com, whatever the flag says.
 */
export function pasteCodeFor(build: {
  readonly dev: boolean;
  readonly flag: string | undefined;
  readonly env: string | undefined;
}): boolean {
  if (build.dev) return true;
  return build.flag === '1' && seaznEnvironment(build.env) !== 'production';
}
