package com.seazn.capture.engine.endpoints

import android.os.Process
import com.seazn.capture.engine.threads.MediaThreads
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.asCoroutineDispatcher

/**
 * RTMP's IO runs on our two threads, each with the TLS guard as its handler (F-P5-12, CD15), at video priority (stall
 * fix A): the backup link carries the broadcast as the SRT sink does, so it is scheduled as the sink is.
 */
object RtmpDispatcher {
  fun create(): CoroutineDispatcher =
    MediaThreads.pool(2, "rtmp-io-", Process.THREAD_PRIORITY_VIDEO, Process::setThreadPriority, TlsGuard.handler(previous = null))
      .asCoroutineDispatcher()
}
