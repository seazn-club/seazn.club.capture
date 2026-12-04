import type { FunctionComponent } from 'react';

export type PreviewProps = Record<string, never>;

/**
 * The native views the viewfinder draws, as a port (D16). Screens never import
 * a native view package, so they render on react-native-web in tests with the fakes in
 * test/fakeSurfaces.ts. Phase 4 swaps Preview for the engine's native view;
 * frames never cross the bridge (AGENTS §2). The viewers' video player, `Video`, went with What viewers see (owner,
 * 2026-12-02).
 *
 * Function components, not `ComponentType`: a class has no call signature, and
 * the fakes' contract is tested by calling them.
 */
export interface Surfaces {
  readonly Preview: FunctionComponent<PreviewProps>;
}
