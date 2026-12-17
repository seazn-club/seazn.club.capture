import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import { LANGS } from '@/i18n/language';
import { layout } from '@/ui/theme/tokens';

const png = readFileSync(new URL('./logo-wide-night.png', import.meta.url));

describe('the Seazn Sports night logo (spec §7)', () => {
  it("is the web repo's file, byte for byte", () => {
    // sha256 of seazn.club apps/web/public/logo-wide-night.png at web 6aeb40adf2 (817 × 280, 13.7 KB)
    expect(createHash('sha256').update(png).digest('hex')).toBe(
      '4619f864cfbd74cb317d603c603147dae64e4bf6b250939a137437d6888898f2',
    );
  });

  it("is drawn at spec §7's 70 high in portrait and Q2's 56 in landscape, as wide as its own aspect makes it", () => {
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20); // the PNG IHDR
    expect([width, height]).toEqual([817, 280]);
    expect(layout.logo).toEqual({ width: 204, height: 70 });
    expect(layout.logoLandscape).toEqual({ width: 163, height: 56 });
    for (const drawn of [layout.logo, layout.logoLandscape]) {
      expect(Math.round((drawn.height * width) / height)).toBe(drawn.width);
    }
  });

  it('is named "Seazn Sports" in all four languages: a brand is never translated', () => {
    const brands = { en, es, fr, nl };
    expect(LANGS).toHaveLength(4);
    for (const lang of LANGS)
      expect({ lang, brand: brands[lang].brand }).toEqual({ lang, brand: 'Seazn Sports' });
  });
});
