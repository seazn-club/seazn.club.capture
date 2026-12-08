import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pressable } from 'react-native';
import { useUndoCooldown } from '@/hooks/useUndoCooldown';
import { Text } from '@/ui/components/Text';
import { ScoringMatchScreen } from '@/ui/screens/ScoringMatchScreen';
import { renderWithPorts } from '../../../test/renderWithPorts';

// The Undo wait (owner, 2026-12-08) is one pad's: another match opened in its place does not inherit it.

vi.mock('@/hooks/useScoringSport', () => ({
  useScoringSport: () => ({ kind: 'sport', sportKey: 'badminton' }),
}));
vi.mock('@/ui/screens/scoringScreens', () => ({ screenFor: () => Waiting }));

function Waiting() {
  const cooldown = useUndoCooldown();
  return (
    <Pressable accessibilityRole="button" onPress={() => cooldown.run(() => true)}>
      <Text variant="control">{String(cooldown.seconds)}</Text>
    </Pressable>
  );
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('ScoringMatchScreen: the Undo wait', () => {
  it('another match in its place starts with none', () => {
    const { rerender } = renderWithPorts(<ScoringMatchScreen fixtureId="one" />);
    act(() => fireEvent.click(screen.getByRole('button')));
    expect(screen.getByRole('button').textContent).toBe('3');
    rerender(<ScoringMatchScreen fixtureId="two" />);
    expect(screen.getByRole('button').textContent).toBe('0');
  });
});
