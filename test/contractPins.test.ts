import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { listFiles, OURS } from '../scripts/vendor-contracts.mjs';

/**
 * The pin (plan D spec §3.1, owner ruling R7: pin only, verified offline, never a fetch of the web repo).
 *
 * contracts/ is a byte copy of the web's capture contracts (docs/contracts, the phone's files only: plan D spec §3.1) at
 * one commit, written by `pnpm contracts:vendor`, which records every file's sha256 in contracts/VENDORED.json. This
 * test holds the folder to that record, file for file.
 *
 * The other side of the pin is the web's own: its capture-contract.test.ts pins the thirteen schemas. Those thirteen
 * values and the commit are copied below BY HAND from apps/web/src/server/api-v1/__tests__/capture-contract.test.ts:57-91,
 * so a re-vendor cannot quietly move both sides at once. WEB_COMMIT is the commit actually vendored (plan D1, D-10).
 *
 * The commit is 4abc73bfd9, web main's merge of PR #1363. Its capture contracts are byte-identical to PR #1357's merge
 * into main (8bb7381663), which brought the only move since d6091d03fc: the scoring link's wording
 * (capture-scoring-link.v1: `label` and the `no_match` prose follow O10 as amended 2026-12-01, a court code's link being
 * its match in play first, else its next called, else none; no field, enum or shape moved). Before it:
 * The commit was d6091d03fc, web branch feat/court-vs-own-code (f06a224b52 first; review fixes moved no contract file) (whoever goes first wins: a match's own code is refused on
 * its first claim beat with 409 `court_streamed` while its court's Stream switch is on and the court has a live link;
 * the word joins the shared refusal list of the beat, descriptor, start and scoring-link contracts; two fixtures). Web
 * main's merge of that PR (#1359, bfc4ff83f2) holds the same bytes, so the `court_streamed` files were not touched
 * again. No other schema moved. Before it:
 * The commit was d18ef21ab2, web main's merge of PR #1345 (a court code's scoring link is its match in play first, else
 * its next called: the order, not the shape, so no contract text moved). Its thirteen capture schemas and their
 * fixtures are byte-identical to 037b219270's; only relay-job.v1, which is not the phone's, moved in between, and the
 * web's own pins are the same thirteen values. Before it, 037b219270, web main's merge of PR #1339
 * (feat/sponsor-airtime-web). Its docs/contracts tree is
 * byte-identical to the branch commit vendored first, e85a504bca (tree 6fe12e5921, the controller's ruling of
 * 2026-11-30 to build against the branch): it adds capture-overlay-title.v1 (the score page's whole title channel:
 * Stage A's four words, card-on and card-off, the moment id, the 128 cap and the queue rule; 30 fixtures) and
 * capture-sponsor-proof.v1 (the phone's overlay-only proof: the body, its two answers, eleven refusal words and two
 * retryable words; 32 fixtures). No other file moved.
 * Before it, cb03490fcc, web main's squash-merge of PR #1328 (Stage A, the phone-hosted score page): the record
 * contract drops `overlayUrl` (the score page's address carries its key, a credential) and adds S6, an unmasked
 * `[?&]key=` query value, to `$defs.secretShaped`; three fixtures. Its docs/contracts tree is byte-identical to the PR head
 * vendored first, e20916c777 (tree e29577ad). Before it, e3515ef967b8, the branch commit with T50's profile, codecLevel and entropy. Before
 * that, 55d5bcc87d, web main's merge of PR #1301 (Seazn-hosted video: the beat answer's optional `realtime`
 * and `delivery`, the day read's `live_seazn`, the realtime door's contract capture-matchday-realtime.v1, and the
 * start refusal's 503 `unavailable` Retry-After wording, a description only). Before it, 1cec787a09, web main's merge of PR #1265 (the court device check of 2026-11-19): the beat's
 * `$defs.refusal` with 426 `app_outdated` (a court claim from a build below the server's court minimum), the word on
 * the shared refusal list of the descriptor, start and scoring-link contracts, and the waiting answer's `autoRefusal`
 * word `match_stopped` on the beat and the descriptor; three fixtures. Before it, a74084cdec, web main's merge of PR
 * #1247 (a court's refused automatic start on the phone, E2, 2026-11-17): the waiting answer's optional `autoRefusal`
 * word on the beat and the descriptor, omitted and never null; six fixtures with it. Before it, c0577abb7, web main's merge of PR #1235 (court stream, spec 2026-11-14): the
 * descriptor's optional `court {name}`, the beat answer's optional `next {label, scheduledStart}`, the scoring link's
 * `ok.label`, the `no_match` refusal on scoring-link and start, and a court code's QR `exp`; ten fixtures with them. Before it,
 * a976b266c, web main with PR #1217 merged (a called match is the court's `now`; the candidate's `first_in_queue`).
 * Before it, 1f27d2f77, the tip of PR #1217's branch. Before it, 1e8dc1deb, web main's merge of PR #1212, which added the candidate's `called` to
 * capture-matchday-call.v1. Before it, web PR #1207 (merged as 3ec69fc71) added the day
 * read's `round_tag`, `home_slot`, `away_slot`, the approval's `waiting` and the code's `can_call`, and the call
 * contract (capture-matchday-call.v1: candidates, preview, call, Undo). Before it, 81c0446cc (web main, MD-1
 * merged as #1140; Task 6 added the approval review and approve, capture-matchday-approval.v1, with its fixtures,
 * reworded the day read's and the open's descriptions, and made the row summary the desk's short score, "1–1 · 14–9");
 * the six before them are as web #1037 left them.
 *
 * relay-job.v1 sits beside them and is not the phone's: the script takes only the capture contracts.
 */
