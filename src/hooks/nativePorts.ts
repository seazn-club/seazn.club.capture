import Constants from 'expo-constants';
import { getLocales } from 'expo-localization';
import { Linking, Platform } from 'react-native';
import { loadCaptureEngineNative } from '@/engine/nativeModule';
import { appVersionOf } from '@/hooks/appVersion';
import { matchDayRealtimePortFor, realtimePortFor } from '@/hooks/realtimePortWiring';
import { chooseCodePort } from '@/hooks/codePortWiring';
import { chooseEngine, protectWatchUrls, routedRecordFor } from '@/hooks/engineWiring';
import { matchDayPortFor } from '@/hooks/matchDayPortWiring';
import { matchDayStoreFor } from '@/hooks/matchDayStoreWiring';
import { createPendingLink } from '@/hooks/pendingLink';
import { pasteCodeFor } from '@/hooks/pasteCodeWiring';
import { photoPortFor } from '@/hooks/photoPortWiring';
import { scoringLinkPortFor } from '@/hooks/scoringLinkPortWiring';
import { scoringPortFor } from '@/hooks/scoringPortWiring';
import { storePageFor } from '@/hooks/storePageWiring';
import { portsForRoots } from '@/hooks/rootPorts';
import type { ProcessPorts, RootPorts } from '@/hooks/usePorts';
import { createNativeCodeScanner } from '@/scanner/nativeCodeScanner';
import { createIncomingLink } from '@/services/incomingLink';
import { createEndedNotice } from '@/services/endedNotice';
import { createMailbox } from '@/services/mailbox';
import { withTimeout } from '@/services/kvTimeout';
import { createLogger } from '@/services/logger';
import { createModeStore } from '@/services/modeStore';
import { createProbeFlight } from '@/services/probeFlight';
import { createScanFlight } from '@/services/scanFlight';
import { createServerClock } from '@/services/serverClock';
import { createSteadyClock, monotonicOf } from '@/services/steadyClock';
import {
  createExpoRouterNavigation,
  type RouterMoves,
} from '@/services/native/expoRouterNavigation';
import { createNativeBack } from '@/services/native/nativeBack';
import { createNativeForeground } from '@/services/native/nativeForeground';
import { createNativeLink } from '@/services/native/nativeLink';
import { createNativeMotion } from '@/services/native/nativeMotion';
import { createNativeOrientationLock } from '@/services/native/nativeOrientationLock';
import { createExpoQueueFiles } from '@/services/native/expoQueueFiles';
import { createNativePower } from '@/services/native/nativePower';
import { createNativeScreen } from '@/services/native/nativeScreen';
import { createNativeShare } from '@/services/native/nativeShare';
import { createNativeSplash } from '@/services/native/nativeSplash';
import { createNativeSurfaces } from '@/services/native/nativeSurfaces';
import { createSecureKeyValueStore } from '@/services/native/secureKeyValueStore';
import { seaznEnvironment, seaznHosts, seaznOrigin } from '@/services/seaznHosts';
import { recordFilePortFor } from '@/hooks/recordFilePortWiring';
import { createRecordSendFlight } from '@/services/recordSendFlight';
import { createRecordUploadPort } from '@/services/recordUploadPort';
import { createRingRecord } from '@/services/sessionRecord';
import { createStreamSettingsStore } from '@/services/streamSettingsStore';
import { createTapQueueStore } from '@/services/tapQueueStore';
import { createUploadCredentialStore } from '@/services/uploadCredentialStore';

/**
 * The composition root's parts (AGENTS §3). The engine is chosen by
 * `chooseEngine` (CD24): native in every release build that has the module.
 *
 * C4c carry (c): until Task 33 builds the native module, an Android build
 * wires the absent engine, which ends every pair fatal-error. No device build
 * between Task 32 and Task 33 without `EXPO_PUBLIC_FAKE_ENGINE=1`.
 *
 * `options.recordSend` is `FEATURES.recordSend`, passed in by the root layout (the D3 fixes plan's ruling P10:
 * `src/hooks` may not import `src/ui`). Off, the upload credential is never stored.
 *
 * One set for the process: `nativePortsFor` gives each root these and its own (`createNativeRootPorts`).
 */
