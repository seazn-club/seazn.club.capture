import { createElement } from 'react';
import type { Surfaces } from '@/services/surfaces';

export type FakeSurfaces = Surfaces & {
  /** The preview throwing on every render until `restorePreview`, to reach its own boundary (CD19). */
  crashPreview(): void;
  /** The preview renders again; Show preview then brings it back (I4). */
  restorePreview(): void;
};

/** Plain elements tests can find; `react` only, so node tests can build ports too. Render them to use them. */
export function createFakeSurfaces(): FakeSurfaces {
  let previewCrashing = false;
  function Preview() {
    if (previewCrashing) throw new Error('preview crashed');
    return createElement('div', { 'data-testid': 'preview' });
  }
  return {
    Preview,
    crashPreview: () => {
      previewCrashing = true;
    },
    restorePreview: () => {
      previewCrashing = false;
    },
  };
}
