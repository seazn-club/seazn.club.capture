package com.seazn.capture.engine.watch

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import com.seazn.capture.engine.core.Input
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.Transition

/**
 * Stall fix C: the screen going off or on, as the core's [Input.Transitioned] (the activity's focus is the module's
 * lifecycle, through `EngineHost.focus`). `ACTION_SCREEN_OFF` and `ACTION_SCREEN_ON` reach only a receiver registered at
 * run time, never one in the manifest. Both are protected system broadcasts, which only the system sends, so the
 * receiver needs no exported flag (Android 14's rule is for other broadcasts). It lives for the process, as the other
 * watches do, and holds no rule of its own.
 */
class TransitionWatch(
  private val context: Context,
  private val report: (Input) -> Unit,
  private val line: (RecordEntry) -> Unit,
  /** N76: and the capture, whose on-air keyframe asks it times (`StreamerAdapter.transitioned`). */
  private val heard: (Transition) -> Unit,
) {
  fun start() {
    val filter = IntentFilter().apply {
      addAction(Intent.ACTION_SCREEN_OFF)
      addAction(Intent.ACTION_SCREEN_ON)
    }
    try {
      context.registerReceiver(Receiver(), filter)
    } catch (e: Exception) {
      line(RecordEntry("watch-failed", listOf("action" to "screen", "error" to e.javaClass.simpleName)))
    }
  }

  private inner class Receiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val transition =
        when (intent.action) {
          Intent.ACTION_SCREEN_OFF -> Transition.SCREEN_OFF
          Intent.ACTION_SCREEN_ON -> Transition.SCREEN_ON
          else -> return
        }
      report(Input.Transitioned(transition))
      heard(transition)
    }
  }
}
