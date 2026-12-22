import type { PadRuleRow, PadText } from '@/domain/scoring/padView';
import { orderedClasses } from '@/domain/scoring/periodEngine';
import { classText } from '@/domain/scoring/periodHistory';
import type { PeriodPadKey, PeriodRuleWord } from '@/domain/scoring/periodPadTypes';
import { periodLengths } from '@/domain/scoring/periodTime';
import type { PeriodCfg, PeriodSport } from '@/domain/scoring/periodTypes';

type Row = PadRuleRow<PeriodPadKey>;
type Value = PadText<PeriodPadKey>;

/**
 * The rules table's rows for a match played in periods (S2-8 design §5), in order: Format ("4 × 15 min"), Overtime ("5
 * min, first goal wins", "2 × 5 min" or None), Shoot-out ("5 attempts each" or None), then each class of suspension the
 * match offers with its minutes, mildest first, or None where it tracks none. Every fact is the match's config as the
 * engine reads it, and the lengths are the clock's own (`periodLengths`).
 */
export function periodRuleRows(sport: PeriodSport, cfg: PeriodCfg): readonly Row[] {
  const lengths = Object.values(periodLengths(cfg, sport.module.playPhases(cfg)));
  const { count } = cfg.periods;
  const none = rule(sport, 'none');
  return [
    { label: rule(sport, 'format'), value: periodsValue(sport, lengths.slice(0, count)) },
    {
      label: rule(sport, 'overtime'),
      value:
        cfg.overtime === null ? none : overtimeValue(sport, cfg.overtime, lengths.slice(count)),
    },
    {
      label: rule(sport, 'shootout'),
      value:
        cfg.shootout === null
          ? none
          : {
              key: `scoring.${sport.copy}.rules.shootoutAttempts.other`,
              count: cfg.shootout.attempts,
            },
    },
    ...suspensionRows(sport, cfg),
  ];
}

type Vars = Extract<Value, { readonly count?: undefined }>['vars'];

const rule = ({ copy }: PeriodSport, word: PeriodRuleWord, vars?: Vars): Value => ({
  key: `scoring.${copy}.rules.${word}`,
  ...(vars === undefined ? {} : { vars }),
});

/** Periods of one length as "4 × 15 min"; periods of different lengths each, "35 + 30 min". */
function periodsValue(sport: PeriodSport, seconds: readonly number[]): Value {
  const lengths = seconds.map((each) => each / 60);
  const [first] = lengths;
  return first !== undefined && lengths.every((length) => length === first)
    ? rule(sport, 'periods', { count: lengths.length, minutes: first })
    : rule(sport, 'minutes', { minutes: lengths.join(' + ') });
}

/** Sudden death ends at the first goal; periods of overtime are played out. */
const overtimeValue = (
  sport: PeriodSport,
  { kind, minutes }: NonNullable<PeriodCfg['overtime']>,
  seconds: readonly number[],
): Value =>
  kind === 'sudden_death' ? rule(sport, 'suddenDeath', { minutes }) : periodsValue(sport, seconds);

/** A row a class: its minutes, or the rest of the match. A match that offers none says so once. */
function suspensionRows(sport: PeriodSport, cfg: PeriodCfg): readonly Row[] {
  const classes = orderedClasses(sport, cfg);
  if (classes.length === 0) {
    return [{ label: rule(sport, 'suspensions'), value: rule(sport, 'none') }];
  }
  return classes.map((key) => {
    const minutes = cfg.suspensions?.classes[key]?.minutes ?? null;
    return {
      label: rule(sport, 'class', { class: classText(sport.copy, key) }),
      value: minutes === null ? rule(sport, 'restOfMatch') : rule(sport, 'minutes', { minutes }),
    };
  });
}
