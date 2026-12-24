import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Pad per sport (owner, 2026-11-02): a generic scoring file names no sport's module, and the rule that keeps it so is
 * the lint config's globs (`SPORT_GENERIC_FILES`, `SPORT_OWN_FILES` in `eslint.config.mjs`), not a convention. A glob
 * that misses a file lets a sport leak into the match runtime without a red anywhere, so this lints a probe at a path
 * from each glob family through the repo's own config. Mutate a glob and a family goes silent here.
 */
const root = fileURLToPath(new URL('..', import.meta.url));

let eslint: ESLint;
beforeAll(() => {
  eslint = new ESLint({ cwd: root });
});

const VALUE =
  "import { badmintonSport } from '@/domain/scoring/badmintonSport';\nexport const s = badmintonSport;\n";
const TYPE =
  "import type { BadmintonRules } from '@/domain/scoring/badmintonRules';\nexport type R = BadmintonRules;\n";

async function refusals(source: string, file: string): Promise<string[]> {
  const [result] = await eslint.lintText(source, { filePath: `${root}${file}` });
  return result.messages
    .filter((message) => message.ruleId === 'no-restricted-imports')
    .map((message) => message.message);
}

/** One path per glob (and per extension a glob names): where the rule must fire. */
const GENERIC = [
  // src/domain/scoring/**/*.{ts,tsx}
  'src/domain/scoring/probe.ts',
  'src/domain/scoring/deep/probe.tsx',
  // src/domain/mode/scoringHome.ts
  'src/domain/mode/scoringHome.ts',
  // src/hooks/*coring*.{ts,tsx}
  'src/hooks/useScoringProbe.ts',
  'src/hooks/useScoringProbe.tsx',
  'src/hooks/scoringProbe.ts',
  // src/hooks/usePad*.{ts,tsx}
  'src/hooks/usePadProbe.ts',
  'src/hooks/usePadProbe.tsx',
  // src/hooks/padScreenModel.ts
  'src/hooks/padScreenModel.ts',
  // the ports and stores, listed
  'src/services/scoringPort.ts',
  'src/services/fetchScoringPort.ts',
  'src/services/tapQueueStore.ts',
  'src/services/scoringLinkStore.ts',
  'src/services/scoringLinkPort.ts',
  // the pad's shared words
  'src/i18n/padText.ts',
  // app/scoring/**/*.{ts,tsx}
  'app/scoring/probe.ts',
  'app/scoring/index.tsx',
  // the kit and the screens every sport shares (their own block, with the ui rule)
  'src/ui/components/Probe.tsx',
  'src/ui/screens/ScoringProbe.tsx',
  'src/ui/screens/ScoringProbe.ts',
] as const;

/** A sport's own files, and the table that lists the sports: free to name a sport's module. */
const OWN = [
  'src/hooks/useBadmintonMatch.ts',
  'src/hooks/usePadSheets.ts',
  'src/domain/scoring/sports.ts',
  'src/domain/scoring/badmintonFold.ts',
  'src/ui/screens/BadmintonPadScreen.tsx',
  'src/ui/screens/scoringScreens.ts',
  'src/services/fakeBadmintonPad.ts',
  // held by `usePad*` and exempt only by `*Badminton*` (globs are case sensitive)
  'src/hooks/usePadBadmintonProbe.ts',
] as const;

describe('a generic scoring file names no sport', { timeout: 180_000 }, () => {
  it('lists the paths it probes (anti-vacuity)', () => {
    expect([GENERIC.length, OWN.length]).toEqual([20, 8]);
  });

  it('refuses a badminton import by value, once, from a path of every glob', async () => {
    const counts = await Promise.all(
      GENERIC.map(async (file) => (await refusals(VALUE, file)).length),
    );
    expect(Object.fromEntries(GENERIC.map((file, at) => [file, counts[at]]))).toEqual(
      Object.fromEntries(GENERIC.map((file) => [file, 1])),
    );
  });

  it('refuses it by type as well', async () => {
    const counts = await Promise.all(
      GENERIC.map(async (file) => (await refusals(TYPE, file)).length),
    );
    expect(counts).toEqual(GENERIC.map(() => 1));
  });

  it('stays silent in the sport’s own files, and in a test', async () => {
    const own = await Promise.all(OWN.map(async (file) => (await refusals(VALUE, file)).length));
    expect(Object.fromEntries(OWN.map((file, at) => [file, own[at]]))).toEqual(
      Object.fromEntries(OWN.map((file) => [file, 0])),
    );
    expect(await refusals(VALUE, 'src/hooks/scoringRunner.test.ts')).toEqual([]);
  });
});

