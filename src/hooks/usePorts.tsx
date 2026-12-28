import { createContext, useContext, type ReactNode } from 'react';
import type { Capabilities } from '@/domain/mode/capabilities';
import type { CaptureEnginePort } from '@/engine/CaptureEnginePort';
import type { FakeCaptureEngine } from '@/engine/FakeCaptureEngine';
import type { NativeCaptureEngine } from '@/engine/nativeCaptureEngine';
import type { PendingLinkSlot } from '@/hooks/pendingLink';
import { EngineProvider } from '@/hooks/useCaptureEngine';
import type { CodeScannerPort } from '@/scanner/CodeScannerPort';
import type { Environment } from '@/domain/session/Pairing';
import type { CodePort } from '@/services/codePort';
import type {
  BackPort,
  ForegroundPort,
  MotionPort,
  NavigationPort,
  OrientationLockPort,
  PowerPort,
  IncomingLinkPort,
  ScreenPort,
  SharePort,
  SplashPort,
} from '@/services/devicePorts';
import type { HomeNews } from '@/hooks/useHome';
import type { EndedNotice } from '@/services/endedNotice';
import type { KeyValueStore } from '@/services/KeyValueStore';
import type { Logger } from '@/services/logger';
import type { ModeStore } from '@/services/modeStore';
import type { LinkPort } from '@/services/linkPort';
import type { Mailbox } from '@/services/mailbox';
import type { PhotoPort } from '@/services/photoPort';
import type { ProbeFlight } from '@/services/probeFlight';
import type { MatchDayPort } from '@/services/matchDayPort';
import type { MatchDayStore } from '@/services/matchDayStore';
import type { RealtimePort } from '@/services/realtimePort';
import type { RecordUploadPort } from '@/services/recordUploadPort';
import type { RecordSendFlight } from '@/services/recordSendFlight';
import type { ScanFlight } from '@/services/scanFlight';
import type { RecordFilePort } from '@/services/recordFilePort';
import type { ScoringLinkPort } from '@/services/scoringLinkPort';
import type { ScoringPort } from '@/services/scoringPort';
import type { ServerClock } from '@/services/serverClock';
import type { SteadyClock } from '@/services/steadyClock';
import type { SessionRecord } from '@/services/sessionRecord';
import type { StreamSettingsStore } from '@/services/streamSettingsStore';
import type { TapQueueStore } from '@/services/tapQueueStore';
import type { Surfaces } from '@/services/surfaces';
import type { UploadCredentialStore } from '@/services/uploadCredentialStore';

/**
 * What belongs to one React root and goes with it: its router and its links, what one of its screens leaves for another,
 * a scan it has up, and the window it dims. The phone's language and zone are read again for each, since a change of
 * either may be why Android relaunched the activity.
 */
export type RootPorts = {
  readonly navigation: NavigationPort;
  /** Open in app: the links the phone opens the app with (spec 2026-11-25 §6). */
  readonly incomingLink: IncomingLinkPort;
  /** The link this root's hook has parked for this root's Home. */
  readonly pendingLink: PendingLinkSlot;
  /** Home's scan in flight, which the reopen gate leaves alone (I2). */
  readonly scanFlight: ScanFlight;
  /** The "Stream ended" card the viewfinder hands to Home (spec §5). In memory only. */
  readonly endedNotice: EndedNotice;
  /** S4: the line Home shows when another screen sends it there with news (the Match Day list: why its code went). */
  readonly homeNews: Mailbox<HomeNews>;
  /** The window's brightness: dimmed while paired and idle (D2 §4.5). */
  readonly screen: ScreenPort;
  readonly deviceLanguages: readonly (string | null)[];
  readonly phoneZone: string;
};

/**
 * What the process has one of, however many roots it has: the engine and the record, every store that guards a file or a
 * key, the server's ports and the clocks. `portsForRoots` makes them once and says why.
 */
