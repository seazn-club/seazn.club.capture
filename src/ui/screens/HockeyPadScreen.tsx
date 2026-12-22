import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import type { PeriodPadModel } from '@/hooks/usePeriodMatch';
import { PeriodPadScreen } from '@/ui/screens/PeriodPadScreen';

/** The field hockey pad (S2-8 design §6; owner ruling 38: a screen per sport): the hockeys' shared pad on its facts. */
export function HockeyPadScreen({ model }: { readonly model: PeriodPadModel }) {
  return <PeriodPadScreen sport={HOCKEY} model={model} />;
}
