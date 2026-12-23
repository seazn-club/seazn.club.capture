import { ICE_HOCKEY } from '@/domain/scoring/iceHockeyFacts';
import type { PeriodPadModel } from '@/hooks/usePeriodMatch';
import { PeriodPadScreen } from '@/ui/screens/PeriodPadScreen';

/** The ice hockey pad (S2-8 design §6; owner ruling 38: a screen per sport): the hockeys' shared pad on its facts. */
export function IceHockeyPadScreen({ model }: { readonly model: PeriodPadModel }) {
  return <PeriodPadScreen sport={ICE_HOCKEY} model={model} />;
}