/**
 * Table tennis is held the same way (plan S2-2 Task 3): its modules are `tableTennis*` (domain, services) and
 * `*TableTennis*` (hooks, screens), both case spellings since the globs are case sensitive.
 */
const TT_VALUE =
  "import { foldTableTennis } from '@/domain/scoring/tableTennisFold';\nexport const f = foldTableTennis;\n";
const TT_TYPE =
  "import type { TableTennisDisplay } from '@/domain/scoring/tableTennisPad';\nexport type D = TableTennisDisplay;\n";

const TT_CAPITAL =
  "import { useTableTennisMatch } from '@/hooks/useTableTennisMatch';\nexport const h = useTableTennisMatch;\n";

const TT_OWN = [
  'src/domain/scoring/tableTennisFold.ts',
  'src/domain/scoring/tableTennisLedgerHistory.ts',
  'src/domain/scoring/tableTennisSanction.ts',
  'src/domain/scoring/tableTennisSport.ts',
  'src/hooks/useTableTennisMatch.ts',
  'src/hooks/useTableTennisSheets.ts',
  'src/ui/screens/TableTennisPadScreen.tsx',
  'src/services/fakeTableTennisPad.ts',
  // held by `usePad*` and exempt only by `*TableTennis*`
  'src/hooks/usePadTableTennisProbe.ts',
] as const;

describe('a generic scoring file names no table tennis module either', { timeout: 180_000 }, () => {
  it('refuses a table tennis import, by value and by type, from a path of every glob', async () => {
    const byValue = await Promise.all(
      GENERIC.map(async (file) => (await refusals(TT_VALUE, file)).length),
    );
    const byType = await Promise.all(
      GENERIC.map(async (file) => (await refusals(TT_TYPE, file)).length),
    );
    expect(byValue).toEqual(GENERIC.map(() => 1));
    expect(byType).toEqual(GENERIC.map(() => 1));
  });

  it('refuses the capitalised spelling too (a hook or a screen)', async () => {
    const counts = await Promise.all(
      GENERIC.map(async (file) => (await refusals(TT_CAPITAL, file)).length),
    );
    expect(counts).toEqual(GENERIC.map(() => 1));
  });

  // The sport module and the card steps (plan S2-2 Task 6): the lifted set-based file stands where a copy would have been.
  it.each([
    [
      'the sport',
      "import { tableTennisSport } from '@/domain/scoring/tableTennisSport';\nexport const s = tableTennisSport;\n",
    ],
    [
      'the card steps',
      "import { chooseCard } from '@/domain/scoring/tableTennisSanction';\nexport const c = chooseCard;\n",
    ],
    // The sheets hook (plan S2-2 Task 7): sport-owned, as `usePadSheets` is badminton's; the lifted parts are generic.
    [
      'the sheets hook',
      "import { useTableTennisSheets } from '@/hooks/useTableTennisSheets';\nexport const s = useTableTennisSheets;\n",
    ],
  ])(
    'refuses %s from a path of every glob, and from the shared card file itself',
    async (_name, source) => {
      const counts = await Promise.all(
        [...GENERIC, 'src/domain/scoring/setBasedSanction.ts'].map(
          async (file) => (await refusals(source, file)).length,
        ),
      );
      expect(counts).toEqual([...GENERIC, 'src/domain/scoring/setBasedSanction.ts'].map(() => 1));
    },
  );

  it('stays silent in table tennis’s own files, and in a test', async () => {
    const own = await Promise.all(
      TT_OWN.flatMap((file) =>
        [TT_VALUE, TT_CAPITAL].map(async (src) => (await refusals(src, file)).length),
      ),
    );
    expect(own).toEqual(TT_OWN.flatMap(() => [0, 0]));
    expect(await refusals(TT_VALUE, 'src/domain/scoring/tableTennisFold.test.ts')).toEqual([]);
  });
});

