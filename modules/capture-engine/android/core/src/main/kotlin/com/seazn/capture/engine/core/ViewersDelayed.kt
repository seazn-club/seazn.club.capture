package com.seazn.capture.engine.core

/**
 * Stall fix C, the owner's ruling R-S1 (2026-11-30, "Wait, don't restart", with the owner's 3-minute ceiling of
 * 2026-12-01, [LaggingCeiling], whose restart throws away what Cloudflare holds): the record says when the held
 * broadcast's viewers' picture starts and stops reading delayed ([Projection.viewersDelayed]), with
 * `viewers-delayed {state}`:
 * `started` with how far the playlist fell behind in the last minute (`lagGrowthMs`), and `ended` when the playlist
 * stops falling behind, an outage or a verdict takes the line, or the broadcast ends. Called on every step the machine
 * takes, as [ViewersConfirmed] is.
 */
internal object ViewersDelayed {
  fun closed(before: Phase, step: Step): Step {
    val was = Projection.viewersDelayed(before as? Phase.OnAir)
    val onAir = step.phase as? Phase.OnAir
    val now = Projection.viewersDelayed(onAir)
    if (was == now) return step
    val fields = if (now) listOf("state" to STARTED, "lagGrowthMs" to onAir?.session?.delivery?.lagGrowthMs) else listOf("state" to ENDED)
    return step.copy(commands = step.commands + Command.Record(RecordEntry("viewers-delayed", fields)))
  }

  const val STARTED = "started"
  const val ENDED = "ended"
}
