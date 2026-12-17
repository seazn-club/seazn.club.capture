import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tokenTag } from '@/domain/credentials/tokenTag';
import type { UploadCredential } from '@/domain/credentials/uploadCredential';
import { createLogger } from '@/services/logger';
import { createRecordSendFlight } from '@/services/recordSendFlight';
import { createRecordUploadPort, type PostFetch } from '@/services/recordUploadPort';
import { createRingRecord } from '@/services/sessionRecord';
import {
  createFakeRecordFile,
  createFakeRecordUpload,
  createFakeUploadCredential,
} from '../../test/fakePorts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const settle = () => vi.advanceTimersByTimeAsync(10);

/** Made up (AGENTS §13): belongs to no code. */
const CREDENTIAL: UploadCredential = {
  codeUrl: 'https://stg.seaznsports.com/api/v1/capture/codes/abcdefghjkmn',
  token: 'made-up-token',
  expiresAtMs: null,
};

function rig(credential: UploadCredential | null = CREDENTIAL) {
  const credentials = createFakeUploadCredential(credential);
  const upload = createFakeRecordUpload();
  const record = createRingRecord();
  const recordFile = createFakeRecordFile();
  const flight = createRecordSendFlight({ credentials, upload, record, recordFile });
  return { credentials, upload, record, recordFile, flight };
}

// Important 3 of the Batch 6 review: the request lives in the ports, built once, so a rotation or a way out and back
// (which remount the row) neither loses the ref nor lets a second upload start.
describe('the record send flight (R3)', () => {
  it('knows nothing of the credential until it is read, then says whether one is in hand', async () => {
    const r = rig();
    expect(r.flight.getSnapshot()).toEqual({ state: { kind: 'idle' }, available: null });
    r.flight.refresh();
    await settle();
    expect(r.flight.getSnapshot().available).toBe(true);
    r.credentials.give(null);
    r.flight.refresh();
    await settle();
    expect(r.flight.getSnapshot().available).toBe(false);
  });

  it('sends once while a send is in flight, tells its subscribers, and keeps the ref after', async () => {
    const r = rig();
    const heard = vi.fn();
    const off = r.flight.subscribe(heard);
    r.upload.hold();
    r.flight.send();
    r.flight.send();
    await settle();
    r.flight.send();
    expect(r.upload.calls).toBe(1);
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'sending' });
    r.upload.release();
    await settle();
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'sent', ref: 'R-TEST' });
    expect(heard).toHaveBeenCalled();
    off();
    heard.mockClear();
    r.flight.send();
    await settle();
    expect(heard).not.toHaveBeenCalled();
    expect(r.upload.calls).toBe(2);
  });

  it('a credential gone by the send sends nothing, and says none is in hand', async () => {
    const r = rig(null);
    r.flight.send();
    await settle();
    expect(r.upload.calls).toBe(0);
    expect(r.flight.getSnapshot()).toEqual({ state: { kind: 'idle' }, available: false });
  });

  it('a send that throws is failed, and the next one goes', async () => {
    const r = rig();
    vi.spyOn(r.upload, 'send').mockRejectedValueOnce(new Error('broken port'));
    r.flight.send();
    await settle();
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'failed', why: 'retry' });
    r.flight.send();
    await settle();
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'sent', ref: 'R-TEST' });
  });
});

// Fix round 1 of Batch 11 (the controller's ruling 8): a failure another try cannot change (401, 404, 413, a contract
// mismatch) says so, and why; one it can (the network, a timeout, 429, a 5xx) keeps "try again". The classes are the
// ruling's, typed here.
// N38 (the controller's ruling, 2026-10-12): the flight hands the port the ring's pinned lines first, then its newest,
// 1,000 in all (the contract's limit), never the ring alone. recordPins.test.ts holds the rule; this, the wiring.
describe('what the flight hands the port (N38)', () => {
  /** Native's lines, made up (AGENTS §13): the tag and the sid belong to nothing. */
  const PAIR =
    '{"at":"2026-10-12T21:00:00.000Z","kind":"pair","claim":"new","slot":0,"tokenTag":"c980ff38","stopped":false}';
  const START =
    '{"at":"2026-10-12T21:00:01.000Z","kind":"broadcast-start","sid":"5f2c8a1e-3b4d-4e6f-8a9b-0c1d2e3f4a5b","cause":"organiser"}';
  const beats = Array.from(
    { length: 3_000 },
    (_, n) => `{"at":"2026-10-12T21:10:00.000Z","kind":"beats","sent":${n}}`,
  );

  it('the pair and its broadcast-start first, then the newest 998, and the same again on a second send', async () => {
    const r = rig();
    for (const line of [PAIR, START, ...beats]) r.record.appendLine(line);
    r.flight.send();
    await settle();
    r.flight.send();
    await settle();
    expect(r.upload.sent.map((send) => send.lines)).toEqual([
      [PAIR, START, ...beats.slice(-998)],
      [PAIR, START, ...beats.slice(-998)],
    ]);
  });

  // R-MA1P's send came 10 s after a Stop (the controller's amendment to the N38 ruling, 2026-10-13): the window had
  // ended, and its ending line is still in the ring, so the pins still lead.
  it('after a Stop (ended, final-beat, reset) the pair and its start still lead', async () => {
    const r = rig();
    const stop = [
      '{"at":"2026-10-12T21:20:00.000Z","kind":"ended","reason":"operator-stopped","wasLive":true}',
      '{"at":"2026-10-12T21:20:00.100Z","kind":"final-beat","result":"answered","status":200}',
      '{"at":"2026-10-12T21:20:00.200Z","kind":"reset"}',
    ];
    for (const line of [PAIR, START, ...beats.slice(0, 1_500), ...stop]) r.record.appendLine(line);
    r.flight.send();
    await settle();
    expect(r.upload.sent[0]?.lines).toEqual([PAIR, START, ...beats.slice(505, 1_500), ...stop]);
  });
});