/**
 * Chess is held the same way (plan S2-3 Task 1): its modules are `chess*` (domain, services) and `*Chess*` (hooks, screens),
 * both case spellings since the globs are case sensitive. Its sport key is `boardgame`, so no file name carries it.
 */
const CHESS_VALUE =
  "import { foldChess } from '@/domain/scoring/chessFold';\nexport const f = foldChess;\n";
const CHESS_TYPE =
  "import type { ChessDisplay } from '@/domain/scoring/chessTypes';\nexport type D = ChessDisplay;\n";
const CHESS_CAPITAL =
  "import { useChessMatch } from '@/hooks/useChessMatch';\nexport const h = useChessMatch;\n";

const CHESS_OWN = [
  'src/domain/scoring/chessFold.ts',
  'src/domain/scoring/chessLedgerHistory.ts',
  'src/domain/scoring/chessPad.ts',
  'src/domain/scoring/chessSport.ts',
  'src/hooks/useChessMatch.ts',
  'src/hooks/useChessSheets.ts',
  'src/ui/screens/ChessPadScreen.tsx',
  'src/services/fakeChessPad.ts',
  // held by `usePad*` and exempt only by `*Chess*`
  'src/hooks/usePadChessProbe.ts',
] as const;

describe('a generic scoring file names no chess module either', { timeout: 180_000 }, () => {
  it('refuses a chess import, by value and by type, from a path of every glob', async () => {
    const byValue = await Promise.all(
      GENERIC.map(async (file) => (await refusals(CHESS_VALUE, file)).length),
    );
    const byType = await Promise.all(
      GENERIC.map(async (file) => (await refusals(CHESS_TYPE, file)).length),
    );
    expect(byValue).toEqual(GENERIC.map(() => 1));
    expect(byType).toEqual(GENERIC.map(() => 1));
  });

  it('refuses the capitalised spelling too (a hook or a screen)', async () => {
    const counts = await Promise.all(
      GENERIC.map(async (file) => (await refusals(CHESS_CAPITAL, file)).length),
    );
    expect(counts).toEqual(GENERIC.map(() => 1));
  });

  it('refuses the sport module from a path of every glob, and from the lifted set-based file', async () => {
    const source =
      "import { chessSport } from '@/domain/scoring/chessSport';\nexport const s = chessSport;\n";
    const paths = [...GENERIC, 'src/domain/scoring/setBasedSanction.ts'];
    const counts = await Promise.all(
      paths.map(async (file) => (await refusals(source, file)).length),
    );
    expect(counts).toEqual(paths.map(() => 1));
  });

  it('stays silent in chess’s own files, and in a test', async () => {
    const own = await Promise.all(
      CHESS_OWN.flatMap((file) =>
        [CHESS_VALUE, CHESS_CAPITAL].map(async (src) => (await refusals(src, file)).length),
      ),
    );
    expect(own).toEqual(CHESS_OWN.flatMap(() => [0, 0]));
    expect(await refusals(CHESS_VALUE, 'src/domain/scoring/chessFold.test.ts')).toEqual([]);
  });
});

/**
 * Cricket is held the same way (S2-4 plan Task 7): its modules are `cricket*` (domain, services) and `*Cricket*` (hooks,
 * screens), both case spellings since the globs are case sensitive. Its sport key, `cricket`, is its file names' word.
 */
const CRICKET_VALUE =
  "import { cricketPad } from '@/domain/scoring/cricketPad';\nexport const p = cricketPad;\n";
const CRICKET_TYPE =
  "import type { CricketDisplay } from '@/domain/scoring/cricketTypes';\nexport type D = CricketDisplay;\n";
const CRICKET_CAPITAL =
  "import { useCricketMatch } from '@/hooks/useCricketMatch';\nexport const h = useCricketMatch;\n";

