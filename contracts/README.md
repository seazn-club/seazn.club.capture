# Contracts

The web's capture contracts, vendored and pinned (plan D spec §3.1, owner ruling R7). The source of truth is the
web repo `seazn-club/seazn.club`, folder `docs/contracts/`. This folder is a byte copy of the phone's contracts in that
folder (`capture-*` and `fixtures/capture-*`) at one commit, and nothing here is edited by hand. The web keeps other
services' contracts there too (`relay-job.v1`, the compositor's); they are not the phone's and stay behind (owner,
2026-10-26, amending §3.1).

Vendored from web `4abc73bfd94592b27e3cef95ba9946dc1aa15b19` on 2026-12-05: 13 schemas and 398 fixtures, web main's
merge of PR #1363. Its capture contracts are byte-identical to web main's merge of PR #1357 (`8bb7381663`, the per-sport
overlay), which brought the only move since the last vendoring here (`d6091d03fc`, 2026-12-04): one file,
`capture-scoring-link.v1.json`, wording only. Its `label` and `no_match` prose follow O10 as amended 2026-12-01: a
court code's link is its match in play first, else its next called, else none. No field, enum or shape moved, and no
fixture changed. The 409 `court_streamed` refusal (web PR #1359, merged as `bfc4ff83f2`) was vendored at its branch
commit `d6091d03fc`: it joined the refusal lists of the beat, the descriptor, the start and the scoring link, with two
fixtures. Web main's merge holds the same bytes, so it moved nothing in this re-vendoring.

Before it, `037b21927088a2816b51b718c705eaa91645001a` on 2026-12-01: 13 schemas and 396 fixtures, web main's
merge of PR #1339 (`feat/sponsor-airtime-web`). Its contracts are byte-identical to the branch commit first vendored
here on 2026-11-30, `e85a504bcacb6dac23d75acf841dd54debf0b301` (the controller's ruling, so the phone's sponsor airtime
branch could build against it before the web merged). It added `capture-sponsor-proof.v1` (a sponsor proof's upload
and its answers) with its 32 fixtures and `capture-overlay-title.v1` (the score page's title channel: its words, the
moment id and `MAX_LENGTH`) with its 30, and moved no other vendored file. Before it, on
2026-11-30, `cb03490fccb68330f4a6827fa03b7c7168ad43e4`, web main's merge of Stage A (PR #1328), whose contracts are
byte-identical to the PR head first vendored here (`e20916c777`): only the record contract moved, no longer listing
`overlayUrl`, with three new fixtures. The pins between it and the one below are in this folder's git history.

Before those, `3ec69fc714e851de8539c88c8ab9f7e17bcd300c` on 2026-11-13: 10 schemas and 268 fixtures, the merge of
web PR #1207 into main (its contracts are byte-identical to the PR's `17a33079f1`, first vendored here). It changed the day read
(`capture-matchday-day.v1`) additively: each row gains `round_tag`, `home_slot` and `away_slot`, each approval gains
`waiting` (`stage_complete` or null), and the day gains `can_call` (a code minted with "Call matches to courts");
`round_label` is unchanged. It added `capture-matchday-call.v1` (Task 8e: a free court's candidates, the call's
preview, the call and its Undo) with its 26 fixtures (after the web's security review: Undo may refuse `not_code_call`, a call the desk made). Before it, on 2026-11-08, `7c15a5a780e7310c8df56d4db9f97e13acc54aea`. Staging
deploys the web's `main`. 7c15a5a78 (MD-1 complete, Task 6) added Match Day's approval review and approve,
`capture-matchday-approval.v1`, with its 17 fixtures, and changed only the descriptions of the day read (a division
whose schedule is locked lists no approval) and the open (an archived division's match is out of scope); no fixture
of theirs changed. Before it, `1a6f5ebc9` (MD-1 Tasks 3 and 4) added Match Day's day read and its open,
`capture-matchday-day.v1` and `capture-matchday-open.v1`, with their 22 fixtures, and changed no other file. Before
it, `f0feab16c` (web #1037, merged 2026-10-26) changed only the record contract and its fixtures: it
lists the regulator's seven scalars (`bandwidthBps`, `dropped`, `egressBps`, `gateBps`, `lost`, `sendBufferMs`,
`target`; R-990P, `_FINDINGS.device.md` N41) and adds three `bitrate` fixtures. Before it, `a6cc1f038` (web #944, merged
2026-10-12) changed only the record contract's description: a pairing
window closes at `unpaired`, `ended`, `pair-refused` and `reset`, and no longer at `engine-error`, which the app also
writes where the pairing goes on (every fatal end writes `ended {reason: "fatal-error"}` since capture Batch 13). Before
it, `55ac34d5d` (web #943, which serves the record route) changed only the record contract and its fixtures: it lists
the five keys the app wrote after capture 7ea8f63 (`bytes`, `failures`, `retryMs`, `pickAspect16x9`, `pickSource`),
drops a bad line where it refused the body (owner ruling RL: 422 is now only a body the server cannot read as lines),
closes a pairing window at `pair-refused`, `engine-error` and `reset` and at a line the schema refuses too, adds eight fixtures and rewords `valid-invalid.json`. Before
that, `53f28ebfc` (web #941) added the record contract and its 52 fixtures, and changed no other file. The first
vendoring, on 2026-10-09, was at web `8afdd8b42`; the second, the same day, at `5a02cc4a5`, which changed the
descriptor schema's prose and fifteen fixtures' RTMPS host to `live.cloudflare.com`, and no verdict.

| File                                | What it is                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------- |
| `capture-qr.v2.json`                | The stream QR: code, slot and token, never a credential                    |
| `capture-descriptor.v1.json`        | `GET code`'s answer: the waiting fields, and the session shape with `cred` |
| `capture-beat.v1.json`              | A beat and its answer                                                      |
| `capture-start.v1.json`             | `POST start`'s answer and its refusals                                     |
| `capture-scoring-link.v1.json`      | The Remote scoring link's answer                                           |
| `capture-record.v1.json`            | One line of Send record to Seazn's NDJSON body, its 201 and its refusals   |
| `capture-matchday-day.v1.json`      | A Match Day code's day read: courts, queues, approvals, and its refusals   |
| `capture-matchday-open.v1.json`     | Opening a match through a Match Day code: its scoring link, or finished    |
| `capture-matchday-approval.v1.json` | An approval's review, its approve and their answers                        |
| `capture-matchday-call.v1.json`     | A free court's candidates, the call's preview, the call and its Undo       |
| `capture-matchday-realtime.v1.json` | The Match Day realtime door's subscriber token and its refusals            |
| `capture-sponsor-proof.v1.json`     | A sponsor proof's upload, its answers (stored, resent) and its refusals    |
| `capture-overlay-title.v1.json`     | The score page's title channel: its words, the moment id and `MAX_LENGTH`  |
| `fixtures/<contract>/…`             | The web's own fixtures for each, in the web's tree                         |
| `VENDORED.json`                     | The web commit and the sha256 of every file above, written by the script   |

## How a contract changes

A contract changes only through `pnpm contracts:vendor` and the pin test (R7):

1. In the web checkout, at the commit to vendor, with `docs/contracts` clean (untracked files elsewhere in the
   checkout do not matter), run from this repo:

   ```bash
   pnpm contracts:vendor <path-to-web-checkout>
   ```

   It refuses a dirty `docs/contracts` before touching anything here, copies the capture contracts git tracks there,
   writes `VENDORED.json`, and prints each file added, changed or removed, and each file of another service it left
   behind. A file that is neither a capture contract nor of a family in the script's `NOT_THE_PHONES` refuses the run:
   name its family there, or ask why the phone's contract is not called `capture-`. It only reads the web checkout, and it never runs
   in CI. A fresh clone of the public repo, checked out at that commit, serves as well: the 5a02cc4a5, 55ac34d5d,
   a6cc1f038 and f0feab16c vendorings used one, so the web checkout in daily use was never moved. The 1a6f5ebc9
   and 7c15a5a78 vendorings used a detached worktree at that commit, for the same reason.

2. By hand, copy the web's commit and its schema pins (`SHA256` in the web's
   `apps/web/src/server/api-v1/__tests__/capture-contract.test.ts`) into `WEB_COMMIT` and `WEB_PINS` in
   `test/contractPins.test.ts`. The script never writes them, so a re-vendor cannot move both sides of the pin at
   once. A vendoring that adds or removes a schema also changes the hand list of schemas in
   `modules/capture-engine/src/serverBodies.test.ts` ("registers the … vendored schemas"), and the table above.

3. Run `pnpm check`. `test/contractPins.test.ts` holds every file here to `VENDORED.json` and the schemas to the
   web's own pins. A changed shape reds its parser's tests; the parser changes in the same pull request.

## Rules

- **Pin only (R7).** Nothing fetches the web repo, in CI or on a schedule. The web learns of drift from its own pin;
  the phone learns of it when the web session says so.
- **Byte for byte.** Prettier never formats the copies (`.prettierignore`). This README is ours, and so is
  `VENDORED.json`; the pin covers neither.
- **The wire shape never reaches the domain.** Each wire shape has one parser, in one language (AGENTS §4): the QR
  and the waiting fields in TypeScript (`src/domain/credentials`), the session shape and the server's answers in
  Kotlin (`Bodies.kt`). Two exceptions, whose wire the engine never sees: the record upload, which the app's
  TypeScript sends and whose answer it reads (`src/services/recordContract.ts`, `recordUploadPort.ts`), and Match
  Day's day read, its open, its approval review and approve, and their refusals (`src/domain/matchday`).

## Words a schema allows that a route never sends

Two readings stay on the phone although the web never sends them on that route (plan D spec §2, §3.4):

- **410**, on a beat, on `GET code` and on the descriptor. `capture-beat.v1.json` says "A beat never answers 410
  (ask 8)" and `capture-descriptor.v1.json` "This route never sends 410 (ask 8)" (web X8: an ended code is 401
  `code_ended`, an ended session 200 `over`, an outage 503 `unavailable`). The phone keeps a defensive reading
  (`ServerWord.kt`).
- **`match_finished`**, in `capture-start.v1.json`'s refusal enum. Only the scoring-link route sends it
  (`capture-phone.ts:794` at web `5a02cc4a5`, as at `e201fab8f`), and the phone reads it there
  (`ScoringLinkPanel.tsx:16`). `POST start` never does: a start after the result is admitted inside the 120-minute
  grace and answers `401 code_ended` after it, and both already have readings.

## No longer blocked

The earlier README held vendoring back until C1, C2, M3 and N2 landed (`_FINDINGS.md`). Checked on 2026-10-09
against the files above:

- **C1** (both credential sets in hand): landed. `capture-descriptor.v1.json`'s open session carries `cred.srt` and
  `cred.rtmps` together, only to the slot's current phone, with `cred.srt: null` as the safety net (A18).
- **C2** (`holdWindowSeconds` reaches the app): landed. Every session branch of `capture-descriptor.v1.json` carries
  `holdWindowSeconds` per transport.
- **M3** (the slot): landed. `capture-qr.v2.json` and `capture-beat.v1.json` both carry `slot`.
- **N2** (credential lifetime and scope): landed. The QR carries no publish credential at all ("The QR never carries
  credentials: the phone fetches them with the tok"); the descriptor issues them per session, to the current phone,
  behind the code's Bearer.
