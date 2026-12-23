import { Component, Fragment, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text as RNText, View } from 'react-native';
import { colour, plateInk, status } from '@/ui/theme/tokens';

/**
 * The one sanctioned class component (AGENTS.md §12): React has no hook
 * equivalent for `componentDidCatch`, so an error boundary must be a class.
 *
 * Two jobs. At the root it makes a crash legible instead of a blank or a
 * vanished app — §6's "never an unexplained blank" applies hardest to failure.
 * Around a surface it keeps that surface's crash from taking the live HUD
 * with it: the stream survives and the operator still sees state.
 *
 * The system face is used deliberately — if the failure is in font loading or
 * the theme, the scale cannot be trusted to render the message.
 *
 * What broke is a developer's to read, not a customer's (the controller's
 * ruling, 2026-12-23, after the owner met the raw error on a phone): a release
 * build shows the heading, one plain line and the button.
 */
type Props = {
  children: ReactNode;
  label?: string;
  /**
   * Called on each caught error, after the fallback commits. At the root it
   * hides the native splash: a render error before the shell hides it would
   * otherwise leave this message behind a splash that never lifts (ruling R15).
   */
  onCatch?: () => void;
  /** Rendered instead of the full-screen message. */
  fallback?: ReactNode;
  /** The line under the heading: at the root, what still stands and what to do (M4). Text, or a component that is. */
  note?: ReactNode;
  /**
   * Offers a button that remounts the children (M4). At the root it is the way
   * back to Stop: native keeps publishing through a render crash, and the
   * remounted shell reopens the viewfinder on air.
   */
  retryLabel?: string;
  /** Called on Try again, before the children remount (I-A: the navigation port restarts). */
  onRetry?: () => void;
  /** What the full-screen message is drawn in, to keep clear of the system bars; nothing unless given. */
  frame?: ComponentType<{ children: ReactNode }>;
  /** Adds the error's message and the component stack, for a developer. Off unless asked. */
  details?: boolean;
};
type State = { error: Error | null; stack: string | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, stack: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.setState({ error, stack: info.componentStack ?? null });
    this.props.onCatch?.();
  }

  /** A class field, so render allocates no function (AGENTS §8). */
  private retry = () => {
    this.props.onRetry?.();
    this.setState({ error: null, stack: null });
  };

  render() {
    const { error, stack } = this.state;
    if (error === null) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    const { label, note, retryLabel, frame: Frame = Fragment, details = false } = this.props;

    return (
      <Frame>
        <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
          <RNText style={styles.heading}>{label ?? 'Something broke'}</RNText>
          {note === undefined ? null : <RNText style={styles.note}>{note}</RNText>}
          {retryLabel === undefined ? null : (
            <Pressable accessibilityRole="button" onPress={this.retry} style={styles.retry}>
              <RNText style={styles.retryLabel}>{retryLabel}</RNText>
            </Pressable>
          )}
          {details ? <Details message={error.message} stack={stack} /> : null}
        </ScrollView>
      </Frame>
    );
  }
}

/** What broke, and where: a developer build only. */
function Details({ message, stack }: { message: string; stack: string | null }) {
  return (
    <>
      <RNText style={styles.message}>{message}</RNText>
      {stack === null ? null : (
        <View style={styles.stackBox}>
          <RNText style={styles.stack}>{stack.trim()}</RNText>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colour.ground,
  },
  content: {
    padding: 24,
    gap: 12,
  },
  heading: {
    // Not red: red is ON AIR in this app. A failure must never be mistakable
    // for a live indicator.
    color: status.failure,
    fontSize: 17,
    fontWeight: '700',
  },
  note: {
    color: colour.ink,
    fontSize: 17,
    lineHeight: 24,
  },
  // Button's lime plate with night ink, in the system face (AGENTS §5, §12).
  retry: {
    minHeight: 56,
    alignSelf: 'flex-start',
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colour.lime,
  },
  retryLabel: {
    color: plateInk,
    fontSize: 17,
    fontWeight: '700',
  },
  message: {
    color: colour.ink2,
    fontSize: 15,
    lineHeight: 22,
  },
  stackBox: {
    borderTopWidth: 1,
    borderTopColor: colour.rule,
    paddingTop: 12,
  },
  stack: {
    color: colour.ink3,
    fontSize: 11,
    lineHeight: 16,
  },
});