const CRICKET_OWN = [
  'src/domain/scoring/cricketFold.ts',
  'src/domain/scoring/cricketHistory.ts',
  'src/domain/scoring/cricketPad.ts',
  'src/domain/scoring/cricketSport.ts',
  'src/hooks/useCricketMatch.ts',
  'src/ui/screens/CricketPadScreen.tsx',
  'src/ui/components/CricketBoard.tsx',
  'src/services/fakeCricketPad.ts',
  // held by `usePad*` and exempt only by `*Cricket*`
  'src/hooks/usePadCricketProbe.ts',
] as const;

describe('a generic scoring file names no cricket module either', { timeout: 180_000 }, () => {
  it('a generic file importing cricketPad fails lint, by value and by type, from a path of every glob', async () => {
    const byValue = await Promise.all(
      GENERIC.map(async (file) => (await refusals(CRICKET_VALUE, file)).length),
    );
    const byType = await Promise.all(
      GENERIC.map(async (file) => (await refusals(CRICKET_TYPE, file)).length),
    );
    expect(byValue).toEqual(GENERIC.map(() => 1));
    expect(byType).toEqual(GENERIC.map(() => 1));
  });

  it('refuses the capitalised spelling too (a hook or a screen)', async () => {
    const counts = await Promise.all(
      GENERIC.map(async (file) => (await refusals(CRICKET_CAPITAL, file)).length),
    );
    expect(counts).toEqual(GENERIC.map(() => 1));
  });

  it('stays silent in cricket’s own files, and in a test', async () => {
    const own = await Promise.all(
      CRICKET_OWN.flatMap((file) =>
        [CRICKET_VALUE, CRICKET_CAPITAL].map(async (src) => (await refusals(src, file)).length),
      ),
    );
    expect(own).toEqual(CRICKET_OWN.flatMap(() => [0, 0]));
    expect(await refusals(CRICKET_VALUE, 'src/domain/scoring/cricketFold.test.ts')).toEqual([]);
  });
});

/**
 * Football is held the same way (S2-5 plan P Task 9): its modules are `football*` (domain, services) and `*Football*`
 * (hooks, screens), both case spellings since the globs are case sensitive. The hook and the screen are Batch C's; the
 * lint holds their paths already.
 */
const FOOTBALL_VALUE =
  "import { foldFootball } from '@/domain/scoring/footballFold';\nexport const f = foldFootball;\n";
const FOOTBALL_TYPE =
  "import type { FootballDisplay } from '@/domain/scoring/footballTypes';\nexport type D = FootballDisplay;\n";
const FOOTBALL_CAPITAL =
  "import { useFootballMatch } from '@/hooks/useFootballMatch';\nexport const h = useFootballMatch;\n";

const FOOTBALL_OWN = [
  'src/domain/scoring/footballFold.ts',
  'src/domain/scoring/footballBoard.ts',
  'src/domain/scoring/footballPad.ts',
  'src/domain/scoring/footballSport.ts',
  'src/hooks/useFootballMatch.ts',
  'src/ui/screens/FootballPadScreen.tsx',
  'src/services/fakeFootballPad.ts',
  // held by `usePad*` and exempt only by `*Football*`
  'src/hooks/usePadFootballProbe.ts',
] as const;

