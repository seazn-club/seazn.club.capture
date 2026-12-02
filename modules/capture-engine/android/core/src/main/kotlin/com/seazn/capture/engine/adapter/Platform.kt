package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.Command
import com.seazn.capture.engine.core.Environment
import com.seazn.capture.engine.core.LinkCounters
import com.seazn.capture.engine.core.OverlayTargets
import com.seazn.capture.engine.core.PairRequest
import com.seazn.capture.engine.core.ScoreLayerReader

/** What a platform gives [BridgeCore]. Android's is the glue (Task 33); the JVM host's is scripted (Task 21). */
interface Platform {
  /** Carry out one command. Never blocks the calling (scheduler) thread; outcomes come back through [BridgeCore]. */
  fun execute(command: Command)

  /**
   * One HTTP request, answered once on any thread, whatever happens (C0b: a `POST start` never answered
   * would hold every later Go live). [BridgeCore] backs this with its own backstop and answers once.
   */
  fun http(request: HttpRequest, answer: (HttpOutcome) -> Unit)

  /**
   * CD37: open ([wanted]) or close the camera and microphone. Called on the scheduler thread, only on
   * a change. Must return at once: a build posted elsewhere that fails reports through
   * [BridgeCore.pairFailed] with [request], the pairing it was built for (P11).
   */
  fun capture(wanted: Boolean, request: PairRequest?)

  /** Cumulative counts for the attempt, or null when it is not the attempt the endpoint holds. */
  fun frames(attemptId: Int): FrameCount?

  fun link(attemptId: Int): LinkCounters?

  /** Read at every publish, on the scheduler thread. Volatile reads only. */
  fun facts(): PlatformFacts

  fun snapshot(wire: Map<String, Any?>)

  /** One record line, and its seq (carry C4c-I3): the n-th line of the process is seq n, as [BridgeCore.tail] numbers it. */
  fun recordLine(line: String, seq: Long)

  /** CD8: the intent numbered [seq] has run, with every snapshot and line it caused. Emitted as an event. */
  fun acked(seq: Int)

  /**
   * Stage A, Task 7: load a page on the pairing's score page host, or blank it ([PageOrder]). Scheduler thread, between
   * the pairing's `Hold` and its `Release`; must return at once. What the page then says comes back through
   * [BridgeCore.overlaySignal].
   */
  fun overlay(order: PageOrder)

  /**
   * Stage A, Task 7: the outputs the score is drawn on now, on a change only. Scheduler thread; the platform keeps it
   * for its surface processor, which reads it once a camera frame on its GL thread.
   */
  fun overlayTargets(targets: OverlayTargets)

  /**
   * Task 7, fix round 1: whether the viewfinder goes through the processor. Since the RootEncoder copy (item 1) always
   * routed ([com.seazn.capture.engine.core.VIEWFINDER_ROUTED]), handed over at a broadcast's end only, so the preview
   * checks its route again then; never while a broadcast is held.
   */
  fun overlayRoute(routed: Boolean)

  /**
   * Sponsor airtime (spec §6.4.2): the score layer's reader, for the session's proofs. Read once, when [BridgeCore] is
   * built; its answers come back through [BridgeCore.scoreLayerPicture].
   */
  val scoreLayer: ScoreLayerReader
}

/** What the score page host is told. [Load]'s URL is a credential: its `toString` masks it. */
sealed interface PageOrder {
  /**
   * Load [url], which must be https on [env]'s Seazn host: the host checks it again (defence in depth). [epoch] is the
   * core's number for this load (fix round 2: the one numberer); the host tags every word it says while serving it
   * with it, and the core hears only the last load's.
   */
  data class Load(val url: String, val env: Environment, val epoch: Long) : PageOrder {
    override fun toString(): String = "Load(url=***, env=$env, epoch=$epoch)"
  }

  /** A blank page: the display stays. */
  data object Clear : PageOrder
}

/**
 * App-private storage, excluded from backup (amendment, _Pairing, takeover and rejoin_): Android's
 * `noBackupFilesDir`, the JVM host's memory. Scheduler thread only, but for two reads: the Forget marker
 * (`PairingStore.readForgotten`, R6 of the D3 findings design) and the record's pins (`RecordPinStore.read`, N38), read
 * on the thread that builds `BridgeCore`, before the scheduler runs any task, so no scheduler-thread write can race them.
 */
interface PrivateStore {
  fun read(name: String): String?

  /** Durable before it returns: A17's record is written before the `End` that follows it. */
  fun write(name: String, text: String)

  fun delete(name: String)
}
