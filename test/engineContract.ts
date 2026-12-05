import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Readiness } from '@/domain/session/Pairing';
import type { CaptureEnginePort } from '@/engine/CaptureEnginePort';
import { ENGINE_SCENARIOS, type ScenarioKit } from '@/engine/contract/engineScenarios';
import type { ServerSays } from '@/engine/contract/serverSays';

/** One engine for one test, the server that answers it, and how to let both go. */
export type EngineUnderTest = {
  readonly engine: CaptureEnginePort;
  say(words: ServerSays): void | Promise<void>;
  /** See `ScenarioKit.ready`: an engine with a meter resolves on its readiness line (review C4a N-3). */
  ready(ready: Partial<Readiness>): void | Promise<void>;
  /** How this engine settles, when it knows better than the kit's default: the bridge waits for a quiet host (PV28). */
  settle?: Settle;
  dispose(): void | Promise<void>;
};

/**
 * Waits until the engine has reported on what was just sent. The fake reports
 * synchronously, so its default waits for nothing; the bridge waits for the ack (CD8).
 */
export type Settle = () => Promise<void>;
const NOTHING: Settle = () => Promise.resolve();

/** The kit's size, so a scenario lost from the list reds here rather than passing unseen (PV12). */
export const ENGINE_SCENARIO_COUNT = 16;

export function describeEngineContract(
  name: string,
  make: () => EngineUnderTest | Promise<EngineUnderTest>,
  settle: Settle = NOTHING,
): void {
  describe(`the engine contract: ${name}`, () => {
    let subject: EngineUnderTest;
    beforeEach(async () => {
      subject = await make();
    });
    afterEach(() => subject.dispose());
    it(`runs all ${ENGINE_SCENARIO_COUNT} scenarios, each named once`, () => {
      const names = new Set(ENGINE_SCENARIOS.map((scenario) => scenario.name));
      expect([ENGINE_SCENARIOS.length, names.size]).toEqual([
        ENGINE_SCENARIO_COUNT,
        ENGINE_SCENARIO_COUNT,
      ]);
    });
    for (const scenario of ENGINE_SCENARIOS)
      it(scenario.name, () => scenario.run(scenarioKit(subject, settle)));
  });
}

/**
 * The kit a scenario drives [subject] through: each step settles once, by the engine's own settle
 * when it has one, else by [settle]; `sendTogether` sends every intent before its one settle (PV33).
 */
export function scenarioKit(subject: EngineUnderTest, settle: Settle): ScenarioKit {
  const settled = () => subject.settle?.() ?? settle();
  return {
    send: async (intent) => {
      subject.engine.send(intent);
      await settled();
    },
    sendTogether: async (intents) => {
      for (const intent of intents) subject.engine.send(intent);
      await settled();
    },
    say: async (words) => {
      await subject.say(words);
      await settled();
    },
    ready: async (ready) => {
      await subject.ready(ready);
      await settled();
    },
    live: () => publishing(subject.engine),
    snapshot: () => subject.engine.getSnapshot(),
  };
}

/** The fake publishes a second after its connect; the JVM host after its first frames, well inside this. */
export const LIVE_WAIT_MS = 3_000;
const LIVE_POLL_MS = 20;

/** Polls until [engine] reads publishing, or rejects at [LIVE_WAIT_MS] naming what it read. */
function publishing(engine: CaptureEnginePort): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = (): void => {
      const { kind } = engine.getSnapshot().state;
      if (kind === 'publishing') return resolve();
      if (Date.now() - started >= LIVE_WAIT_MS) {
        return reject(new Error(`live: saw ${kind} after ${LIVE_WAIT_MS} ms, wanted publishing`));
      }
      setTimeout(poll, LIVE_POLL_MS);
    };
    poll();
  });
}
