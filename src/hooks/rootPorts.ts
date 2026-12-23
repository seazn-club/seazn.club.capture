import type { Ports, ProcessPorts, RootPorts } from '@/hooks/usePorts';

type Makers<Options> = {
  /** The process's ports, made once: for the first root that asks. */
  readonly process: (options: Options) => ProcessPorts;
  /** One root's own, made for each root. */
  readonly root: (options: Options, process: ProcessPorts) => RootPorts;
};

/**
 * The ports of every React root one JS process has, over one set of the process's.
 *
 * Android relaunches the activity for a font size, a display size or a language, and starts the new root before the old
 * one has gone (`test/rootRelaunch.test.tsx`). What guards a file must outlive both: a tap queue store that keeps its
 * own order of writes, or a hub that has its own runner for a match, guards nothing against a second one over the same
 * files, and an old hub still sending wrote its shorter queue over a tap the new pad had just saved. So the two roots
 * share the process's ports, and with them the hub: a match has one runner, one sender and one live owner however many
 * roots show it. Nothing is handed over, since the new root cannot tell when the old one has gone.
 */
export function portsForRoots<Options>(makers: Makers<Options>): (options: Options) => Ports {
  let held: ProcessPorts | null = null;
  return (options) => {
    held ??= makers.process(options);
    return { ...held, ...makers.root(options, held) };
  };
}
