import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import list from '../../modules/capture-engine/src/scrub/allow-list.json';
import vectors from '../../modules/capture-engine/src/scrub/egress-lines.json';
import { fitLine } from '@/services/recordContract';

/**
 * N62, N57 and N63: the srt-stats, ts-pad and ts-pcr lines, exactly as native writes them (EgressLinesVectorsTest pins
 * the file to SessionRecord's output), are admitted by the web's vendored record contract. A line object there is closed
 * (additionalProperties false) and `bytes` is narrowed to an integer of at least 0: a key it does not list, or a null
 * `bytes`, makes the web drop the whole line, so either reds here first.
 */
const contract = JSON.parse(
  readFileSync(new URL('../../contracts/capture-record.v1.json', import.meta.url), 'utf8'),
) as { readonly $id: string };
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const admitsLine = ajv.compile(contract);

const parsed = vectors.lines.map(({ line }) => JSON.parse(line) as Record<string, unknown>);

describe('the srt-stats, ts-pad and ts-pcr lines against the record contract', () => {
  it('holds the three kinds, a srt-stats line with no bytes and a ts-pcr line with a null ms', () => {
    expect(vectors.lines).toHaveLength(6);
    expect(new Set(parsed.map((line) => line.kind))).toEqual(
      new Set(['srt-stats', 'ts-pad', 'ts-pcr']),
    );
    expect(parsed.some((line) => line.kind === 'srt-stats' && !('bytes' in line))).toBe(true);
    expect(parsed.some((line) => line.kind === 'ts-pcr' && line.ms === null)).toBe(true);
  });

  it.each(vectors.lines)('admits $why', ({ line }) => {
    const value: unknown = JSON.parse(line);
    expect(admitsLine(value), JSON.stringify(admitsLine.errors)).toBe(true);
    expect(fitLine(line)).toBe(line);
  });

  it('refuses a srt-stats line whose bytes is null, which is why native leaves the key out', () => {
    const withNull = { ...parsed[1], bytes: null };
    expect(admitsLine(withNull)).toBe(false);
  });

  it('lists the three kinds in the allow-list', () => {
    expect(Object.keys(list.kinds)).toEqual(
      expect.arrayContaining(['srt-stats', 'ts-pad', 'ts-pcr']),
    );
  });
});
