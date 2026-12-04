package com.seazn.capture.engine.capture.run

import com.seazn.capture.engine.core.Input
import com.seazn.capture.engine.core.PairRequest
import com.seazn.capture.engine.core.RecordEntry

/** What the capture reports to, every one of them BridgeCore's (Task 20). Each is safe from any thread. */
class CoreCalls(
  val report: (Input) -> Unit,
  val failure: (Throwable) -> Unit,
  val pairFailed: (PairRequest, Throwable) -> Unit,
  val cameraBusy: (PairRequest) -> Unit,
  val readiness: (cameraFrames: Boolean, audioPeak: Double?) -> Unit,
  val line: (RecordEntry) -> Unit,
  /**
   * Spec 2026-11-25-zoom-and-metering §3: the machine holds a broadcast, from Arming on (`Phase.holdsBroadcast`, as
   * BridgeCore last published it). The pinch zoom is locked while it does.
   */
  val broadcastHeld: () -> Boolean,
  /** N76 review M2: the broadcast held, or the last one held this pairing (`BridgeCore.endSid`), read at an event. */
  val endSid: () -> String? = { null },
  /** N76: [line] with the sid an event took ([endWriter]); a null sid is a plain line (`BridgeCore.endLine`). */
  val sidLine: (RecordEntry, String?) -> Unit = { entry, _ -> line(entry) },
) {
  /**
   * N76: a writer for lines about the broadcast held now, which may come after the machine's `ended` (a Stop's keyframe,
   * the mic's last takes, the SRT drain, the held vendor lines), so capture-record's rule A1 files them by its sid. Review
   * M2: the sid is taken at this call, the event's start, never at a write, so a broadcast armed during the tail never
   * lends its sid to them.
   */
  fun endWriter(): (RecordEntry) -> Unit {
    val sid = endSid()
    return { entry -> sidLine(entry, sid) }
  }
}
