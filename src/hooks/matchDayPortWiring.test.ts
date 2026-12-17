import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { matchDayPortFor } from '@/hooks/matchDayPortWiring';
import type { ScoringFetch } from '@/services/fetchScoringPort';
import { createLogger } from '@/services/logger';
import { createRingRecord } from '@/services/sessionRecord';
import { FIXTURE_DAY_TOKEN } from '../../test/fixtures/dayCode';

/** A server that is never reached, so what the port asked is all a test sees. */
function wiring(hosts: readonly string[]) {
  const asked: string[] = [];
  const fetch: ScoringFetch = async (url) => {
    asked.push(url);
    return { status: 503, headers: { get: () => null }, text: async () => '' };
  };
  const logger = createLogger({ record: createRingRecord(), now: () => 0 });
  return { port: matchDayPortFor({ fetch, logger, hosts }), asked };
}

/**
 * The inert seam (AGENTS §13, class 1): `createNativePorts` is not run by any test, so the rule it wires lives in this
 * one function and is tested here: the code's token goes only to the build's own host, `hosts[0]`, and a build that
 * has none sends nowhere.
 */
describe('which host the composition root’s Match Day port trusts', () => {
  it('the build’s own host, and no other', async () => {
    const { port, asked } = wiring(['stg.seaznsports.com']);
    await port.day({ origin: 'https://stg.seaznsports.com', token: FIXTURE_DAY_TOKEN });
    await port.day({ origin: 'https://seaznsports.com', token: FIXTURE_DAY_TOKEN });
    expect(asked).toEqual(['https://stg.seaznsports.com/api/v1/match-day-code']);
  });

  it('the production build’s host is production’s alone', async () => {
    const { port, asked } = wiring(['seaznsports.com']);
    await port.day({ origin: 'https://stg.seaznsports.com', token: FIXTURE_DAY_TOKEN });
    await port.day({ origin: 'https://seaznsports.com', token: FIXTURE_DAY_TOKEN });
    expect(asked).toEqual(['https://seaznsports.com/api/v1/match-day-code']);
  });

  // MD-2 Task 2b: review and approve left Task 3's offline stub; the port the app is given asks for them.
  it('asks the review and the approve on the build’s own host, not a stub', async () => {
    const { port, asked } = wiring(['stg.seaznsports.com']);
    const code = { origin: 'https://stg.seaznsports.com', token: FIXTURE_DAY_TOKEN };
    const stage = '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
    await port.review(code, 'swiss', stage);
    await port.approve(code, 'draw', stage, 'h', null);
    expect(asked).toEqual([
      `https://stg.seaznsports.com/api/v1/match-day-code/approvals/swiss/${stage}`,
      `https://stg.seaznsports.com/api/v1/match-day-code/approvals/draw/${stage}`,
    ]);
  });

  it('a build with no host sends nowhere', async () => {
    const { port, asked } = wiring([]);
    const answer = await port.day({
      origin: 'https://stg.seaznsports.com',
      token: FIXTURE_DAY_TOKEN,
    });
    expect(answer).toEqual({ ok: false, offline: true });
    expect(asked).toEqual([]);
  });
});

/**
 * Task 2b review M2: `createNativePorts` is run by no test, so the line that wires the REAL Match Day port into
 * `Ports.matchDay` is read from its source: the property `matchDay` is `matchDayPortFor({ fetch, logger, hosts })`, built
 * once, with the same `logger` and `hosts` the other ports are given, and never the fake or a stub.
 */
function wiringOf(source: string) {
  const file = ts.createSourceFile('nativePorts.ts', source, ts.ScriptTarget.Latest, true);
  const found: { callee: string; args: string[]; fetch: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText(file) === 'matchDay') {
      const call = node.initializer;
      if (ts.isCallExpression(call)) {
        const object = call.arguments[0];
        const props =
          object !== undefined && ts.isObjectLiteralExpression(object) ? object.properties : [];
        const fetchProp = props.find((p) => p.name?.getText(file) === 'fetch');
        found.push({
          callee: call.expression.getText(file),
          args: props.map((p) => p.getText(file)),
          fetch: fetchProp === undefined ? '' : fetchProp.getText(file),
        });
      } else found.push({ callee: node.initializer.getText(file), args: [], fetch: '' });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('the real createNativePorts wires the real Match Day port (review M2)', () => {
  it('Ports.matchDay is matchDayPortFor over fetch, the logger and the hosts, once', () => {
    const source = readFileSync(join(__dirname, 'nativePorts.ts'), 'utf8');
    expect(wiringOf(source)).toEqual([
      {
        callee: 'matchDayPortFor',
        args: ['fetch: (url, init) => fetch(url, init)', 'logger', 'hosts'],
        fetch: 'fetch: (url, init) => fetch(url, init)',
      },
    ]);
  });

  it('the probe sees a fake wired in its place (the rule can fire)', () => {
    expect(wiringOf('const p = { matchDay: createFakeMatchDayPort() };')).toEqual([
      { callee: 'createFakeMatchDayPort', args: [], fetch: '' },
    ]);
  });
});