describe('a generic scoring file names no football module either', { timeout: 180_000 }, () => {
  it('refuses a football import, by value and by type, from a path of every glob', async () => {
    const byValue = await Promise.all(
      GENERIC.map(async (file) => (await refusals(FOOTBALL_VALUE, file)).length),
    );
    const byType = await Promise.all(
      GENERIC.map(async (file) => (await refusals(FOOTBALL_TYPE, file)).length),
    );
    expect(byValue).toEqual(GENERIC.map(() => 1));
    expect(byType).toEqual(GENERIC.map(() => 1));
  });

  it('refuses the capitalised spelling too (a hook or a screen)', async () => {
    const counts = await Promise.all(
      GENERIC.map(async (file) => (await refusals(FOOTBALL_CAPITAL, file)).length),
    );
    expect(counts).toEqual(GENERIC.map(() => 1));
  });

  it('refuses the sport module from a path of every glob, and from the generic clock bar', async () => {
    const source =
      "import { footballSport } from '@/domain/scoring/footballSport';\nexport const s = footballSport;\n";
    const paths = [...GENERIC, 'src/domain/scoring/clockBarView.ts'];
    const counts = await Promise.all(
      paths.map(async (file) => (await refusals(source, file)).length),
    );
    expect(counts).toEqual(paths.map(() => 1));
  });

  it('stays silent in football’s own files, and in a test', async () => {
    const own = await Promise.all(
      FOOTBALL_OWN.flatMap((file) =>
        [FOOTBALL_VALUE, FOOTBALL_CAPITAL].map(async (src) => (await refusals(src, file)).length),
      ),
    );
    expect(own).toEqual(FOOTBALL_OWN.flatMap(() => [0, 0]));
    expect(await refusals(FOOTBALL_VALUE, 'src/domain/scoring/footballFold.test.ts')).toEqual([]);
  });
});

/**
 * Volleyball is held the same way (S2-6 plan Task 8): its modules are `volleyball*` (domain, services) and `*Volleyball*`
 * (hooks, screens), both case spellings since the globs are case sensitive. The hook, the sheets hook and the screen are
 * Batch C's; the lint holds their paths already.
 */
const VOLLEYBALL_VALUE =
  "import { foldVolleyball } from '@/domain/scoring/volleyballFold';\nexport const f = foldVolleyball;\n";
const VOLLEYBALL_TYPE =
  "import type { VolleyballDisplay } from '@/domain/scoring/volleyballTypes';\nexport type D = VolleyballDisplay;\n";
const VOLLEYBALL_CAPITAL =
  "import { useVolleyballMatch } from '@/hooks/useVolleyballMatch';\nexport const h = useVolleyballMatch;\n";

const VOLLEYBALL_OWN = [
  'src/domain/scoring/volleyballFold.ts',
  'src/domain/scoring/volleyballPad.ts',
  'src/domain/scoring/volleyballSport.ts',
  'src/hooks/useVolleyballMatch.ts',
  'src/hooks/useVolleyballSheets.ts',
  'src/ui/screens/VolleyballPadScreen.tsx',
  'src/services/fakeVolleyballPad.ts',
  // held by `usePad*` and exempt only by `*Volleyball*`
  'src/hooks/usePadVolleyballProbe.ts',
] as const;

describe('a generic scoring file names no volleyball module either', { timeout: 180_000 }, () => {
  it('a generic file importing volleyballFold fails lint, by value and by type, from a path of every glob', async () => {
    const byValue = await Promise.all(
      GENERIC.map(async (file) => (await refusals(VOLLEYBALL_VALUE, file)).length),
    );
    const byType = await Promise.all(
      GENERIC.map(async (file) => (await refusals(VOLLEYBALL_TYPE, file)).length),
    );
    expect(byValue).toEqual(GENERIC.map(() => 1));
    expect(byType).toEqual(GENERIC.map(() => 1));
  });

  it('refuses the capitalised spelling too (a hook or a screen)', async () => {
    const counts = await Promise.all(
      GENERIC.map(async (file) => (await refusals(VOLLEYBALL_CAPITAL, file)).length),
    );
    expect(counts).toEqual(GENERIC.map(() => 1));
  });

  it('refuses the sport module from a path of every glob, and from the lifted set-based fold', async () => {
    const source =
      "import { volleyballSport } from '@/domain/scoring/volleyballSport';\nexport const s = volleyballSport;\n";
    const paths = [...GENERIC, 'src/domain/scoring/setBasedFold.ts'];
    const counts = await Promise.all(
      paths.map(async (file) => (await refusals(source, file)).length),
    );
    expect(counts).toEqual(paths.map(() => 1));
  });

  it('stays silent in volleyball’s own files, and in a test', async () => {
    const own = await Promise.all(
      VOLLEYBALL_OWN.flatMap((file) =>
        [VOLLEYBALL_VALUE, VOLLEYBALL_CAPITAL].map(
          async (src) => (await refusals(src, file)).length,
        ),
      ),
    );
    expect(own).toEqual(VOLLEYBALL_OWN.flatMap(() => [0, 0]));
    expect(await refusals(VOLLEYBALL_VALUE, 'src/domain/scoring/volleyballFold.test.ts')).toEqual(
      [],
    );
  });
});