describe('a failure says whether another try can help', () => {
  it.each([
    ['failed', null, 'retry'],
    ['failed', 503, 'retry'],
    ['rate-limited', 429, 'retry'],
    ['unauthorised', 401, 'ended'],
    ['not-found', 404, 'not-found'],
    ['too-large', 413, 'too-large'],
    ['too-large', null, 'too-large'],
    ['invalid', 422, 'mismatch'],
    ['unreadable', 201, 'mismatch'],
    ['refused-local', null, 'mismatch'],
  ] as const)('%s (status %s) is failed, why: %s', async (result, status, why) => {
    const r = rig();
    r.upload.answer({ result, ref: null, status, bytes: 1 });
    r.flight.send();
    await settle();
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'failed', why });
  });

  it('a permanent failure can still be tried again: the next send goes', async () => {
    const r = rig();
    r.upload.answer({ result: 'not-found', ref: null, status: 404, bytes: 1 });
    r.flight.send();
    await settle();
    // The endpoint shipped in between.
    r.upload.answer({ result: 'sent', ref: 'R-TEST', status: 201, bytes: 1 });
    r.flight.send();
    await settle();
    expect(r.upload.calls).toBe(2);
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'sent', ref: 'R-TEST' });
  });
});

// R1-1 of the Batch 6 re-review: the flight outlives the row, so an answer must not outlive its code. A ref read out
// under the next code points the organiser at a record their console does not have.
describe('an answer belongs to the code it was sent under (R1-1)', () => {
  /** Another code's credential (made up). */
  const OTHER: UploadCredential = {
    codeUrl: 'https://stg.seaznsports.com/api/v1/capture/codes/zzzzzzzzzzzz',
    token: 'made-up-token-other',
    expiresAtMs: null,
  };
  const sentUnderX = async () => {
    const r = rig();
    r.flight.refresh();
    r.flight.send();
    await settle();
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'sent', ref: 'R-TEST' });
    return r;
  };

  it('a ref sent under one code is gone once another code is in hand', async () => {
    const r = await sentUnderX();
    r.credentials.give(OTHER);
    r.flight.refresh();
    await settle();
    expect(r.flight.getSnapshot()).toEqual({ state: { kind: 'idle' }, available: true });
  });

  it('a ref is gone once no credential is in hand: unpaired past its 24 h, or expired', async () => {
    const r = await sentUnderX();
    r.credentials.give(null);
    r.flight.refresh();
    await settle();
    expect(r.flight.getSnapshot()).toEqual({ state: { kind: 'idle' }, available: false });
  });

  it('a ref stays with its code after the code is dropped, inside the 24 h (the replaced phone)', async () => {
    const r = await sentUnderX();
    r.credentials.give({ ...CREDENTIAL, expiresAtMs: Date.now() + 60_000 });
    r.flight.refresh();
    await settle();
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'sent', ref: 'R-TEST' });
  });

  it('a failure under one code is gone once another code is in hand', async () => {
    const r = rig();
    r.upload.answer({ result: 'failed', ref: null, status: 500, bytes: 1 });
    r.flight.send();
    await settle();
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'failed', why: 'retry' });
    r.credentials.give(OTHER);
    r.flight.refresh();
    await settle();
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'idle' });
  });

  it('an answer that lands after another code came into hand is not shown under it', async () => {
    const r = rig();
    r.upload.hold();
    r.flight.send();
    await settle();
    r.credentials.give(OTHER);
    r.flight.refresh();
    await settle();
    r.upload.release();
    await settle();
    expect(r.flight.getSnapshot()).toEqual({ state: { kind: 'idle' }, available: true });
  });
});

