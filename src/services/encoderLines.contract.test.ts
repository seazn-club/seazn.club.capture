import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import list from '../../modules/capture-engine/src/scrub/allow-list.json';
import vectors from '../../modules/capture-engine/src/scrub/encoder-lines.json';
import { fitLine } from '@/services/recordContract';

/**
 * Spec 2026-11-25-encoder-diagnostics §4: the encoder-format and encoder-dump lines, exactly as native writes them
 * (EncoderLinesVectorsTest pins the file to SessionRecord's output), are admitted by the web's vendored record contract.
 * A line object there is closed (additionalProperties false): a key it does not list makes the web drop the whole line,
 * so a new key on either line reds here first.
 */
const contract = JSON.parse(
  readFileSync(new URL('../../contracts/capture-record.v1.json', import.meta.url), 'utf8'),
) as { readonly $id: string };
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const admitsLine = ajv.compile(contract);

describe('the encoder diagnostics lines against the record contract', () => {
  it('holds one case for each line native writes', () => {
    expect(vectors.lines).toHaveLength(4);
    expect(
      new Set(vectors.lines.map(({ line }) => (JSON.parse(line) as { kind: string }).kind)),
    ).toEqual(new Set(['encoder-format', 'encoder-dump']));
  });

  it.each(vectors.lines)('admits $why', ({ line }) => {
    const parsed: unknown = JSON.parse(line);
    expect(admitsLine(parsed), JSON.stringify(admitsLine.errors)).toBe(true);
    expect(fitLine(line)).toBe(line);
  });

  it('lists both kinds in the allow-list', () => {
    expect(Object.keys(list.kinds)).toEqual(
      expect.arrayContaining(['encoder-format', 'encoder-dump']),
    );
  });

  // T50 (web e3515ef967b8) lists `profile`, `codecLevel` and `entropy`, and the phone's schema now admits them. The phone
  // keeps writing `state` as one word until seaznstream confirms prod has T50: a prod server without the keys would
  // refuse the line and drop the broadcast's later lines. The vectors are pinned to SessionRecord's output
  // (EncoderLinesVectorsTest), so this reads the keys native emits.
  it("the phone's encoder line carries no profile, codecLevel or entropy key until prod has T50", () => {
    const formats = vectors.lines
      .map(({ line }) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.kind === 'encoder-format');
    expect(formats.length).toBeGreaterThan(0);
    for (const line of formats) {
      expect(
        Object.keys(line).filter((key) => ['profile', 'codecLevel', 'entropy'].includes(key)),
      ).toEqual([]);
      expect(Object.keys(line).sort()).toEqual(['at', 'kind', 'mode', 'source', 'state']);
    }
  });
});