/**
 * Tennis is held the same way (S2-7 plan Task 8): its modules are `tennis*` (domain, services) and `*Tennis*` (hooks,
 * screens), both case spellings since the globs are case sensitive. Table tennis keeps its own globs (`*tableTennis*`:
 * the pattern is lower-case `tennis`, which "tableTennis" does not contain, and the import patterns are case-blind).
 */
const TENNIS_VALUE =
  "import { foldTennis } from '@/domain/scoring/tennisFold';\nexport const f = foldTennis;\n";
const TENNIS_TYPE =
  "import type { TennisDisplay } from '@/domain/scoring/tennisTypes';\nexport type D = TennisDisplay;\n";
const TENNIS_CAPITAL =
  "import { useTennisMatch } from '@/hooks/useTennisMatch';\nexport const h = useTennisMatch;\n";

const TENNIS_OWN = [
  'src/domain/scoring/tennisFold.ts',
  'src/domain/scoring/tennisPad.ts',
  'src/domain/scoring/tennisSport.ts',
  'src/hooks/useTennisMatch.ts',
  'src/hooks/useTennisSheets.ts',
  'src/ui/screens/TennisPadScreen.tsx',
  'src/services/fakeTennisPad.ts',
  // held by `usePad*` and exempt only by `*Tennis*`
  'src/hooks/usePadTennisProbe.ts',
] as const;

describe('a generic scoring file names no tennis module either', { timeout: 180_000 }, () => {
  it('a generic file importing tennisFold fails lint, by value and by type, from a path of every glob', async () => {
    const byValue = await Promise.all(
      GENERIC.map(async (file) => (await refusals(TENNIS_VALUE, file)).length),
    );
    const byType = await Promise.all(
      GENERIC.map(async (file) => (await refusals(TENNIS_TYPE, file)).length),
    );
    expect(byValue).toEqual(GENERIC.map(() => 1));
    expect(byType).toEqual(GENERIC.map(() => 1));
  });

  it('refuses the capitalised spelling too (a hook or a screen)', async () => {
    const counts = await Promise.all(
      GENERIC.map(async (file) => (await refusals(TENNIS_CAPITAL, file)).length),
    );
    expect(counts).toEqual(GENERIC.map(() => 1));
  });

  it('refuses the sport module from a path of every glob, and from the lifted set-based fold', async () => {
    const source =
      "import { tennisSport } from '@/domain/scoring/tennisSport';\nexport const s = tennisSport;\n";
    const paths = [...GENERIC, 'src/domain/scoring/setBasedFold.ts'];
    const counts = await Promise.all(
      paths.map(async (file) => (await refusals(source, file)).length),
    );
    expect(counts).toEqual(paths.map(() => 1));
  });

  it('stays silent in tennis’s own files, and in a test', async () => {
    const own = await Promise.all(
      TENNIS_OWN.flatMap((file) =>
        [TENNIS_VALUE, TENNIS_CAPITAL].map(async (src) => (await refusals(src, file)).length),
      ),
    );
    expect(own).toEqual(TENNIS_OWN.flatMap(() => [0, 0]));
    expect(await refusals(TENNIS_VALUE, 'src/domain/scoring/tennisFold.test.ts')).toEqual([]);
  });
});

/**
 * Carrom is held the same way (S2-9 plan Task 3): its modules are `carrom*` (domain, services) and `*Carrom*` (hooks,
 * screens), both case spellings since the globs are case sensitive. The later tasks' files are held already.
 */
const CARROM_VALUE =
  "import { foldCarrom } from '@/domain/scoring/carromFold';\nexport const f = foldCarrom;\n";
const CARROM_TYPE =
  "import type { CarromDisplay } from '@/domain/scoring/carromTypes';\nexport type D = CarromDisplay;\n";
const CARROM_CAPITAL =
  "import { useCarromMatch } from '@/hooks/useCarromMatch';\nexport const h = useCarromMatch;\n";