export function createNativePorts(options: { readonly recordSend: boolean }): ProcessPorts {
  const ring = createRingRecord();
  const native = loadCaptureEngineNative();
  const wired = chooseEngine({
    dev: __DEV__,
    fakeFlag: process.env.EXPO_PUBLIC_FAKE_ENGINE,
    native,
    now: Date.now,
    onRecordLine: ring.appendLine,
    onRecordPins: ring.adoptPins,
  });
  // M16: the rule is pure and tested in Task 26; its wiring in `routedRecordFor`.
  const record = routedRecordFor(ring, wired);
  const logger = createLogger({ record, now: Date.now, minLevel: __DEV__ ? 'debug' : 'info' });
  // Stage A, Task 7: the snapshot's watch URL is masked in every JS line from the moment JS has it.
  protectWatchUrls(wired.engine, logger);
  const kv = withTimeout(createSecureKeyValueStore(), { logger });
  const scanner = createNativeCodeScanner();
  scanner.prepare();
  const clock = () => new Date();
  // One mode store: the app's, which the reopen gate loads, and the one the upload credential follows (R4).
  const modeStore = createModeStore(kv);
  const env = process.env.EXPO_PUBLIC_SEAZN_ENV;
  const hosts = seaznHosts(env);
  const uploadCredential = createUploadCredentialStore({
    kv,
    modeStore,
    clock,
    logger,
    enabled: options.recordSend,
  });
  // R3: plain fetch (AGENTS §8), to the build's host only. Called only from Send record to Seazn's tap
  // (`RecordSendFlight`).
  const recordUpload = createRecordUploadPort({
    fetch: (url, init) => fetch(url, init),
    logger,
    host: hosts[0] ?? '',
  });
  // N53: native's record file, which Send record and Share record read on the operator's tap.
  const recordFile = recordFilePortFor(native);
  const code = chooseCodePort({
    dev: __DEV__,
    fakeFlag: process.env.EXPO_PUBLIC_FAKE_CODE,
    origin: seaznOrigin(env),
    fetch: (url, init) => fetch(url, init),
    logger,
  });
  // S2-5 design §7.2: built before the scoring port, which feeds it every answer's `Date` header.
  const serverClock = createServerClock({ logger });
  // Ruling 137: the clock the scoring port samples against and the football clock reads. A return to the foreground
  // catches up the time the CPU slept and drops the server clock's samples (ruling 141). Built before any runner, so it
  // hears a return before the runner's read.
  const foreground = createNativeForeground();
  const steadyClock = createSteadyClock({
    wall: Date.now,
    mono: monotonicOf(globalThis),
    logger,
    foreground,
    serverClock,
  });
  return {
    engine: wired.engine,
    devEngine: wired.devEngine,
    nativeEngine: wired.native,
    scanner,
    code,
    environment: seaznEnvironment(env),
    capabilities: { liveStream: wired.liveStream },
    storePage: storePageFor(Platform.OS),
    kv,
    modeStore,
    probeFlight: createProbeFlight(),
    streamSettings: createStreamSettingsStore(kv, logger),
    motion: createNativeMotion(),
    orientationLock: createNativeOrientationLock(),
    back: createNativeBack(),
    foreground,
    splash: createNativeSplash(),
    surfaces: createNativeSurfaces({ logger }),
    logger,
    record,
    recordFile,
    share: createNativeShare(),
    // A development build with the fake engine and a native module still calls the real `takePhoto`, which
    // fails with no camera open: the line says so, truthfully. There is no second gate to keep.
    photo: photoPortFor(native),
    // S2: the update banner's two buttons (plan Task 9); the browser's URL holds the scoring link's token.
    link: createNativeLink(),
    scoringLink: scoringLinkPortFor(native, { logger, hosts }),
    // S2: plain fetch (AGENTS §8), to the build's host only. The match runner (`scoringRunner.ts`) calls it, and the live
    // owner (`scoringLive.ts`) asks it for the Realtime token.
    scoring: scoringPortFor({
      fetch: (url, init) => fetch(url, init),
      logger,
      hosts,
      serverClock,
      steadyClock,
    }),
    serverClock,
    steadyClock,
    // S2: one JSON file per match in the document directory. The runner, the hub and Home's cards read and write it.
    tapQueue: createTapQueueStore({ files: createExpoQueueFiles('scoring'), logger }),
    // S2: the real `@supabase/realtime-js` over the runtime's WebSocket. The focused match's live owner (`scoringLive.ts`) subscribes.
    realtime: realtimePortFor({ logger }),
    // S4: plain fetch (AGENTS §8), the code's token to the build's host only. Home's tile and Match Day's list call it.
    matchDay: matchDayPortFor({ fetch: (url, init) => fetch(url, init), logger, hosts }),
    // Match Day's nudge: a second Realtime port, its own socket and token, never Remote Scoring's (`setAuth` is
    // socket-wide). The day list's nudge owner (`matchDayNudge.ts`) subscribes.
    matchDayRealtime: matchDayRealtimePortFor({ logger }),
    // S4: the day's last good copy is a file in documentDirectory/matchday, never the tap queue's scoring/; the opened
    // list is in the secure store, beside the mode store's `code.matchday`.
    matchDayStore: matchDayStoreFor({ kv, logger }),
    power: createNativePower({
      native,
      os: Platform.OS,
      openSettings: () => Linking.openSettings(),
      logger,
    }),
    uploadCredential,
    recordUpload,
    recordSendFlight: createRecordSendFlight({
      credentials: uploadCredential,
      upload: recordUpload,
      record,
      recordFile,
    }),
    clock,
    hosts,
    appVersion: appVersionOf(Constants.expoConfig, Platform.OS),
    devTools: __DEV__,
    pasteCode: pasteCodeFor({ dev: __DEV__, flag: process.env.EXPO_PUBLIC_PASTE_CODE, env }),
  };
}

/**
 * One React root's own ports.
 *
 * `options.router` is this root's own, from `useRouter()`, never Expo Router's imperative `router`: that one is shared by
 * the process, and an old root that goes after a new one began takes it from the new one for good (N78;
 * `expo-router/build/global-state/routingQueueContext.js`, `ImperativeRoutingQueueBridge`'s cleanup). A relaunched
 * activity is exactly that order (`test/rootRelaunch.test.tsx`).
 */
function createNativeRootPorts(
  options: { readonly router: RouterMoves },
  { logger }: ProcessPorts,
): RootPorts {
  return {
    navigation: createExpoRouterNavigation(options.router),
    incomingLink: createIncomingLink(),
    pendingLink: createPendingLink(),
    scanFlight: createScanFlight(),
    endedNotice: createEndedNotice(),
    homeNews: createMailbox(),
    screen: createNativeScreen({ logger, os: Platform.OS }),
    deviceLanguages: getLocales().map((locale) => locale.languageCode),
    phoneZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

/** A root's ports, which the root layout asks for once. */
export const nativePortsFor = portsForRoots<{
  readonly recordSend: boolean;
  readonly router: RouterMoves;
}>({ process: createNativePorts, root: createNativeRootPorts });
