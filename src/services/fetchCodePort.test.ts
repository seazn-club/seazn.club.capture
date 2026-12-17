import { afterEach, describe, expect, it, vi } from 'vitest';
import { CODE_TIMEOUT_MS, codeUrl, createFetchCodePort } from '@/services/fetchCodePort';
import type { FetchLike, FetchResponse } from '@/services/httpAsk';
import { createLogger } from '@/services/logger';
import { parseRecordLine, createRingRecord } from '@/services/sessionRecord';

// Made up, inside capture-qr.v2 and capture-descriptor.v1 (web 5bb72e8a2).
const TOKEN = 'tok-9f3c2a7e5b1d4680ab';
const CODE = { code: 'fx42hmnp7k2q', slot: 1, token: TOKEN, expiresAt: null };
const NOW = Date.parse('2026-10-03T13:00:00Z');

const waiting = (overrides: Record<string, unknown> = {}) => ({
  state: 'waiting',
  code: 'fx42hmnp7k2q',
  label: 'Example Town v Sample CC',
  venueTimezone: 'Europe/London',
  autoAllowed: true,
  destinationName: null,
  pollSeconds: 60,
  heartbeatUrl: 'https://stg.seaznsports.com/api/v1/capture/codes/fx42hmnp7k2q/beats',
  startUrl: 'https://stg.seaznsports.com/api/v1/capture/codes/fx42hmnp7k2q/start',
  ...overrides,
});

/** `$defs.refusal`: what the server sends with every refusal (capture-descriptor.v1). */
const refusalBody = (code: string) => ({ code, message: 'a developer string' });

const respond = (
  status: number,
  body: unknown = null,
  headers: Record<string, string> = {},
): FetchResponse => ({
  status,
  headers: { get: (name) => headers[name] ?? null },
  text: async () => JSON.stringify(body),
});

/** A body as the wire carries it, and the URL the platform says it answered from. */
const raw = (status: number, text: string, url?: string): FetchResponse => ({
  status,
  headers: { get: () => null },
  text: async () => text,
  ...(url === undefined ? {} : { url }),
});

/** A captive portal's page, or an edge's: no JSON at all. */
const html = (status: number): FetchResponse => ({
  status,
  headers: { get: () => null },
  text: async () => '<!doctype html><title>Sign in to the venue Wi-Fi</title>',
});

function portOver(fetch: FetchLike, origin = 'https://stg.seaznsports.com') {
  const record = createRingRecord();
  const calls: Parameters<FetchLike>[] = [];
  const port = createFetchCodePort({
    origin,
    fetch: (url, init) => {
      calls.push([url, init]);
      return fetch(url, init);
    },
    logger: createLogger({ record, now: () => 0 }),
    now: () => NOW,
  });
  const entries = () => record.lines().map(parseRecordLine);
  return { ask: () => port.check(CODE), port, calls, record, entries };
}

const answering =
  (response: FetchResponse): FetchLike =>
  async () =>
    response;

afterEach(() => vi.useRealTimers());