const CARROM_OWN = [
  'src/domain/scoring/carromFold.ts',
  'src/domain/scoring/carromPad.ts',
  'src/domain/scoring/carromSport.ts',
  'src/hooks/useCarromMatch.ts',
  'src/hooks/useCarromSheets.ts',
  'src/ui/screens/CarromPadScreen.tsx',
  'src/services/fakeCarromPad.ts',
  // held by `usePad*` and exempt only by `*Carrom*`
  'src/hooks/usePadCarromProbe.ts',
] as const;

describe('a generic scoring file names no carrom module either', { timeout: 180_000 }, () => {
  it.each([
    ['by value', CARROM_VALUE],
    ['by type', CARROM_TYPE],
    ['in the capitalised spelling (a hook or a screen)', CARROM_CAPITAL],
  ])('refuses a carrom import %s, from a path of every glob', async (_name, source) => {
    const counts = await Promise.all(
      GENERIC.map(async (file) => (await refusals(source, file)).length),
    );
    expect(counts).toEqual(GENERIC.map(() => 1));
  });

  it('stays silent in carrom’s own files, and in a test', async () => {
    const own = await Promise.all(
      CARROM_OWN.flatMap((file) =>
        [CARROM_VALUE, CARROM_CAPITAL].map(async (src) => (await refusals(src, file)).length),
      ),
    );
    expect(own).toEqual(CARROM_OWN.flatMap(() => [0, 0]));
    expect(await refusals(CARROM_VALUE, 'src/domain/scoring/carromFold.test.ts')).toEqual([]);
  });
});

/**
 * The sport the engine calls `generic` is held the same way (S2-10 plan Task 3): its modules are `generic*` (domain,
 * services) and `*Generic*` (hooks, screens), both case spellings since the globs are case sensitive. It is a sport of its
 * own here, not the shared files, which are `GENERIC` above. The later tasks' files are held already.
 */
const GENERIC_SPORT_VALUE =
  "import { foldGeneric } from '@/domain/scoring/genericFold';\nexport const f = foldGeneric;\n";
const GENERIC_SPORT_TYPE =
  "import type { GenericDisplay } from '@/domain/scoring/genericTypes';\nexport type D = GenericDisplay;\n";
const GENERIC_SPORT_CAPITAL =
  "import { useGenericMatch } from '@/hooks/useGenericMatch';\nexport const h = useGenericMatch;\n";

const GENERIC_SPORT_OWN = [
  'src/domain/scoring/genericFold.ts',
  'src/domain/scoring/genericPad.ts',
  'src/domain/scoring/genericSport.ts',
  'src/hooks/useGenericMatch.ts',
  'src/hooks/useGenericSheets.ts',
  'src/ui/screens/GenericPadScreen.tsx',
  'src/ui/screens/GenericResultScreen.tsx',
  'src/services/fakeGenericPad.ts',
  // held by `usePad*` and exempt only by `*Generic*`
  'src/hooks/usePadGenericProbe.ts',
] as const;

describe(
  'a shared scoring file names no module of the sport `generic`',
  { timeout: 180_000 },
  () => {
    it.each([
      ['by value', GENERIC_SPORT_VALUE],
      ['by type', GENERIC_SPORT_TYPE],
      ['in the capitalised spelling (a hook or a screen)', GENERIC_SPORT_CAPITAL],
    ])('refuses a generic import %s, from a path of every glob', async (_name, source) => {
      const counts = await Promise.all(
        GENERIC.map(async (file) => (await refusals(source, file)).length),
      );
      expect(counts).toEqual(GENERIC.map(() => 1));
    });

    it('stays silent in generic’s own files, and in a test', async () => {
      // A path dropped from the list would leave its glob unproved, and this green.
      expect(GENERIC_SPORT_OWN).toHaveLength(9);
      const own = await Promise.all(
        GENERIC_SPORT_OWN.flatMap((file) =>
          [GENERIC_SPORT_VALUE, GENERIC_SPORT_CAPITAL].map(
            async (src) => (await refusals(src, file)).length,
          ),
        ),
      );
      expect(own).toEqual(GENERIC_SPORT_OWN.flatMap(() => [0, 0]));
      expect(await refusals(GENERIC_SPORT_VALUE, 'src/domain/scoring/genericFold.test.ts')).toEqual(
        [],
      );
    });
  },
);

