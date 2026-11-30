import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import vectors from './wire/sponsor-proof-vectors.json';

type Statuses = { readonly properties: Readonly<Record<string, { readonly const: number }>> };
type Retryable = { readonly prefixItems: readonly { readonly const: string }[] };

const contract = JSON.parse(
  readFileSync(
    new URL('../../../contracts/capture-sponsor-proof.v1.json', import.meta.url),
    'utf8',
  ),
) as { $id: string; $defs: { statuses: Statuses; retryable: Retryable } };
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
ajv.addSchema(contract);
const request = ajv.getSchema(contract.$id)!;
const ok = ajv.getSchema(`${contract.$id}#/$defs/ok`)!;
const refusal = ajv.getSchema(`${contract.$id}#/$defs/refusal`)!;

type RequestRow = {
  readonly why: string;
  readonly body: unknown;
  readonly contractValid?: boolean;
  readonly schemaValid?: boolean;
};
type AnswerRow = {
  readonly why: string;
  readonly status: number;
  readonly body?: { readonly code?: string };
  readonly rawBody?: string;
  readonly expected: string;
  readonly contractValid?: boolean;
};
const requests = vectors.requests as readonly RequestRow[];
const answers = vectors.answers as readonly AnswerRow[];
const jsonAnswers = answers.filter((row) => row.body !== undefined);

/** The contract's own retry rule, read from its prose's numbers: 429 retries, every other 4xx is final, a 5xx retries. */
const kindOf = (status: number): string =>
  status === 429 ? 'retry' : status >= 400 && status < 500 ? 'refused' : 'retry';

describe('the made-up sponsor-proof bodies are the contract’s shapes', () => {
  it('holds 6 request rows and 15 answer rows, 14 of them JSON (the portal page has none)', () => {
    expect(requests).toHaveLength(6);
    expect(answers).toHaveLength(15);
    expect(jsonAnswers).toHaveLength(14);
  });

  it.each(requests.map((row) => [row.why, row] as const))('request: %s', (_why, row) => {
    expect(request(row.body)).toBe(row.contractValid ?? row.schemaValid ?? true);
  });

  it.each(jsonAnswers.map((row) => [row.why, row] as const))('answer: %s', (_why, row) => {
    const validate = row.status >= 200 && row.status < 300 ? ok : refusal;
    expect(validate(row.body)).toBe(row.contractValid ?? true);
  });
});

describe('every refusal word of the contract has its answer row', () => {
  const statuses = Object.entries(contract.$defs.statuses.properties).map(
    ([word, { const: status }]) => [word, status] as const,
  );
  const retryable = contract.$defs.retryable.prefixItems.map((item) => item.const);

  it('reads eleven words and two retryable ones', () => {
    expect(statuses).toHaveLength(11);
    expect(retryable).toEqual(['rate_limited', 'unavailable']);
  });

  it.each(statuses)('%s answers %i, one row, of the kind its status says', (word, status) => {
    const rows = answers.filter((row) => row.body?.code === word);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe(status);
    expect(rows[0]!.expected).toBe(kindOf(status));
  });

  it('the words that retry are exactly the contract’s retryable ones', () => {
    const retried = statuses
      .filter(([, status]) => kindOf(status) === 'retry')
      .map(([word]) => word);
    expect(retried).toEqual(retryable);
  });
});