describe('the code port (amendment §2, the Home outcome table)', () => {
  it('asks GET code with ?slot= and no phone, the token as Bearer, never cached (D3)', async () => {
    const { ask, calls } = portOver(answering(respond(200, waiting())));
    await ask();
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0] ?? [];
    expect(url).toBe('https://stg.seaznsports.com/api/v1/capture/codes/fx42hmnp7k2q?slot=1');
    expect(url).not.toContain('phone');
    expect(url).not.toContain(TOKEN);
    expect(init).toMatchObject({
      method: 'GET',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Cache-Control': 'no-store' },
    });
  });

  it('reads a waiting answer and a session-shaped one alike', async () => {
    expect(await portOver(answering(respond(200, waiting()))).ask()).toMatchObject({
      ok: true,
      value: { code: 'fx42hmnp7k2q', pollSeconds: 60 },
    });
    const session = waiting({
      state: 'live',
      sid: '6f1c2b7a-3d4e-4f50-8a9b-0c1d2e3f4a5b',
      cred: { srt: null, rtmps: {} },
    });
    expect(await portOver(answering(respond(200, session))).ask()).toMatchObject({
      ok: true,
      value: { code: 'fx42hmnp7k2q' },
    });
  });

  // D5, D7, D18: the server's word, each only with its refusal JSON naming it (X1).
  it.each([
    [401, 'code_ended', { kind: 'ended' }],
    [404, 'not_a_stream_code', { kind: 'not-found' }],
    [410, 'code_ended', { kind: 'ended' }],
    [422, 'invalid', { kind: 'invalid' }],
    [503, 'unavailable', { kind: 'offline' }],
    [500, 'unavailable', { kind: 'offline' }],
  ])('reads %i %s as %o', async (status, word, error) => {
    const answer = await portOver(answering(respond(status, refusalBody(word)))).ask();
    expect(answer).toEqual({ ok: false, error });
  });

  // X1: a captive portal at a ground must never tell the operator their code ended.
  it.each([
    ['an HTML 401', html(401)],
    ['an empty 401', respond(401)],
    ['a 401 naming another word', respond(401, refusalBody('not_a_stream_code'))],
    ['an HTML 404', html(404)],
    ['a 404 with no code', respond(404, { message: 'not found' })],
    ['a 404 naming another word', respond(404, refusalBody('code_ended'))],
    ['an HTML 410', html(410)],
    ['an empty 422', respond(422)],
    ['a 422 naming another word', respond(422, refusalBody('code_ended'))],
    ['an HTML 200', html(200)],
    ['a 200 with no JSON object', respond(200, null)],
    ['a 302 to a sign-in page', respond(302)],
  ])('reads %s as no connection', async (_why, response) => {
    const view = portOver(answering(response));
    expect(await view.ask()).toEqual({ ok: false, error: { kind: 'offline' } });
    expect(view.entries().map((entry) => entry.event)).toEqual(['code.error']);
  });

  it("reads 429's Retry-After, with or without a body", async () => {
    const answer = await portOver(answering(respond(429, null, { 'Retry-After': '7' }))).ask();
    expect(answer).toEqual({ ok: false, error: { kind: 'rate-limited', retryAfterS: 7 } });
    const bodied = respond(429, refusalBody('rate_limited'), { 'Retry-After': '120' });
    expect(await portOver(answering(bodied)).ask()).toEqual({
      ok: false,
      error: { kind: 'rate-limited', retryAfterS: 120 },
    });
  });

  it('refuses an answer for another code (the D3 guard, kept for the code)', async () => {
    const view = portOver(answering(respond(200, waiting({ code: 'fx42hmnp7k2r' }))));
    expect(await view.ask()).toEqual({ ok: false, error: { kind: 'invalid' } });
    expect(view.entries()[0]?.fields).toMatchObject({ problem: 'code-mismatch' });
  });

  it('refuses a 200 with an unknown state, no state, or a missing field', async () => {
    for (const body of [
      waiting({ state: 'paused' }),
      waiting({ state: undefined }),
      waiting({ label: undefined }),
    ]) {
      expect(await portOver(answering(respond(200, body))).ask()).toEqual({
        ok: false,
        error: { kind: 'invalid' },
      });
    }
  });

  it('refuses a beat URL off the build host whole', async () => {
    const foreignBeat = await portOver(
      answering(respond(200, waiting({ heartbeatUrl: 'https://evil.example/b' }))),
    ).ask();
    expect(foreignBeat).toEqual({ ok: false, error: { kind: 'invalid' } });
  });

  it('does not read an overlayUrl: a foreign one, a number or null answers whole, with nothing in the record (D2 §4.1)', async () => {
    for (const overlayUrl of ['https://evil.example/o', 42, null]) {
      const view = portOver(answering(respond(200, waiting({ overlayUrl }))));
      const read = await view.ask();
      expect(read).toMatchObject({ ok: true });
      expect(read.ok && 'overlayUrl' in read.value).toBe(false);
      expect(view.record.lines()).toEqual([]);
    }
  });

  it('reads production answers on the production host only', async () => {
    const prod = waiting({
      heartbeatUrl: 'https://seaznsports.com/api/v1/capture/codes/fx42hmnp7k2q/beats',
      startUrl: 'https://seaznsports.com/api/v1/capture/codes/fx42hmnp7k2q/start',
    });
    const read = await portOver(answering(respond(200, prod)), 'https://seaznsports.com').ask();
    expect(read).toMatchObject({ ok: true });
    expect(await portOver(answering(respond(200, prod))).ask()).toEqual({
      ok: false,
      error: { kind: 'invalid' },
    });
  });

  it('calls a network failure offline, and a server that never answers offline after 8 s', async () => {
    expect(await portOver(async () => Promise.reject(new Error('down'))).ask()).toEqual({
      ok: false,
      error: { kind: 'offline' },
    });
    vi.useFakeTimers();
    const hung = portOver(() => new Promise<FetchResponse>(() => undefined));
    let settled = false;
    const answer = hung.ask().then((value) => {
      settled = true;
      return value;
    });
    await vi.advanceTimersByTimeAsync(CODE_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await answer).toEqual({ ok: false, error: { kind: 'offline' } });
    expect(hung.entries()[0]?.fields).toMatchObject({ problem: 'timeout' });
  });

  it('records every refusal by kind and status, and never the token or the code', async () => {
    const view = portOver(answering(respond(404, refusalBody('not_a_stream_code'))));
    await view.ask();
    expect(view.entries()).toEqual([
      expect.objectContaining({
        event: 'code.error',
        level: 'warn',
        fields: { kind: 'not-found', status: 404 },
      }),
    ]);
    const text = view.record.lines().join('\n');
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('fx42hmnp7k2q');
  });

  it('holds no state between checks: a second check asks again', async () => {
    const view = portOver(answering(respond(200, waiting())));
    await view.ask();
    await view.ask();
    expect(view.calls).toHaveLength(2);
  });

  // Final review M7: native never follows a redirect and reads at most 64 KiB
  // (HttpAdapter.MAX_BODY_BYTES); the scan's check holds to the same two rules.
  it('asks never to follow a redirect, and refuses an answer reached by one anyway', async () => {
    const asked = 'https://stg.seaznsports.com/api/v1/capture/codes/fx42hmnp7k2q?slot=1';
    const view = portOver(answering(raw(200, JSON.stringify(waiting()), asked)));
    expect(await view.ask()).toMatchObject({ ok: true });
    expect(view.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
    // React Native's fetch (whatwg-fetch 3.6.20) ignores `redirect` and follows:
    // the URL it answered from is then not the one asked.
    const portal = portOver(
      answering(raw(200, JSON.stringify(waiting()), 'https://portal.example/login')),
    );
    expect(await portal.ask()).toEqual({ ok: false, error: { kind: 'offline' } });
    expect(portal.entries()).toEqual([
      expect.objectContaining({
        event: 'code.error',
        fields: { kind: 'offline', status: 200, problem: 'redirected' },
      }),
    ]);
    const sameHost = portOver(
      answering(raw(200, JSON.stringify(waiting()), 'https://stg.seaznsports.com/login')),
    );
    expect(await sameHost.ask()).toEqual({ ok: false, error: { kind: 'offline' } });
    expect(await portOver(answering(raw(200, JSON.stringify(waiting()), ''))).ask()).toMatchObject({
      ok: true,
    });
  });

  it('reads a body of exactly 64 KiB, and calls one byte more offline, never a body cut short', async () => {
    const CAP = 64 * 1024;
    // Padded to an exact UTF-8 length, counted by Node, not by the code under test.
    const padded = (bytes: number, unit: string) => {
      const base = JSON.stringify({ ...waiting(), pad: '' });
      const fill = bytes - Buffer.byteLength(base);
      const units = Math.floor(fill / Buffer.byteLength(unit));
      const text = JSON.stringify({
        ...waiting(),
        pad: unit.repeat(units) + 'a'.repeat(fill - units * Buffer.byteLength(unit)),
      });
      expect(Buffer.byteLength(text)).toBe(bytes);
      return text;
    };
    expect(await portOver(answering(raw(200, padded(CAP, 'a')))).ask()).toMatchObject({ ok: true });
    const over = portOver(answering(raw(200, padded(CAP + 1, 'a'))));
    expect(await over.ask()).toEqual({ ok: false, error: { kind: 'offline' } });
    expect(over.entries()[0]?.fields).toEqual({
      kind: 'offline',
      status: 200,
      problem: 'too-large',
    });
    // Two bytes a character: fewer characters than the cap, more bytes.
    const wide = padded(CAP + 1, 'é');
    expect(wide.length).toBeLessThan(CAP);
    expect(await portOver(answering(raw(200, wide))).ask()).toEqual({
      ok: false,
      error: { kind: 'offline' },
    });
    expect(await portOver(answering(raw(200, padded(CAP, 'é')))).ask()).toMatchObject({ ok: true });
    // A refusal's body is held to the cap too: one too long is no refusal.
    const long = portOver(
      answering(
        raw(404, JSON.stringify({ ...refusalBody('not_a_stream_code'), pad: 'a'.repeat(CAP) })),
      ),
    );
    expect(await long.ask()).toEqual({ ok: false, error: { kind: 'offline' } });
    expect(long.entries()[0]?.fields).toEqual({
      kind: 'offline',
      status: 404,
      problem: 'too-large',
    });
  });

  it("builds the code's URL for the saved code (D3), encoding the code", () => {
    expect(codeUrl('https://seaznsports.com', 'a b/c')).toBe(
      'https://seaznsports.com/api/v1/capture/codes/a%20b%2Fc',
    );
    expect(portOver(answering(respond(200))).port.codeUrl('fx42hmnp7k2q')).toBe(
      'https://stg.seaznsports.com/api/v1/capture/codes/fx42hmnp7k2q',
    );
  });
});