/**
 * The hockeys (S2-8 plan Tasks 8 and 9): what they share is `period*` and names neither, and neither's own files name the
 * other's, nor the engine's module for it.
 */
const HOCKEY_VALUE =
  "import { hockeySport } from '@/domain/scoring/hockeySport';\nexport const s = hockeySport;\n";
const ICE = [
  "import { ICE_HOCKEY } from '@/domain/scoring/iceHockeyFacts';\nexport const f = ICE_HOCKEY;\n",
  "import { icehockey } from '@seazn/engine/sports/icehockey';\nexport const m = icehockey;\n",
] as const;

const FIELD_HOCKEY = [
  HOCKEY_VALUE,
  "import { HOCKEY } from '@/domain/scoring/hockeyFacts';\nexport const f = HOCKEY;\n",
  "import { useHockeyMatch } from '@/hooks/useHockeyMatch';\nexport const u = useHockeyMatch;\n",
  "import { hockeySeed } from '@/services/fakeHockeyPad';\nexport const p = hockeySeed;\n",
  "import { hockey } from '@seazn/engine/sports/hockey';\nexport const m = hockey;\n",
] as const;

describe('the hockeys’ shared files name neither, and neither names the other', () => {
  const SHARED = [
    'src/domain/scoring/periodProbe.ts',
    'src/hooks/usePeriodProbe.ts',
    'src/services/fakePeriodProbe.ts',
    'src/ui/screens/PeriodProbe.tsx',
    'src/ui/components/Probe.tsx',
  ];
  const FIELD = [
    'src/domain/scoring/hockeyProbe.ts',
    'src/hooks/useHockeyProbe.ts',
    'src/services/fakeHockeyProbe.ts',
    'src/ui/screens/HockeyProbe.tsx',
  ];
  const counts = (source: string, files: readonly string[]) =>
    Promise.all(files.map(async (file) => (await refusals(source, file)).length));

  it('a shared file naming either hockey is refused', { timeout: 180_000 }, async () => {
    for (const source of [HOCKEY_VALUE, ...ICE])
      expect(await counts(source, SHARED)).toEqual([1, 1, 1, 1, 1]);
  });

  it(
    'field hockey’s own files take its modules and are refused ice hockey’s',
    { timeout: 180_000 },
    async () => {
      expect(await counts(HOCKEY_VALUE, FIELD)).toEqual([0, 0, 0, 0]);
      for (const source of ICE) expect(await counts(source, FIELD)).toEqual([1, 1, 1, 1]);
    },
  );

  it(
    'ice hockey’s own files take its modules and the shared ones, and are refused field hockey’s',
    { timeout: 180_000 },
    async () => {
      const OWN = [
        'src/domain/scoring/iceHockeyProbe.ts',
        'src/hooks/useIceHockeyProbe.ts',
        'src/services/fakeIceHockeyProbe.ts',
        'src/ui/screens/IceHockeyProbe.tsx',
      ];
      const shared =
        "import { periodSportOf } from '@/domain/scoring/periodSportOf';\nexport const s = periodSportOf;\n";
      for (const source of [...ICE, shared])
        expect(await counts(source, OWN)).toEqual([0, 0, 0, 0]);
      // On a screen the fake breaks two rules, since a screen takes no value from a service either.
      for (const source of FIELD_HOCKEY)
        expect((await counts(source, OWN)).map((found) => found > 0)).toEqual(OWN.map(() => true));
    },
  );

  it('both sports’ screens keep the ui rule', { timeout: 180_000 }, async () => {
    const native = "import { store } from '@/services/tapQueueStore';\nexport const s = store;\n";
    const screens = ['src/ui/screens/HockeyProbe.tsx', 'src/ui/screens/IceHockeyProbe.tsx'];
    expect(await counts(native, screens)).toEqual([1, 1]);
  });
});