export type ProcessPorts = {
  readonly engine: CaptureEnginePort;
  /** The fake engine's extra controls, for the development-only buttons. Null in release. */
  readonly devEngine: FakeCaptureEngine | null;
  /** The bridge, when native is wired: read only by the dev probe (`settled()`). Null otherwise. */
  readonly nativeEngine: NativeCaptureEngine | null;
  readonly scanner: CodeScannerPort;
  /** The server's word on a scanned stream code (amendment §2, `GET code`). */
  readonly code: CodePort;
  /** The build's environment, which a pair names (CD36). */
  readonly environment: Environment;
  /** What this phone can do (iPhone design §5.1): no Live Stream where no capture engine is wired. */
  readonly capabilities: Capabilities;
  /** The store page the app updates from; null where this phone has none, and then no Update is offered (N82). */
  readonly storePage: string | null;
  readonly kv: KeyValueStore;
  readonly modeStore: ModeStore;
  /** The dev engine probe running, whose pairing the reopen gate leaves alone (F-S4-2). */
  readonly probeFlight: ProbeFlight;
  /** Controls left or right, and automatic start (spec §4 Settings, D23, A4). */
  readonly streamSettings: StreamSettingsStore;
  readonly motion: MotionPort;
  readonly orientationLock: OrientationLockPort;
  readonly back: BackPort;
  readonly foreground: ForegroundPort;
  readonly splash: SplashPort;
  /** The native views the viewfinder draws (D16). */
  readonly surfaces: Surfaces;
  /** The one levelled logger (AGENTS §11); its entries land in `record`, scrubbed. */
  readonly logger: Logger;
  /** The session record Diagnostics shows and shares (spec §4). */
  readonly record: SessionRecord;
  /**
   * N53: native's record file, read whole for Send record and Share record (the third call that answers, AGENTS §2).
   * None on iOS and the web: they send and share the JS ring, as before.
   */
  readonly recordFile: RecordFilePort;
  /** The system share sheet, for Diagnostics' Share record (D21). */
  readonly share: SharePort;
  /** Spec §8: a still to the gallery (one of the two calls that answer, Q2). */
  readonly photo: PhotoPort;
  /** S2: a page outside the app: the store's listing and a scoring link in the browser (plan Task 9). */
  readonly link: LinkPort;
  /** Spec §10: the match's Remote scoring link (the second call that answers). */
  readonly scoringLink: ScoringLinkPort;
  /** S2: Remote scoring's calls to the web (bootstrap, ledger, rules, append, realtime grant), plain fetch. */
  readonly scoring: ScoringPort;
  /**
   * S2-5: how far the server's clock is ahead of this phone's, from the scoring answers' `Date` headers (design §7.2),
   * for the football clock's shared match time. It changes only when an answer arrives; the football clock reads
   * `offsetMs()` when it is read (`useFootballClock`), and nothing subscribes to it today (AGENTS §8).
   */
  readonly serverClock: ServerClock;
  /**
   * Ruling 137 (device finding F5): Remote Scoring's "device now", the wall clock read at launch run on by a monotonic
   * source, so a wall clock moved mid-match moves no football clock, Correct, tap stamp, resync or offset sample.
   * Built once in the ports; `clock` stays the wall clock for everything else.
   */
  readonly steadyClock: SteadyClock;
  /** S2: the taps a phone has made and the server has not yet accepted, one file per match; no secret in it. */
  readonly tapQueue: TapQueueStore;
  /** S2: the "something changed" ping from the server, a private Realtime channel; down means poll (plan Task 8). */
  readonly realtime: RealtimePort;
  /** S4: the Match Day code's calls to the web (the day, a match's scoring link), plain fetch, to the build's host. */
  readonly matchDay: MatchDayPort;
  /**
   * Match Day's nudge (phone design 2026-11-24 §4): its own Realtime port, never `realtime`, so it has its own socket and
   * `setAuth`. A `nudge` is a ping to read the day again; down means the 15 s poll alone.
   */
  readonly matchDayRealtime: RealtimePort;
  /** S4: the day's last good copy, tied to its code, and the matches opened from it; one store, so writes queue. */
  readonly matchDayStore: MatchDayStore;
  /** R5: the battery state and the app's settings page, Android only. */
  readonly power: PowerPort;
  /** R4: the credential Send record to Seazn may use (P10: inert while its switch is off). */
  readonly uploadCredential: UploadCredentialStore;
  /** R3: Send record to Seazn's one request, plain fetch (inert while its switch is off: nothing draws the button). */
  readonly recordUpload: RecordUploadPort;
  /** R3: the one send, over the two above, built once so the row's remounts keep it (Important 3, Batch 6 review). */
  readonly recordSendFlight: RecordSendFlight;
  readonly clock: () => Date;
  readonly hosts: readonly string[];
  readonly appVersion: string;
  readonly devTools: boolean;
  /** Home's paste box: development builds, and a staging test build that asks for it (`pasteCodeFor`). */
  readonly pasteCode: boolean;
};

/**
 * Everything native, in one object that never changes after its root is made — which is
 * why it may live in context (AGENTS §8: context never carries state that
 * ticks). Made in the root layout; tests build it from fakes.
 */
export type Ports = ProcessPorts & RootPorts;

const PortsContext = createContext<Ports | null>(null);

export function PortsProvider({ ports, children }: { ports: Ports; children: ReactNode }) {
  return (
    <PortsContext.Provider value={ports}>
      <EngineProvider engine={ports.engine}>{children}</EngineProvider>
    </PortsContext.Provider>
  );
}

export function usePorts(): Ports {
  const ports = useContext(PortsContext);
  if (ports === null) throw new Error('usePorts must be used inside a PortsProvider');
  return ports;
}
