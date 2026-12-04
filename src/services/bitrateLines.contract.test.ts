import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import list from '../../modules/capture-engine/src/scrub/allow-list.json';
import vectors from '../../modules/capture-engine/src/scrub/bitrate-lines.json';
import { fitLine } from '@/services/recordContract';

/**
 * N65: the `bitrate` line names the encoder's target (`target`) when it is not the desired output (`to`), and the
 * measured ratio of the encoder's output to its target (`headroom`) when it is not 1.0, and a move of the ratio alone is
 * reason `overshoot`. Both keys are the record contract's already, as numbers, so the web admits the lines unchanged:
 * native pins the file to SessionRecord's output (BitrateLinesVectorsTest), and this validates it against the vendored
 * contract, which is closed (additionalProperties false).
 */
const contract = JSON.parse(
  readFileSync(new URL('../../contracts/capture-record.v1.json', import.meta.url), 'utf8'),
) as { readonly $id: string };
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const admitsLine = ajv.compile(contract);

const parsed = vectors.lines.map(({ line }) => JSON.parse(line) as Record<string, unknown>);

describe('the bitrate line with the target asked and the ratio, against the record contract', () => {
  it('holds an overshoot, a raise, a new network and a drop, each naming the target asked and the ratio', () => {
    expect(vectors.lines).toHaveLength(4);
    expect(parsed.map((line) => line.reason)).toEqual([
      'overshoot',
      'raise',
      'new-network',
      'drop-restored',
    ]);
    for (const line of parsed) {
      expect(line.kind).toBe('bitrate');
      expect(typeof line.target).toBe('number');
      expect(typeof line.headroom).toBe('number');
    }
    // Fix round 1: an overshoot line is said at most once a minute, with the re-asks since the last one.
    expect(parsed[0].count).toBe(1);
  });

  it.each(vectors.lines)('admits $why', ({ line }) => {
    const value: unknown = JSON.parse(line);
    expect(admitsLine(value), JSON.stringify(admitsLine.errors)).toBe(true);
    expect(fitLine(line)).toBe(line);
  });

  it('refuses a ratio written as text, which is why native writes it as a number', () => {
    expect(admitsLine({ ...parsed[0], headroom: '1.095' })).toBe(false);
  });

  it('lists both keys as scalars and the overshoot word in the reasons', () => {
    expect(Object.keys(list.scalars)).toEqual(expect.arrayContaining(['target', 'headroom']));
    expect(list.reasons.reason).toContain('overshoot');
  });
});
