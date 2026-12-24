import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { encodeSavedCode } from '@/domain/mode/savedCode';
import { BOUNCE_MS } from '@/domain/scoring/bounce';
import en from '@/i18n/en.json';
import nl from '@/i18n/nl.json';
import { STORE_KEYS } from '@/services/modeStore';
import { SheetLeave } from '@/ui/components/SheetLeave';
import { TEST_NOW } from '../../../test/fakePorts';
import { dayLink } from '../../../test/fixtures/dayCode';
import { renderWithPorts } from '../../../test/renderWithPorts';

// The way off a sheet that covers the pad's Back and has none of its own (iPhone design §5.5): an iPhone has no system
// Back. It is named as the pad's Back is, and takes no touch in the bounce window of appearing.

/** A clock the test moves. */
function movable() {
  let now = TEST_NOW.getTime();
  return { clock: () => new Date(now), advance: (ms: number) => void (now += ms) };
}
const press = (name: string) => act(() => fireEvent.click(screen.getByRole('button', { name })));

describe('SheetLeave', () => {
  it('is named Home and leaves once pressed', () => {
    const time = movable();
    const onLeave = vi.fn();
    renderWithPorts(<SheetLeave onLeave={onLeave} />, { clock: time.clock });
    time.advance(1_000);
    press(en['stream.home']);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('takes no touch in the bounce window of appearing, and takes the next one after it', () => {
    const time = movable();
    const onLeave = vi.fn();
    renderWithPorts(<SheetLeave onLeave={onLeave} />, { clock: time.clock });
    time.advance(BOUNCE_MS - 1);
    press(en['stream.home']);
    expect(onLeave).not.toHaveBeenCalled();
    time.advance(1);
    press(en['stream.home']);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('says it in Dutch', () => {
    renderWithPorts(<SheetLeave onLeave={vi.fn()} />, { deviceLanguages: ['nl'] });
    expect(screen.getByRole('button', { name: nl['stream.home'] })).toBeTruthy();
  });

  it('from a match opened in Match Day is named for the court, as the pad’s Back is', async () => {
    const saved = {
      mode: 'matchday',
      raw: dayLink(),
      slot: null,
      savedAt: TEST_NOW,
      expiresAt: null,
      stream: null,
      scoring: null,
    } as const;
    const view = renderWithPorts(<SheetLeave onLeave={vi.fn()} />, {
      kvSeed: {
        [STORE_KEYS.active]: 'matchday',
        [STORE_KEYS.code('matchday')]: encodeSavedCode(saved),
      },
    });
    await act(() => view.ports.modeStore.load());
    await act(() => view.ports.matchDayStore.setOpen({ fixtureId: 'fx', courtName: 'Court 1' }));
    const name = en['matchday.backTo'].replace('{court}', 'Court 1');
    expect(screen.getByRole('button', { name })).toBeTruthy();
  });
});