// N53: Send reads native's record file (every line of every pairing, across an app restart), merged with the ring, and
// posts the lines the server files under the credential's code; with no file, the ring as before.
describe('what the flight hands the port with a record file (N53)', () => {
  const TAG = tokenTag(CREDENTIAL.token);
  const OTHER = tokenTag('made-up-token-of-another-code');
  const at = (second: number) => new Date(Date.UTC(2026, 10, 26, 20, 0, second)).toISOString();
  const line = (second: number, kind: string, extra = '') =>
    `{"at":"${at(second)}","kind":"${kind}"${extra}}`;
  const pair = (second: number, tag: string) =>
    line(second, 'pair', `,"claim":"new","tokenTag":"${tag}"`);
  const SID = '66753ccd-a784-4799-b0bf-5a80fb7f5e37';

  it("posts the code's lines from the file, those from before an app restart included, and none of another code's", async () => {
    const r = rig();
    const before = [
      pair(1, TAG),
      line(2, 'broadcast-start', `,"sid":"${SID}"`),
      line(3, 'live'),
      line(4, 'reset'),
    ];
    const theirs = [pair(5, OTHER), line(6, 'live')];
    const now = [pair(7, TAG), line(8, 'paired')];
    r.recordFile.give([...before, ...theirs, ...now]);
    // The ring since this launch: native's lines echoed, and JavaScript's from outside any pairing.
    for (const each of [line(0, 'app.start'), ...now]) r.record.appendLine(each);
    r.flight.send();
    await settle();
    expect(r.recordFile.reads).toBe(1);
    expect(r.upload.sent[0]?.lines).toEqual([...before, ...now]);
  });

  it("a ring line the file's rotation let go of, inside the code's window, still goes, once", async () => {
    const r = rig();
    const lost = line(3, 'intent.start');
    r.recordFile.give([pair(1, TAG), line(2, 'paired'), line(4, 'live')]);
    for (const each of [pair(1, TAG), line(2, 'paired'), lost, line(4, 'live')])
      r.record.appendLine(each);
    r.flight.send();
    await settle();
    expect(r.upload.sent[0]?.lines).toEqual([
      pair(1, TAG),
      line(2, 'paired'),
      lost,
      line(4, 'live'),
    ]);
  });

  it('no file (iOS, a stale build, a refused or late read) sends the ring as before', async () => {
    const r = rig();
    for (const each of [line(1, 'app.start'), line(2, 'live')]) r.record.appendLine(each);
    r.flight.send();
    await settle();
    expect(r.upload.sent[0]?.lines).toEqual([line(1, 'app.start'), line(2, 'live')]);
  });

  it('a file with nothing of the code (an empty input) sends the ring, never nothing', async () => {
    const r = rig();
    r.recordFile.give([]);
    r.record.appendLine(line(1, 'live'));
    r.flight.send();
    await settle();
    expect(r.upload.sent[0]?.lines).toEqual([line(1, 'live')]);
    r.recordFile.give([pair(2, OTHER), line(3, 'live')]);
    r.flight.send();
    await settle();
    expect(r.upload.sent[1]?.lines).toEqual([line(1, 'live')]);
  });

  it('a second tap while the file is read reads once and sends once', async () => {
    const r = rig();
    r.recordFile.give([pair(1, TAG)]);
    r.recordFile.hold();
    r.flight.send();
    await settle();
    r.flight.send();
    await settle();
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'sending' });
    r.recordFile.release();
    await settle();
    expect(r.recordFile.reads).toBe(1);
    expect(r.upload.calls).toBe(1);
    expect(r.flight.getSnapshot().state).toEqual({ kind: 'sent', ref: 'R-TEST' });
  });
});

// N53: the file's lines were scrubbed before native wrote them (`SessionRecord.append`), and the upload still fails
// closed: a token in any line of the code's sends nothing, so it never leaves the phone.
describe('a token in the record file never leaves (N53)', () => {
  it('a line of the code that names the token is refused before any request', async () => {
    const fetch = vi.fn<PostFetch>(async () => ({
      status: 201,
      json: async () => ({ ref: 'R-7K2Q' }),
    }));
    const upload = createRecordUploadPort({
      fetch,
      logger: createLogger({ record: createRingRecord(), now: () => 0 }),
      host: 'stg.seaznsports.com',
    });
    const recordFile = createFakeRecordFile();
    const tag = tokenTag(CREDENTIAL.token);
    recordFile.give([
      `{"at":"2026-11-26T20:00:01.000Z","kind":"pair","claim":"new","tokenTag":"${tag}"}`,
      `{"at":"2026-11-26T20:00:02.000Z","kind":"code","message":"Bearer ${CREDENTIAL.token}"}`,
    ]);
    const flight = createRecordSendFlight({
      credentials: createFakeUploadCredential(CREDENTIAL),
      upload,
      record: createRingRecord(),
      recordFile,
    });
    flight.send();
    await settle();
    expect(fetch).not.toHaveBeenCalled();
    expect(flight.getSnapshot().state).toEqual({ kind: 'failed', why: 'mismatch' });
  });
});