const WEB_COMMIT = '4abc73bfd94592b27e3cef95ba9946dc1aa15b19';
const WEB_PINS: Readonly<Record<string, string>> = {
  'capture-qr.v2.json': '0943072e30489dad04822cf266cc62d4e004e3a2ef46fe20e712a274ae272fbe',
  'capture-descriptor.v1.json': '1959c34509070d2136e68f31a4ca6aeade521331a1608c26c4fae8152b09c50f',
  'capture-beat.v1.json': '6e5c2a31d107adffbf4a4d0eab226407d5127caebc875353c68a00cd888add71',
  'capture-start.v1.json': 'b10e8903adea5eb151a88115f47197b0fb69faa0f02a3051893985fd93305719',
  'capture-scoring-link.v1.json':
    'a7eed0e897749383dfc84b053c7b826bd002d4aadabbdc4ed7596c3273c153d8',
  'capture-record.v1.json': 'aefad4064090a62ffd0948a1ad9bead8679566dfcc680afbac8d9809c62607ee',
  'capture-matchday-day.v1.json':
    'e1cf16d557bfb7b8a90497df22c2c4e44172ba0f555d91b592a8463b2dc60330',
  'capture-matchday-open.v1.json':
    '760028bf99e5cf74ee033f5613fa43477677cef318ecdf739c0b62e2fc21c0c0',
  'capture-matchday-approval.v1.json':
    '279ff1488a1108b3667f9e2f11f559579382f83b238d91da65440c810189f69c',
  'capture-matchday-realtime.v1.json':
    '69cf50b5d21af717c91423c3a9d941eb53c8e63f9097af54a31a9b5370cc130a',
  'capture-matchday-call.v1.json':
    '0f195d93e2f8cda7cdbaf2c0b84e3f1f3e132e9371c5821201ff86d4f07af796',
  'capture-overlay-title.v1.json':
    '1a6ba07c6a7ad9ad26a6d8013cf2d2634114892675cbf0091ad7473d58725982',
  'capture-sponsor-proof.v1.json':
    'b17cbaf249e5e1174d0ce0057a0dfe283b5644b427739cdef72d75c86bf2c2ea',
};

const root = new URL('../contracts/', import.meta.url);
/** Hashed here with node:crypto, not with the script's helper: the check does not lean on what wrote the record. */
const sha256 = (path: string) =>
  createHash('sha256')
    .update(readFileSync(new URL(path, root)))
    .digest('hex');
const vendored = JSON.parse(readFileSync(new URL('VENDORED.json', root), 'utf8')) as {
  readonly web: string;
  readonly files: Readonly<Record<string, string>>;
};
const onDisk = listFiles(fileURLToPath(root)).filter((path) => !OURS.includes(path));

describe('the vendored contracts, pinned (plan D spec §3.1, R7)', () => {
  it('pins 411 files: the thirteen schemas and 398 fixtures (moves only with a re-vendor)', () => {
    const pinned = Object.keys(vendored.files);
    expect(pinned).toHaveLength(411);
    expect(pinned.filter((path) => !path.includes('/'))).toHaveLength(13);
  });

  it('holds exactly the pinned files: none missing, none extra', () => {
    expect(onDisk).toEqual(Object.keys(vendored.files).sort());
  });

  it.each(Object.entries(vendored.files))('%s is byte for byte its pin', (path, pin) => {
    expect(sha256(path)).toBe(pin);
  });

  it('is the web commit this test names', () => {
    expect(vendored.web).toBe(WEB_COMMIT);
  });

  it.each(Object.entries(WEB_PINS))(
    "%s: the web's own pin, VENDORED.json's and the file agree",
    (file, web) => {
      expect(vendored.files[file]).toBe(web);
      expect(sha256(file)).toBe(web);
    },
  );

  it('holds the same thirteen schemas the web pins, no more and no fewer', () => {
    expect(onDisk.filter((path) => !path.includes('/'))).toEqual(Object.keys(WEB_PINS).sort());
  });
});
